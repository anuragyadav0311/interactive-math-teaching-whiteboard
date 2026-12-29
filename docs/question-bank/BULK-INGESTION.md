# Bulk textbook source intake and reviewed pack progression (29 Dec 2026)

This is deliberately separate from the existing page-level exercises and
original-variant generator. There are two different counts:

- **853 raw authored source exercise units** in a separate offline review SQLite
  database. None is served as a verified exercise merely because it exists.
  805 units do not overlap the previous 426 active questions; 414 have actual
  author-supplied answers/solutions, not necessarily independently checked.
- **544 independently reviewed directly retrievable exercise records**, after
  118 explicit source subparts from 32 whole original Lebl exercise lists are
  merged with the prior exact 426. The library now covers 73 topics across
  15 actual source works; current engineering128 still separate, linear
  algebra168, calculus110, algebra61, statistics53, proofs/discrete24.
  No invented question variants, downloaded protected commercial textbook
  banks, provider calls, or default-on deployment. Existing 426 compiled
  record objects/66 topics/15 sources are identical and all old raw review
  input is preserved (two append-only new blocks).

## 1 – Exact source intake

`bulk_sources.json` fixes original book title, author, edition, official
repository commit, per-file byte count, SHA-256 and Git blob identity. Input
is source text only; no LaTeX/PreTeXt/JavaScript or interactive exercises
executed. Original license remains with adapted corpus and checked keys.

| Source | Exact approved source revision | Section/raw counts | Author-provided keys |
| --- | --- | --- | --- |
| Jiří Lebl, *Notes on Diffy Qs*, 6.12 (2026) | `27b9e725d757eb61dccb38dcb7e1a3cbe7250799` | 686 Exercises-section units in 58 sections; 62 inline excluded | 247 |
| Matthew Boelkins, *Active Calculus Single Variable*, second edition (2025) | `7a1df88a01aee7e55922bff1513ca2019c0e5af5` | 167 static source units in 49 sections; 330 interactive/third-party references excluded | 167 |

