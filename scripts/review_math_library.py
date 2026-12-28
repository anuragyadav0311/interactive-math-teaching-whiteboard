#!/usr/bin/env python3
"""Offline curator intake. Produces a bounded *review-only* bundle, never an
active catalog, application code edit, network request, or rights decision.

Use the project's existing backend virtualenv. Inputs are short metadata
records and independently entered curator attestations, not book files.
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import unicodedata
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.assistance import practice_corpus as corpus, practice_curriculum as curriculum
from app.assistance.practice import ATTEMPTS, TIERS, eligible, fingerprint
from app.assistance.checker import check
from app.assistance.exact import prepare_exact
from app.assistance.linear_systems import solve_system, verify_system_result
from app.assistance.polynomial_integrals import solve_integral, verify_integral_result
from app.assistance.finite_math import solve_finite, verify_finite_result
from app.assistance.number_theory import solve_number, verify_number_result
from app.assistance.descriptive_stats import solve_stats, verify_stats_result
from app.assistance.propositional_logic import solve_logic,verify_logic_result
from app.assistance.partition_probability import solve_partition,verify_partition_result
from app.assistance.matrix_basics import solve_matrix_task,verify_matrix_result
from app.assistance.vector_geometry import solve_geometry,verify_geometry_result
from app.assistance.linear_inequalities import solve_inequality, verify_inequality_result
from app.assistance.unit_circle import solve_unit_circle, verify_unit_circle_result
from app.assistance.quadratic_surfaces import solve_surface, verify_surface_result
from app.assistance.infinite_series import solve_series, verify_series_result
from app.assistance.polynomial_area import solve_area, verify_area_result
from app.assistance.tangent_lines import solve_tangent, verify_tangent_result
from app.assistance.finite_limits import solve_limit, verify_limit_result
from app.assistance.finite_sequences import solve_sequence, verify_sequence_result

MAX_INPUT = 16 * 1024
MAX_CANDIDATE = 48 * 1024
MAX_ARTIFACT = 64 * 1024
MAX_SECTIONS = 48
MAX_ADDITIONS = 4
MAX_SELECTIONS = 12
MAX_PROOF_PAIRS = 12
REVIEW_SEEDS = (137, 20261228)
QUESTIONS_PER_SEED = 5
RIGHTS = "Public domain in the USA; original historical edition"
BASIS = "US_PUBLIC_DOMAIN_ORIGINAL_EDITION_PRE_1931"
SCOPE = "SHORT_REVIEWED_EXCERPT_AND_ORIGINAL_EXERCISES_ONLY"
APPROVAL_FIELDS = {"section_id", "section_sha256", "edition_year", "reviewer",
                   "reviewed", "rights_basis", "reuse_scope", "evidence_review"}
PROPOSAL_FIELDS = {"schema", "baseline", "additions", "select"}


class ReviewError(ValueError):
    """A failed check is never an authorization or an activation."""


def require(ok, reason):
    if not ok:
        raise ReviewError(reason)


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "Duplicate JSON field.")
        result[key] = value
    return result


def _nonfinite(_):
    raise ReviewError("Non-finite JSON value.")


def parse_json(raw):
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=_pairs, parse_constant=_nonfinite)
    except (UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise ReviewError("Invalid bounded JSON.") from exc


def read_bytes(path, limit):
    require(path.is_file(), "A regular metadata file is required.")
    with path.open("rb") as handle:
        raw = handle.read(limit + 1)
    require(0 < len(raw) <= limit, "Metadata file is empty or exceeds its size limit.")
    return raw


def read_json(path):
    return parse_json(read_bytes(path, MAX_INPUT))


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode()


def digest(raw):
    return sha256(raw).hexdigest()


def row_digest(row):
    # Binds every supplied field, including source/rights URL, historical
    # edition and exact excerpt/rule hash. Key ordering is immaterial.
    return digest(json.dumps(row, sort_keys=True, separators=(",", ":"),
                             ensure_ascii=False, allow_nan=False).encode())


def clean_text(value, limit=240, minimum=1):
    return (type(value) is str and minimum <= len(value) <= limit and
            value.strip() == value and not any(unicodedata.category(c) in {"Cc", "Cf", "Cs"} for c in value))


def iso_date(value):
    require(clean_text(value, 10, 10), "Invalid rights review date.")
    try:
        require(date.fromisoformat(value).isoformat() == value, "Invalid rights review date.")
    except ValueError as exc:
        raise ReviewError("Invalid rights review date.") from exc


def norm(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().replace("–", "-").replace("—", "-").split())


def book_id(source, rights):
    # New candidate sections are limited to same-ID Gutenberg source/catalogue
    # pairs. Other existing exact historical sources remain pinned; a new
    # source host needs separate reviewed runtime policy, not this intake.
    parsed = urlsplit(source)
    match = re.fullmatch(r"/files/([1-9][0-9]{0,6})/([A-Za-z0-9._/-]+)", parsed.path)
    require(parsed.scheme == "https" and parsed.netloc == "www.gutenberg.org"
            and not parsed.query and match is not None
            and all(part not in {"", ".", ".."} for part in parsed.path[1:].split("/"))
            and (not parsed.fragment or re.fullmatch(r"page=[1-9][0-9]{0,4}", parsed.fragment))
            and rights == "https://www.gutenberg.org/ebooks/" + match.group(1),
            "Source and rights evidence must be canonical same-ID Gutenberg URLs.")
    return match.group(1)


def validate_proposal(plan):
    require(type(plan) is dict and set(plan) == PROPOSAL_FIELDS and type(plan["schema"]) is int
            and plan["schema"] == 1, "Invalid review proposal schema.")
    require(plan["baseline"] == {"sections_sha256": corpus.REVISION, "curriculum_sha256": curriculum.REVISION},
            "Stale baseline: review the currently pinned catalogue.")
    require(type(plan["additions"]) is list and len(plan["additions"]) <= MAX_ADDITIONS
            and type(plan["select"]) is list and len(plan["select"]) <= MAX_SELECTIONS,
            "Review batch exceeds additions or mapping limits.")
    for row in plan["additions"]:
        require(type(row) is dict and set(row) == corpus.FIELDS, "Unexpected source record fields.")
        require(all(clean_text(row[k]) for k in corpus.FIELDS - {"tiers"})
                and re.fullmatch(r"[a-z0-9][a-z0-9-]{7,63}", row["id"])
                and type(row["tiers"]) is list and all(type(t) is str for t in row["tiers"]),
                "Invalid bounded section fields.")
    return plan


def validate_approvals(data, additions):
    require(type(data) is dict and set(data) == {"schema", "approvals"}
            and type(data["schema"]) is int and data["schema"] == 1 and type(data["approvals"]) is list
            and len(data["approvals"]) == len(additions), "Exactly one separate curator declaration per addition is required.")
    requested = {row["id"]: row for row in additions}
    require(len(requested) == len(additions), "Duplicate proposed section ID.")
    approvals = {}
    for approval in data["approvals"]:
        require(type(approval) is dict and set(approval) == APPROVAL_FIELDS
                and all(clean_text(approval[k]) for k in APPROVAL_FIELDS - {"edition_year"}),
                "Invalid curator declaration fields.")
        section_id = approval["section_id"]
        require(section_id in requested and section_id not in approvals, "Unknown or duplicate curator declaration.")
        row = requested[section_id]
        require(approval["section_sha256"] == row_digest(row), "Curator declaration is not bound to the exact source record.")
        require(row["rights"] == RIGHTS and approval["rights_basis"] == BASIS and approval["reuse_scope"] == SCOPE,
                "Unreviewed rights basis or reuse scope; other licenses need a separately approved policy.")
        require(type(approval["edition_year"]) is int and 1400 <= approval["edition_year"] <= 1930
                and re.search(r"(?<![0-9])" + str(approval["edition_year"]) + r"(?![0-9])", row["edition"]),
                "Edition year is not within the supported historical review scope.")
        iso_date(approval["reviewed"])
        require(approval["reviewed"] == row["reviewed"] and clean_text(approval["reviewer"], 80)
                and clean_text(approval["evidence_review"], 240, 20),
                "Curator evidence, review date or reviewer label is missing.")
        require(re.search(r"\([0-9]{4}[–-][0-9]{4}\)$", row["author"]) is not None,
                "Use the canonical reviewed author name and life dates.")
        book_id(row["source_url"], row["rights_url"])
        approvals[section_id] = approval
    return approvals


def checked_rows(base, additions):
    rows = deepcopy(base["sections"])
    ids = {r["id"] for r in rows}
    hashes = {r["content_sha256"] for r in rows}
    locator_keys = {(r["rights_url"], norm(r["section"]), r["recipe"]) for r in rows}
    # For an already reviewed catalogue ID, preserve canonical author/title
    # across sections. A changed actual edition still needs explicit review.
    books = {r["rights_url"]: (norm(r["author"]), norm(r["title"])) for r in rows}
    author_words = {}
    for r in rows:
        key = norm(r["author"])
        author_words[key] = author_words.get(key, 0) + len(r["excerpt"].split())
    for row in sorted(additions, key=lambda r: r["id"]):
        require(row["id"] not in ids, "Section ID already exists.")
        require(row["content_sha256"] == digest((row["excerpt"] + "\n" + row["rule"]).encode()),
                "Exact excerpt and mathematical rule hash mismatch.")
        require(row["content_sha256"] not in hashes, "Duplicate reviewed excerpt and rule.")
        key = (row["rights_url"], norm(row["section"]), row["recipe"])
        require(key not in locator_keys, "Duplicate book section and recipe.")
        identity = (norm(row["author"]), norm(row["title"]))
        require(row["rights_url"] not in books or books[row["rights_url"]] == identity,
                "Existing book ID must retain its canonical author and title.")
        author_words[identity[0]] = author_words.get(identity[0], 0) + len(row["excerpt"].split())
        require(author_words[identity[0]] <= 25, "Per-author excerpt limit exceeded.")
        recipe = corpus.RECIPES.get(row["recipe"])
        require(recipe == (row["family"], tuple(row["tiers"]), row["rule"]),
                "Unknown mathematical recipe, rule, family or tier.")
        # Historical source proof sampling checks the code's actual generated
        # questions, not whether the curator's excerpt asserts a true rule.
        ids.add(row["id"]); hashes.add(row["content_sha256"]); locator_keys.add(key)
        books[row["rights_url"]] = identity
        # Canonical new-record field order; preserve the existing raw rows.
        rows.append({key: deepcopy(row[key]) for key in base["sections"][0]})
    require(len(rows) <= MAX_SECTIONS, "Candidate section count exceeds review policy.")
    return {"schema": 1, "sections": rows}


def update_index(base, selections, sections):
    result = deepcopy(base)
    topics = {row["id"]: row for row in result["topics"]}
    selected = set()
    for item in selections:
        require(type(item) is dict and set(item) == {"topic_id", "tier", "section_id"}
                and all(clean_text(value, 80) for value in item.values()), "Invalid topic-tier selection.")
        topic, tier, section_id = item["topic_id"], item["tier"], item["section_id"]
        require(topic in topics and tier in TIERS and (topic, tier) not in selected, "Unknown or duplicate topic-tier selection.")
        section = sections.get(section_id)
        row = topics[topic]
        require(section is not None and section.family == row["family"] and tier in section.tiers,
                "Section recipe does not match the existing topic and difficulty.")
        # Taxonomy/difficulty text and branch are already reviewed. Updating
        # a section choice cannot create/change a capability.
        row["tiers"][tier]["section_id"] = section_id
        selected.add((topic, tier))
    return result


def verify_question(item):
    for task, solve, verify in (
        (item.system, solve_system, verify_system_result),
        (item.integral, solve_integral, verify_integral_result),
        (item.finite, solve_finite, verify_finite_result),
        (item.number, solve_number, verify_number_result),
        (item.stats, solve_stats, verify_stats_result),
        (item.sequence, solve_sequence, verify_sequence_result),
        (item.limit, solve_limit, verify_limit_result),
        (item.tangent, solve_tangent, verify_tangent_result),
        (item.area, solve_area, verify_area_result),
        (item.series, solve_series, verify_series_result),
        (item.surface, solve_surface, verify_surface_result),
        (item.unit_circle, solve_unit_circle, verify_unit_circle_result),
        (item.logic, solve_logic, verify_logic_result),
        (item.partition, solve_partition, verify_partition_result),
        (item.matrix_task, solve_matrix_task, verify_matrix_result),
        (item.geometry, solve_geometry, verify_geometry_result),
        (item.inequality, solve_inequality, verify_inequality_result),
    ):
        if task is not None:
            checked = solve(task)
            require(verify(task, checked) == checked, "Independent structured answer check failed.")
            return
    require(bool(item.expressions), "Recipe did not produce an exact question.")
    for expression in item.expressions:
        value = check(prepare_exact(expression, operation=item.operation, variables=["x"], domain={"kind": "reals"}))
        require(value.get("status") == "checked", "Independent exact scalar answer check failed.")


def sample_recipe(section, tier):
    count = 0
    for seed in REVIEW_SEEDS:
        used = set()
        for index in range(QUESTIONS_PER_SEED):
            for attempt in range(ATTEMPTS):
                item = corpus._candidate_for_recipe(section, tier, seed, index, 0, attempt)
                require(eligible(item, section.family, tier), "Generated candidate does not satisfy its curated tier.")
                signatures = fingerprint(item)
                if len(set(signatures)) != len(signatures) or set(signatures) & used:
                    continue
                verify_question(item)
                used.update(signatures)
                count += 1
                break
            else:
                raise ReviewError("Could not produce enough unique verified questions.")
    return {"section_id": section.id, "tier": tier, "recipe": section.recipe, "checked_questions": count}


def mirrors(sections, index, section_sha, index_sha):
    section_ts = ("// Generated from backend/app/assistance/practice_sections.json; verify with backend corpus tests.\n"
                  "export const practiceSections=" + json.dumps(sections["sections"], ensure_ascii=False, indent=2)
                  + " as const\nexport const practiceSectionRevision=" + json.dumps(section_sha)
                  + "\nexport type PracticeSection=typeof practiceSections[number]\n"
                    "export const sectionById=(id:string):PracticeSection|undefined=>practiceSections.find(section=>section.id===id)\n")
    index_ts = ("// Generated from backend/app/assistance/practice_curriculum.json; verify in backend corpus tests.\n"
                "export const curriculumTopics=" + json.dumps(index["topics"], ensure_ascii=False, indent=2)
                + " as const\nexport const curriculumRevision=" + json.dumps(index_sha)
                + "\nexport type CurriculumTopic=typeof curriculumTopics[number]\n"
                  "export const curriculumTopicById=(id:string):CurriculumTopic|undefined=>curriculumTopics.find(topic=>topic.id===id)\n")
    return section_ts.encode(), index_ts.encode()


def current_catalogue():
    folder = ROOT / "backend/app/assistance"
    section_raw = read_bytes(folder / "practice_sections.json", corpus.MAX_CORPUS_BYTES)
    index_raw = read_bytes(folder / "practice_curriculum.json", curriculum.MAX_BYTES)
    # Do not silently accept a dirty or stale baseline, even for offline work.
    corpus.validate_manifest(section_raw)
    curriculum.validate_index(index_raw)
    sections, index = parse_json(section_raw), parse_json(index_raw)
    source_ts, index_ts = mirrors(sections, index, corpus.REVISION, curriculum.REVISION)
    front = ROOT / "frontend/src/assistance"
    require(read_bytes(front / "practiceSections.ts", MAX_CANDIDATE) == source_ts
            and read_bytes(front / "practiceCurriculum.ts", MAX_CANDIDATE) == index_ts,
            "Current frontend projection does not match the pinned source.")
    return sections, index


def prepare_bundle(plan, declarations):
    validate_proposal(plan)
    approvals = validate_approvals(declarations, plan["additions"])
    base, base_index = current_catalogue()
    draft = checked_rows(base, plan["additions"])
    raw = json_bytes(draft)
    require(len(raw) <= MAX_CANDIDATE, "Candidate manifest exceeds review cap.")
    sections = corpus._validate_manifest_data(draft, MAX_SECTIONS)
    index = update_index(base_index, plan["select"], sections)
    index_raw = json_bytes(index)
    require(len(index_raw) <= curriculum.MAX_BYTES, "Candidate index exceeds the existing index cap.")
    mappings = curriculum._validate_index_data(index, sections)
    sample_pairs = {(r["id"], tier) for r in plan["additions"] for tier in r["tiers"]}
    sample_pairs.update((item["section_id"], item["tier"]) for item in plan["select"])
    require(len(sample_pairs) <= MAX_PROOF_PAIRS, "Too many proof sample pairs in one review batch.")
    samples = [sample_recipe(sections[section_id], tier) for section_id, tier in sorted(sample_pairs)]
    eligible_index = [{"topic_id": topic, "branch": v.branch, "family": v.family, "tier": tier,
                       "preferred_section_id": v.section.id,
                       "eligible_section_ids": sorted(s.id for s in sections.values() if s.family == v.family and tier in s.tiers)}
                      for (topic, tier), v in mappings.items()]
    # A concurrent source edit must invalidate even a previously valid plan.
    if current_catalogue() != (base, base_index):
        raise ReviewError("Pinned catalogue changed during review; prepare against the new baseline.")
    section_sha, index_sha = digest(raw), digest(index_raw)
    source_ts, index_ts = mirrors(draft, index, section_sha, index_sha)
    # Approval declaration is evidence supplied by a curator, not a signed
    # permission or copyright certification. Runtime cannot load this bundle.
    report = {"schema": 1, "status": "REVIEW_ONLY_NOT_ACTIVATED",
              "baseline": {"sections_sha256": corpus.REVISION, "curriculum_sha256": curriculum.REVISION}, "candidate": {"sections_sha256": section_sha,
              "curriculum_sha256": index_sha, "section_count": len(sections),
              "section_bytes": len(raw), "index_bytes": len(index_raw),
              "required_runtime_section_cap": max(corpus.MAX_SECTIONS, len(sections)),
              "required_runtime_byte_cap": max(corpus.MAX_CORPUS_BYTES, ((len(raw) + 1023) // 1024) * 1024)},
              "new_sections": sorted(approvals), "curator_declarations": [{field: approvals[k][field] for field in sorted(APPROVAL_FIELDS)} for k in sorted(approvals)],
              "proof_sample": samples, "checked_questions": sum(s["checked_questions"] for s in samples),
              "eligible_topic_tiers": len(eligible_index),
              "activation": "Separate human rights/accuracy review, source commit, explicit pin and cap review, and full acceptance tests required. No automatic activation.",
              "authority": "Local declarations are self-attested evidence of independent curator review; tool does not verify legal rights or authenticate the reviewer."}
    files = {"practice_sections.review.json": raw, "practice_curriculum.review.json": index_raw,
             "practiceSections.review.ts": source_ts, "practiceCurriculum.review.ts": index_ts,
             "eligible_sources.review.json": json_bytes({"schema": 1, "status": "REVIEW_ONLY", "mappings": eligible_index})}
    report["artifact_sha256"] = {name: digest(content) for name, content in files.items()}
    files["review.report.json"] = json_bytes(report)
    return files, report


def write_review_bundle(out, files):
    # Never write into any checkout path, overwrite an existing output,
    # mutate runtime files, accept a final symlink or perform activation.
    resolved = out.resolve()
    require(not resolved.is_relative_to(ROOT) and not out.exists() and not out.is_symlink(),
            "Choose a new external review directory, never the repository.")
    require(resolved.parent.is_dir(), "Review output parent must already exist.")
    names = ("practice_sections.review.json", "practice_curriculum.review.json",
             "practiceSections.review.ts", "practiceCurriculum.review.ts",
             "eligible_sources.review.json", "review.report.json")
    require(type(files) is dict and set(files) == set(names) and
            all(type(content) is bytes and 0 < len(content) <= MAX_ARTIFACT for content in files.values()),
            "Only fixed bounded review artifacts may be written.")
    report = parse_json(files["review.report.json"])
    require(type(report) is dict and report.get("status") == "REVIEW_ONLY_NOT_ACTIVATED"
            and report.get("artifact_sha256") == {name: digest(files[name]) for name in names[:-1]},
            "Review artifact digest or review-only label mismatch.")
    resolved.mkdir(mode=0o700, exist_ok=False)
    # Fixed review filenames, exclusive file creation. Report comes last;
    # its absence marks an interrupted incomplete bundle, never approval.
    for name in names:
        with (resolved / name).open("xb") as handle:
            handle.write(files[name])


def inventory():
    sections, index = current_catalogue()
    return {"schema": 1, "status": "READ_ONLY_EXISTING_CATALOGUE",
            "baseline": {"sections_sha256": corpus.REVISION, "curriculum_sha256": curriculum.REVISION},
            "section_count": len(sections["sections"]), "topics": index["topics"],
            "recipes": [{"id": key, "family": family, "tiers": list(tiers), "rule": rule}
                        for key, (family, tiers, rule) in sorted(corpus.RECIPES.items())],
            "review_policy": {"rights": RIGHTS, "rights_basis": BASIS, "reuse_scope": SCOPE,
                              "maximum_additions": MAX_ADDITIONS, "maximum_selections": MAX_SELECTIONS,
                              "maximum_proof_pairs": MAX_PROOF_PAIRS, "maximum_sections": MAX_SECTIONS,
                              "maximum_manifest_bytes": MAX_CANDIDATE, "maximum_words_per_author": 25}}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("inventory", help="Show the current pinned taxonomy, supported recipes and review bounds.")
    d = sub.add_parser("digest", help="Hash exact proposed records; does not authorize them.")
    d.add_argument("--proposal", type=Path, required=True)
    p = sub.add_parser("prepare", help="Build a new external review-only bundle.")
    p.add_argument("--proposal", type=Path, required=True)
    p.add_argument("--approvals", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "inventory":
            print(json.dumps(inventory(), ensure_ascii=False, indent=2))
            return 0
        plan = validate_proposal(read_json(args.proposal))
        if args.command == "digest":
            print(json.dumps({"status": "DIGEST_ONLY_NOT_APPROVAL", "sections": [
                {"section_id": row["id"], "section_sha256": row_digest(row)}
                for row in sorted(plan["additions"], key=lambda r: r["id"])]}, indent=2))
            return 0
        files, report = prepare_bundle(plan, read_json(args.approvals))
        write_review_bundle(args.out, files)
        print(json.dumps({"status": report["status"], "section_count": report["candidate"]["section_count"],
                          "topic_tiers": report["eligible_topic_tiers"], "checked_questions": report["checked_questions"],
                          "candidate": report["candidate"]}, indent=2))
        return 0
    except (ReviewError, ValueError, OSError, TypeError, KeyError, OverflowError, RecursionError) as exc:
        print("REVIEW_REFUSED: " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
