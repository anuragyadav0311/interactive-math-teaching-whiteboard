# Offline maths library curator: source intake and review

Teachers already select branch → topic → difficulty → quantity in the
website. They do not need to choose a book. The operator-side workflow
below makes adding a separately reviewed book section repeatable without
hardcoding an extra button, card, source picker or other UI component. It
is deliberately **offline, review-only**, not a full-book ingestion agent,
a rights determination, a runtime model, or an automatic publication path.

## 1. Inspect the supported curriculum

Run from the InkPlot repository using its existing backend environment:

```sh
backend/.venv/bin/python scripts/review_math_library.py inventory
```

This verifies the current pinned manifests and byte-identical frontend
projections, then prints the exact current source/index hashes, topic
identifiers, branch/difficulty mappings, and supported recipe identifiers
with their exact mathematical rule. Use those values in a proposal. It
also prints the current intake limits and accepted rights/reuse scope.
It makes no network request and writes nothing.

The website currently serves 14 pinned historical sections, 11 exact
families/33 difficulty mappings; 44 browsable entries, of which 11 remain
reference-only. The new workflow does not alter those bytes, and cannot
turn a currently unsupported topic into an available one.

## 2. Review and describe the authorized section

An operator first independently verifies the exact original edition,
author identity, section/page, public-domain rights and scope, and the
mathematical concept. Retain a canonical evidence locator. Do not add a
new source just because someone asserts its license. Do not download or
supply full books, exercises, answer keys, scans, copyrighted modern
edition content, student work, credentials or private notes.

For newly proposed sections, the automatic structural policy presently
supports US-public-domain original historical editions no later than
1930 (conservative fixed admission rule), with matching canonical
Gutenberg `/files/ID/…` and `/ebooks/ID` locators. The reviewed preexisting
Yule scan is preserved as its exact pinned exception. New non-Gutenberg,
modern CC/open-license, uncertain or jurisdiction-dependent material needs
a separately approved explicit policy and rights review; the curator does
not silently widen this allowlist or claim worldwide rights.

Create a local JSON proposal using the inventory's current `baseline`:
```json
{
  "schema": 1,
  "baseline": {
    "sections_sha256": "<current inventory value>",
    "curriculum_sha256": "<current inventory value>"
  },
  "additions": [],
  "select": [
    {
      "topic_id": "finite-sequences",
      "tier": "Challenge",
      "section_id": "wentworth-1904-finite-sequences"
    }
  ]
}
```

That example is an actual no-change review of an existing authorized
section, not a new rights claim. For each authorized new section in
`additions`, supply the exact manifest fields:

* `id` (unique 8–64 lowercase letters/digits/hyphens), `title`, canonical
  `author` with life dates, `edition` including historical printing year,
  exact `section` (chapter/page), source and rights evidence locators
  `source_url`, `rights_url`, fixed `rights` text, ISO `reviewed` date.
* Only the small exact `excerpt` from that reviewed source, never a copied
  exercise; `rule`, `concept`, `family`, `tiers` and `recipe`. Copy the
  supported recipe's exact family, tiers and rule from the inventory.
  A new mathematical rule or narrower/different tier needs independent
  mathematical implementation and review, not an invented identifier.
* `content_sha256` is SHA-256 of UTF-8 `excerpt + "\n" + rule`. It must
  match the exact supplied text and recipe. The aggregate short excerpt
  cap is 25 words per canonical author across the entire candidate.
  Exact duplicate IDs, excerpt-plus-rule hashes, book section/recipe
  locators and inconsistent existing book identities are refused.

The optional `select` array specifies deliberate preferred-source
changes for existing topic-tier pairs. It cannot change the branch,
difficulty wording, topics or mathematical capability. Leave it empty
to add proposed eligible sections while preserving current preferred
sources. The generated eligible-source report lists all matching
sections for each current topic/tier, with the proposed preferred
section clearly distinguished. Runtime currently uses one explicitly
approved preferred section per tier; it does not dynamically select an
arbitrary book or perform general retrieval. An approved additional
section is visible in existing optional advanced source selection;
the simple teacher flow remains unchanged.

## 3. Separately bind curator evidence to the exact proposed record

Run:

```sh
backend/.venv/bin/python scripts/review_math_library.py digest \
  --proposal /path/to/proposal.json
```

The printed section digests bind *all* fields, not merely the excerpt.
This operation never authorizes anything. After actually reviewing the
edition and rights, a curator separately prepares `approvals.json`.
A no-additions review has `{"schema":1,"approvals":[]}`. Each proposal
addition requires exactly one declaration with fields:

```json
{
  "schema": 1,
  "approvals": [
    {
      "section_id": "<exact proposed id>",
      "section_sha256": "<exact digest produced above>",
      "edition_year": 1904,
      "reviewer": "<authorized curator label>",
      "reviewed": "<same ISO date as proposed record>",
      "rights_basis": "US_PUBLIC_DOMAIN_ORIGINAL_EDITION_PRE_1931",
      "reuse_scope": "SHORT_REVIEWED_EXCERPT_AND_ORIGINAL_EXERCISES_ONLY",
      "evidence_review": "<brief account of exact title/edition, section and rights record independently inspected>"
    }
  ]
}
```

