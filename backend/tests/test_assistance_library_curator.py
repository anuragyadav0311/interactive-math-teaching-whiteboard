"""Review-only intake, actual pinned source and synthetic fixture proofs.
Synthetic metadata never constitutes a real rights review or active content.
"""
from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import pytest
from app.assistance import practice_corpus as corpus, practice_curriculum as curriculum

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("review_math_library", ROOT / "scripts/review_math_library.py")
curator = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(curator)

def plan(additions=None, select=None):
    return {"schema": 1, "baseline": {"sections_sha256": corpus.REVISION, "curriculum_sha256": curriculum.REVISION},
            "additions": additions or [], "select": select or []}

def fixture_row(i=1):
    # Specifically synthetic. No claim that this URL/book/author exists.
    family, tiers, rule = corpus.RECIPES["finite_sequences"]
    row = {"id": f"synthetic-curator-fixture-{i}", "title": f"Synthetic fixture only {i}",
           "author": f"Synthetic Test Author {i} (1800–1850)", "edition": "Synthetic fixture 1850",
           "section": "Synthetic section, no real book or rights asserted",
           "source_url": f"https://www.gutenberg.org/files/999999{i}/synthetic-fixture.htm",
           "rights_url": f"https://www.gutenberg.org/ebooks/999999{i}", "rights": curator.RIGHTS,
           "reviewed": "2026-12-28", "excerpt": f"Synthetic rule fixture {i}",
           "rule": rule, "concept": "Fixture for finite sequences, not real ingestion",
           "family": family, "tiers": list(tiers), "recipe": "finite_sequences"}
    row["content_sha256"] = curator.digest((row["excerpt"] + "\n" + row["rule"]).encode())
    return row

def declaration(row):
    return {"section_id": row["id"], "section_sha256": curator.row_digest(row), "edition_year": 1850,
            "reviewer": "synthetic-test-fixture", "reviewed": row["reviewed"], "rights_basis": curator.BASIS,
            "reuse_scope": curator.SCOPE, "evidence_review": "Synthetic unit fixture only; no real book rights or authorization asserted."}

def approvals(*rows):
    return {"schema": 1, "approvals": [declaration(row) for row in rows]}

def selection(section_id, tier="Easy"):
    return {"topic_id": "finite-sequences", "tier": tier, "section_id": section_id}

def test_actual_current_source_recheck_no_activation():
    # Proof samples from the already approved exact Wentworth source.
    selected = selection("wentworth-1904-finite-sequences")
    files, report = curator.prepare_bundle(plan(select=[selected]), approvals())
    assert report["status"] == "REVIEW_ONLY_NOT_ACTIVATED"
    assert report["checked_questions"] == 10
    assert report["candidate"]["sections_sha256"] == corpus.REVISION
    assert report["candidate"]["curriculum_sha256"] == curriculum.REVISION
    assert report["eligible_topic_tiers"] == 60
    assert files["practice_sections.review.json"] == (ROOT/"backend/app/assistance/practice_sections.json").read_bytes()
    assert files["practice_curriculum.review.json"] == (ROOT/"backend/app/assistance/practice_curriculum.json").read_bytes()
    assert files["practiceSections.review.ts"] == (ROOT/"frontend/src/assistance/practiceSections.ts").read_bytes()
    assert files["practiceCurriculum.review.ts"] == (ROOT/"frontend/src/assistance/practiceCurriculum.ts").read_bytes()
    assert all(curator.digest(files[name]) == checksum for name, checksum in report["artifact_sha256"].items())