Both exact author works have a CC BY-SA 4.0 reuse grant: [Lebl author site](https://www.jirka.org/diffyqs/),
[official repository license](https://github.com/jirilebl/diffyqs/blob/27b9e725d757eb61dccb38dcb7e1a3cbe7250799/LICENSE.md)
(dual license, we use **BY-SA**, not BY-NC-SA); [Boelkins second edition author
colophon](https://activecalculus.org/single/frontmatter-3.html) permits copying
and adapting, even commercially, with attribution and share-alike. Exact
Boelkins source/edition metadata matches the publicly linked author repository.
The 113 selected text files total 3,323,577 bytes; no book archives, figures,
interactive package execution, or gated instructor resource access.
OpenStax and CLP current NC-SA versions remain excluded from reuse.

`bulk_stage.py` validates the exact local source root and file digests,
parses only exercise-section units and explicit author answers, keeps raw
TeX/XML as unexecuted data, exact source path/id/line, branch/topic and
**provisional** structural difficulty label, marks context/attribution and
exact raw duplicates/active overlap review flags. All 48 source exercise
units overlapping the older 51 Lebl subparts are explicitly marked; no new
verified count until independent proof. SQLite CHECK `active=0` and
`review_status='pending-independent-check'`; nonpublic, no app route.

```sh
# After retrieving the 113 exact pinned author text paths separately, with
# the relative source-root directories specified by the manifest:
python3 docs/question-bank/bulk_stage.py --source-root /path/to/reviewed-source \
  --baseline /path/to/frozen-compiled-426.json --output /path/to/new-pending.sqlite3
python3 docs/question-bank/test_bulk_stage.py
```

Input is the frozen previous exact compiled426 digest (no silent change of
review reference if current active catalogue has advanced). Same data and
baseline reproduced byte-for-byte pending SQLite SHA
`4d37075e54f19edfbc023d1010b995b70f23750dff5d8fc8a03e40193ec9090c`,
~1.8 MB, 853 distinct raw prompt fingerprints; integrity/FK checks pass,
read-only update refused. Local 2,000 indexed lookup p50 3.88µs/p95 7.38µs
were measured for the pending database alone, not network/app page timings.

## 2 – Higher-volume exact certificate promotion

`bulk_matrix_certificate.py` maps only complete exact author task lists from
pinned Lebl appendix/systems chapter to numeric operations: Fraction-based
first calculation and separate strict SymPy compiler certificate; exercise
subpart and parent prompt SHA, original source locator, checked author key
when provided. 121 actual parts, 118 exact certified; one equivalent part
excluded as duplicate, two symbolic matrices left pending rather than guessed.
58 author-supplied key parts separately confirmed across exact dimensions.
All 118 corrupt answer controls and 3 wrong source/locator/note controls
refused before integration. Structural new tiers Easy24, Standard68,
Challenge26 (not calibrated to learners). New topics cover norms/normalization,
linear arithmetic, inverses, row reduction/rank, determinants, linear maps,
projection. Existing source exercise variants and prior source licenses remain.

Exact review-only manifest SHA `41623230acb96610c2d02beda0634dad5aacb1923402fc50c94f5307a73c6673`; compiled 544 digest
`c3688f8a50482491ab3b71133ef3a6e19eed4acd696f3cead165d4d72a6886ac`, 508,708 bytes, zero duplicate fingerprints.

## 3 – Scalable reviewed pack index (separate verified prototype, not a route)

`reviewed_pack_store.py` demonstrates an incremental compiled-pack index,
only explicitly pinned independently reviewed compiler artifacts, each ≤2 MB
and ≤3,000 records; bounded manifest up to 100 packs/100,000 rows, union
source/topic definitions, immutable digest-pinned read-only SQLite, unique
source locator/id/fingerprint. Pre-existing and future independently reviewed
packs can be added without handing a massive question bundle to the browser.
Pending raw DB cannot be promoted by this builder. Pack duplicate/conflicting
metadata aborts; no output if failure; exact existing file not overwritten.

Actual two-pack 426+118 = 544 reviewed corpus indexed into a separate 933,888B
SQLite DB SHA `5b4f19ecef6edbedc55659f32462ee80a5d92a8bcbf2bc9c750a6a75ea5037b2`
byte-identical repeat, build 46ms. All544 record objects individually identical;
metadata result554B, 15 paged matching responses at37 rows max8.2KB each,
no answer fields, all IDs/formulas exact. Indexed lookup + random select +
exclusion all219 topic/tier cells p50 31µs, p95 127µs locally. 12 negative
controls for stale hash/revision, oversized page/count, unknown exclusion,
read-only write and duplicate alternate pack fail closed. None of these
numbers is a remote/network latency claim or a claim 100k real exercises.

Current production route retains its strict existing 544 small digest-pinned
JSON and local-only teacher excerpt matching; no new provider, request text,
DB migrations or flags. The future migration uses compact branch/source
metadata and keyset `topic_page`/answer-free `matching_page` (≤128 rows),
indexed private retrieval with max10 selected records and bounded exclusions.
Before exposing this store, wire the existing teacher role/lifecycle/no-store
checks, add exact paged-response client validation, keep PowerPoint and pasted
excerpt local (page by page in browser; only reviewed excluded IDs sent),
validate selected question IDs against the exact revision and topic, and test
role withdrawal, revision races, cancellation, duplicate exclusions and
actual browser/worksheet on all supported widths. Do not weaken these existing
contracts or load all raw staged content. The stage has a working offline
indexed prototype, not a finished production-route migration.

The old two Chasnov matrix exercise parts contain 11 valid question lines;
previous frontend max10 rejected them on random retrieval. Fix increases
only the question-line limit to12, independent answer bound stays10; actual
stored question/answer/attribution bytes unchanged. This also aligns the new
offline reviewed store's per-question bound without truncating existing text.

### Integrated current small-bank gate before whole-backend test

Exact compiler reproducibility and focused bank API10/10; offline staging/
certifier/pack-store tests3/3; full frontend133/133 test files,2329/2329 tests;
scoped lint and both TypeScript configurations exit0. Actual compiled
FastAPI/Chrome bank browser54/54 enabled +3/3 default-off, all219 UI
topic/tier cells, both formerly rejected eleven-line matrix prompts,
private teacher key and actual student worksheet, all seven authored
standard-basis tasks and checked source keys; PPT local-only exclusion,
student answer privacy and original fallback remain green. All19 rendered
A4 pages inspected: five original matrix student pages, seven new source
teacher key pages and seven new source student worksheet pages. Correct
origin author/locator/license, unclipped matrix lines and separate student
answer space with no key. Full exact integrated SQLite and disposable PG
run separately before any source push. No remote publication/activation.