The year in the example is illustrative; it must match the actual
reviewed printing. Declarations are local, self-attested inputs from an
authorized human curator. The tool rejects missing, altered, unknown,
duplicate or incompatible declarations, but **cannot authenticate the
reviewer or certify copyright/legal rights**. Do not treat a declaration,
successful digest, or candidate generation as permission or an approval
to activate. The exact source and reviewer evidence require human
verification. Do not put secrets or personal records in these metadata
fields. The tool does not fetch any URL or book to infer rights.

## 4. Build and inspect a review-only artifact

Choose a **new external** output directory (not in the checkout):

```sh
backend/.venv/bin/python scripts/review_math_library.py prepare \
  --proposal /path/to/proposal.json \
  --approvals /path/to/approvals.json \
  --out /path/to/new-review-directory
```

Each batch is bounded: at most four additions, twelve selection changes,
twelve proof pairs, 16KiB input file, 48 candidate sections/48KiB candidate
manifest (upper review caps, not active runtime limits), fixed existing
8KiB index limit, 25 excerpt words per canonical author. Each affected
source-tier pair gets two fixed sample seeds, five unique original
questions per seed, deduplication and direct independent exact proof
using the existing approved recipe/checker. Any failure refuses the
bundle. A no-op selection can explicitly recheck an already approved
source. There is no user/board input in proof sampling, arbitrary
expression execution, external request or model call.

A successful bundle has:

* `practice_sections.review.json`, `practice_curriculum.review.json`:
  candidate canonical manifests; existing records unchanged, proposed
  additions deterministically ordered, only explicit preferred selections
  updated.
* `practiceSections.review.ts`, `practiceCurriculum.review.ts`: exact
  deterministic frontend data projections; these are **not installed**.
* `eligible_sources.review.json`: indexed potential sections by existing
  branch/topic/tier, with the preferred selection distinct.
* `review.report.json` (written last): status
  `REVIEW_ONLY_NOT_ACTIVATED`, exact baseline/candidate digests, all artifact
  checksums, curator declarations, sample counts and suggested required
  runtime section/byte caps. Absence of the final report marks an
  incomplete bundle. Report is not a digital signature or license
  confirmation.

The tool refuses existing destination paths and output under the
repository, including paths resolving there through symlinks. It has no
activation, application mutation, repository-write, push or deploy mode.

## 5. Separate gated activation (not performed by the curator)

A reviewer must verify the actual evidence, rights and exact edition,
confirm original recipe scope and samples, examine the candidate diff
and verify all hashes. Then, only after separate approval, a developer
can apply the reviewed manifest/index and generated frontend projections
as a grouped source change, explicitly review and adjust the runtime
**manifest hashes and bounds** in practice_corpus.py and
practice_curriculum.py if required, and run the repository's full
source/curriculum, exact-math, worker, teacher/student, UI and regression
acceptance tests. The active runtime loaders still enforce their exact
pins first, so they reject an external candidate with a different hash.
The live practice path still requires `select_section` on the pinned
catalogue. Recipe sampling and structural checks in this offline tool
do not grant access to the runtime provider, classroom or database.

Unknown licenses, new mathematical families, large-scale licensed
content ingestion, arbitrary AI-generated questions and live provider
acceptance remain separately scoped. The candidate report is the
pre-indexed review artifact enabling future accurate source additions,
not a claim that all textbooks or mathematics branches are integrated.

## Verified intake evidence

- 24/24 targeted tests, including actual already pinned Wentworth source
  proof sampling and distinctly synthetic (no real book or rights asserted)
  positive multi-source candidate fixtures. Exact synthetic candidate
  manifest/index hashes are rejected by both runtime loaders; default
  current section unchanged. Canonical record/selection/declaration order
  yields identical artifacts. Unknown rights/edition, missing/mismatched
  separate declaration, stale baseline, unsafe locator, mismatched Gutenberg
  IDs, unknown rule/tier/topic, duplicate IDs/excerpts/locators,
  non-finite/duplicate/oversized JSON, author cap, mismatched output hashes,
  arbitrary artifact names, existing output and repository/symlink output
  fail closed. Writer caps each review artifact at 64KiB.
- 70/70 selected current-source/index/original-recipe cross-family
  regressions (94 deselected); one preexisting Starlette deprecation warning.
- Actual executable `inventory`, `digest` and `prepare` used four *existing*
  approved sections: Wentworth finite sequences, Dickson quadratic,
  Thompson chain rule and Yule descriptive statistics. Forty independently
  checked questions, including symbolic and structured families; no new
  source or preferred selection activated. Repeated actual external
  bundles matched byte-for-byte, and their manifest/index/TypeScript mirrors
  matched the four existing pinned repository files. Both active
  manifest SHA-256 values remained unchanged. No new book acquisition,
  model load, network provider, live data access, push or activation.