def test_synthetic_intake_deterministic_all_eligible_index_runtime_stays_pinned(tmp_path):
    a,b=fixture_row(1),fixture_row(2)
    p=plan([a,b],[selection(a["id"]),selection(b["id"],"Standard")])
    files,report=curator.prepare_bundle(p,approvals(a,b))
    # Reordered input fields/record order cannot change the proposed artifact.
    a_rev=dict(reversed(tuple(a.items())))
    b_rev=dict(reversed(tuple(b.items())))
    approval_rows=approvals(b_rev,a_rev)
    approval_rows["approvals"]=[dict(reversed(tuple(r.items()))) for r in approval_rows["approvals"]]
    again,_=curator.prepare_bundle(plan([b_rev,a_rev],list(reversed(p["select"]))),approval_rows)
    assert files==again and report["checked_questions"]==60
    expected_new_count=len(corpus.load_sections())+2
    assert report["candidate"]["section_count"]==expected_new_count and report["candidate"]["required_runtime_section_cap"]==max(corpus.MAX_SECTIONS,expected_new_count)
    assert report["candidate"]["sections_sha256"]!=corpus.REVISION and report["candidate"]["curriculum_sha256"]!=curriculum.REVISION
    candidates=json.loads(files["eligible_sources.review.json"])["mappings"]
    easy=next(r for r in candidates if r["topic_id"]=="finite-sequences" and r["tier"]=="Easy")
    assert easy["preferred_section_id"]==a["id"] and easy["eligible_section_ids"]==[a["id"],b["id"],"wentworth-1904-finite-sequences"]
    with pytest.raises(ValueError,match="Unreviewed"):corpus.validate_manifest(files["practice_sections.review.json"])
    with pytest.raises(ValueError,match="Unreviewed"):curriculum.validate_index(files["practice_curriculum.review.json"])
    with pytest.raises(ValueError):corpus.select_section(a["id"],["finite-sequences"],"Easy")
    assert curriculum.select_curriculum("finite-sequences",["finite-sequences"],"Easy").section.id=="wentworth-1904-finite-sequences"
    assert len(corpus.load_sections())==24
    # A corrupted report or arbitrary output name cannot create a bundle.
    bad=deepcopy(files);bad["practiceSections.review.ts"]+=b"\n"
    with pytest.raises(curator.ReviewError,match="digest"):curator.write_review_bundle(tmp_path/"bad-digest",bad)
    with pytest.raises(curator.ReviewError,match="fixed bounded"):curator.write_review_bundle(tmp_path/"bad-file",{"../escape":b"unsafe"})
    assert not (tmp_path/"bad-digest").exists() and not (tmp_path/"bad-file").exists()
    out=tmp_path/"review";curator.write_review_bundle(out,files)
    assert (out/"review.report.json").read_bytes()==files["review.report.json"]
    with pytest.raises(curator.ReviewError):curator.write_review_bundle(out,files)
    with pytest.raises(curator.ReviewError):curator.write_review_bundle(ROOT/"forbidden-review-output",files)
    assert not (ROOT/"forbidden-review-output").exists()

@pytest.mark.parametrize("which",["missing","hash","rights","scope","year","date","reviewer","book_mismatch","wrong_host","url_traversal","author","recipe","rule","tier","content_hash","extra","duplicate_id","same_excerpt","same_section"])
def test_fail_closed_metadata_authorizations_and_duplicates(which):
    row=fixture_row()
    real,_=curator.current_catalogue()
    existing=next(r for r in real["sections"] if r["id"]=="wentworth-1904-finite-sequences")
    if which=="rights":row["rights"]="Noncommercial CC license"
    elif which=="book_mismatch":row["rights_url"]="https://www.gutenberg.org/ebooks/123"
    elif which=="wrong_host":row["source_url"]="https://www.gutenberg.org.evil.invalid/files/9999991/fake.htm"
    elif which=="url_traversal":row["source_url"]="https://www.gutenberg.org/files/9999991/../fake.htm"
    elif which=="author":row["author"]="Unknown name"
    elif which=="recipe":row["recipe"]="arbitrary_model_recipe"
    elif which=="rule":
        row["rule"]="unknown unverified mathematical claim"
        row["content_sha256"]=curator.digest((row["excerpt"]+"\n"+row["rule"]).encode())
    elif which=="tier":row["tiers"]=["Unreviewed"]
    elif which=="content_hash":row["content_sha256"]="0"*64
    elif which=="extra":row["full_text"]="untrusted material"
    elif which=="duplicate_id":row["id"]=existing["id"]
    elif which=="same_excerpt":row["excerpt"]=existing["excerpt"];row["content_sha256"]=existing["content_sha256"]
    elif which=="same_section":
        # A new ID cannot multiply the same source locator and recipe.
        row=deepcopy(existing);row["id"]="synthetic-alias-not-source"
        row["excerpt"]="Fixture only";row["content_sha256"]=curator.digest((row["excerpt"]+"\n"+row["rule"]).encode())
    declarations=approvals(row)
    if which=="missing":declarations=approvals()
    elif which=="hash":declarations["approvals"][0]["section_sha256"]="0"*64
    elif which=="scope":declarations["approvals"][0]["reuse_scope"]="Full-book ingestion"
    elif which=="year":declarations["approvals"][0]["edition_year"]=2026
    elif which=="date":declarations["approvals"][0]["reviewed"]="not-a-date"
    elif which=="reviewer":declarations["approvals"][0]["reviewer"]=""
    elif which=="same_section":declarations["approvals"][0]["edition_year"]=1904
    with pytest.raises(curator.ReviewError):curator.prepare_bundle(plan([row]),declarations)

def test_source_identity_author_cap_and_exact_topic_tier_mapping():
    raw,_=curator.current_catalogue()
    old=next(r for r in raw["sections"] if r["id"]=="wentworth-1904-finite-sequences")
    row=fixture_row();row.update({k:old[k] for k in ("author","title","edition","source_url","rights_url")})
    # Wentworth already has 24 excerpt words; synthetic 4-word row exceeds cap.
    dec=approvals(row);dec["approvals"][0]["edition_year"]=1904
    with pytest.raises(curator.ReviewError,match="author excerpt limit"):curator.prepare_bundle(plan([row]),dec)
    row["author"]="Alias Fixture (1800–1850)";dec=approvals(row);dec["approvals"][0]["edition_year"]=1904
    with pytest.raises(curator.ReviewError,match="canonical author"):curator.prepare_bundle(plan([row]),dec)
    for selected in (
        {"topic_id":"unknown-new-topic","tier":"Easy","section_id":old["id"]},
        {"topic_id":"derivatives","tier":"Easy","section_id":old["id"]},
        selection("thompson-1914-power"),selection(old["id"],"Unknown"),
    ):
        with pytest.raises(curator.ReviewError):curator.prepare_bundle(plan(select=[selected]),approvals())

def test_bounded_inputs_stale_review_and_output_symlink_refusal(tmp_path):
    with pytest.raises(curator.ReviewError,match="Duplicate"):curator.parse_json(b'{"schema":1,"schema":2}')
    with pytest.raises(curator.ReviewError,match="Non-finite"):curator.parse_json(b'{"value":NaN}')
    big=tmp_path/"too-big.json";big.write_bytes(b"x"*(curator.MAX_INPUT+1))
    with pytest.raises(curator.ReviewError,match="size limit"):curator.read_json(big)
    p=plan();p["baseline"]["sections_sha256"]="0"*64
    with pytest.raises(curator.ReviewError,match="Stale baseline"):curator.prepare_bundle(p,approvals())
    with pytest.raises(curator.ReviewError,match="batch"):curator.prepare_bundle(plan([fixture_row(i) for i in range(1,6)]),approvals())
    p=plan();p["arbitrary_book_url"]="https://example.invalid"
    with pytest.raises(curator.ReviewError):curator.prepare_bundle(p,approvals())
    symlink=tmp_path/"existing-link";symlink.symlink_to(ROOT, target_is_directory=True)
    with pytest.raises(curator.ReviewError):curator.write_review_bundle(symlink/"should-not-write",{"review.report.json":b"test"})
    assert not (ROOT/"should-not-write").exists()

def test_inventory_exposes_exact_approved_recipe_contract_and_no_write(capsys):
    assert curator.main(["inventory"])==0
    value=json.loads(capsys.readouterr().out)
    assert value["status"]=="READ_ONLY_EXISTING_CATALOGUE" and value["section_count"]==24
    assert value["baseline"]==plan()["baseline"]
    assert len(value["topics"])==20 and {r["id"] for r in value["recipes"]}==set(corpus.RECIPES)
    assert value["review_policy"]["rights_basis"]==curator.BASIS
