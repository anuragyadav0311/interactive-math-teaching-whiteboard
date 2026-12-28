# Source-backed mathematics question bank

This is the new direct-exercise library, separate from the 22-family original
variant generator and from all hosted/local AI readers. It is opt-in via
`ASSISTANCE_QUESTION_BANK=1` in an otherwise enabled private practice
deployment. The value defaults to 0; no live deployment or provider
activation is included. In the teacher's existing AI tools → Practice
questions dialog, an advertised bank is the primary mode. Original variants
and Advanced options remain explicit, unchanged fallback paths.

## Requirements and staged evidence (initial tranche, 2026-12-29)

1. **Exercise-level catalogue/rights.** Read the exact historical exercise
   pages, not modern books with incompatible rights. Retain original
   parameters, tasks, section/part/page and attribution. Only two books were
   ingested in this first tranche; neither of the complete source editions nor
   a copied instructor answer bank is stored or redistributed. New sources
   require an explicit edition/permission review. Existing curated reference
   bibliography stays separate.
2. **Offline verification and indexed retrieval.** Compile an immutable
   question+stored-answer data artifact. Validate rights, question identity,
   supported bounded grammar, independently derived expected answers,
   exact solution/domain completeness, and duplicate signatures. Runtime
   loads only the pinned reviewed artifact once and indexes by topic/tier.
   It does not run the symbolic engine or a generator on retrieval.
3. **Teacher UI.** Existing private authorized classroom and saved-board
   entry. Honest topic counts, Easy/Standard/Challenge structural skill
   tiers (not empirically calibrated), no silent substitutions, no repeated
   row within a set or during successive selections in the same open bank
   unless the teacher expressly resets history. Separate student
   question-only preview/PDF and teacher key PDF, both attributed. A single
   authorized local request after selection; reauthorize on server before
   returning or exporting. No student access or board mutation.
4. **Curriculum breadth.** Expand across A Calculus (including finite and
   infinite limits, continuity, differentiations, applications, definite/
   indirect/improper integration, series, multivariable), B algebra and
   trigonometry, C linear algebra and geometry, D probability/statistics,
   E discrete mathematics/number theory. Record actual exercise counts,
   missing subtopics and verification constraints; not just new templates.
   The first tranche does NOT cover the whole syllabus. The two uncovered
   branches currently show zero imported exercises.
5. **Optional teacher slide matching.** Local-only pasted complete formulas
   (one per line) can exclude exact literal matches; the input is never
   sent. An explicit, resource-bounded PPTX text extractor plus structured
   review, topic suggestion and duplicate filtering is a next-stage gate;
   image OCR/semantic equivalents are not silently inferred. No uploaded
   slide corpus, model usage, or durable classroom data. Teacher must
   consent to use of any materials.
6. **Final release gate.** Exact-current tests: source/answer proofs,
   authenticity, rights/attribution, duplicate and domain controls,
   role/lifecycle/no-store, compiled teacher and student paths, existing
   fallback, desktop/mobile, provider-off and explicit omissions. Final
   push only after owner-authorized review. Existing Windows/model
   qualifications are not replaced by this new library.

## Reviewed original works and actual availability

- Silvanus P. Thompson, *Calculus Made Easy*, Macmillan second enlarged
  edition (1914), [Project Gutenberg #33283](https://www.gutenberg.org/ebooks/33283).
  Underlying original historical work is public domain in the United States;
  exact title page and author record establish the edition. Author died
  1916. Initial selected material: Exercises I, II, III, IV, VI, XIV, XV,
  XVI and XVII, with parts and printed page locators. Original fractional
  exponents, derivatives, partials and integration formulas unchanged.
  One apparent source-answer extraction discrepancy (XV.1) was not
  reproduced: differentiating the actual expression yields the corrected
  private answer. Real-domain assumptions are explicit where needed.
- G. A. Wentworth, *The First Steps in Algebra*, Ginn & Company 1904
  printing (copyright 1894), [Project Gutenberg #36670](https://www.gutenberg.org/ebooks/36670).
  Underlying original historical work is public domain in the United States;
  author died 1906. Source title/edition page and exercise pages 49, 165–167,
  and 181–182 verified. Includes all 36 source questions in Exercise 72
  (20 quadratics, 16 rational equations), 25 of 26 source questions from
  Exercise 65 (parameter-dependent #26 not accepted yet), and Nos. 1–19
  of 24 in Exercise 15 (later evaluated differences not admitted yet).

The historical author-death and publication windows also exceed India's
ordinary author-death-plus-60-year term for lifetime publications; still pin
exact historical source edition and avoid protected modern alterations or
third-party contributions. Any new modern open-license source must meet
actual reuse, attribution and downstream license constraints independently.
A source that appears in the existing bibliography is not automatically
authorized for exercise ingestion. The data stores separately reviewed
mathematical formulas and independently prepared keys, not copied text banks.
The main source strings are original numeric operands, formulas and
normalized instructions; no source page artwork, full PDF or OCR training
corpus is distributed.

### Certified counts: 152 direct questions, 16 topics, 2 historical books

| Branch | Topic | Easy | Standard | Challenge |
| --- | --- | ---: | ---: | ---: |
| Calculus | Power rule and fractional powers | 1 | 6 | 7 |
| Calculus | Polynomial derivatives | 4 | 0 | 0 |
| Calculus | Product and quotient rules | 1 | 2 | 3 |
| Calculus | Chain rule and nested powers | 2 | 3 | 4 |
| Calculus | Higher derivatives | 1 | 1 | 1 |
| Calculus | Trigonometric and logarithmic derivatives | 3 | 7 | 3 |
| Calculus | Partial derivatives | 0 | 1 | 1 |
| Calculus | Indefinite integrals | 5 | 4 | 2 |
| Calculus | Trigonometric integrals | 1 | 2 | 2 |
| Calculus | Exponential and logarithmic integrals | 1 | 2 | 1 |
| Calculus | Infinite geometric series | 1 | 0 | 0 |
| Algebra | Quadratic equations | 9 | 11 | 0 |
| Algebra | Rational equations and restrictions | 0 | 4 | 12 |
| Algebra | Collecting like terms | 10 | 6 | 3 |
| Linear algebra | Two-variable linear systems | 8 | 8 | 0 |
| Linear algebra | Linear systems with fractions | 0 | 2 | 7 |

Current branch totals: Calculus 72, algebra 55, linear algebra/geometry 25,
probability/statistics 0, proofs/discrete 0. All 152 reviewed records
certified; no equivalent duplicate fingerprint admitted. Full calculus
breadth, D/E and actual geometry questions remain explicit gaps.

## Data and operational contract

`reviewed-exercises.json` is curated review input only. The compiler has a
fixed edition/source/rights allowlist and bounded expression AST: no Python
eval, remote lookup, arbitrary input, unknown functions or script execution.
For derivatives and partials compare exact independently computed derivatives
to authored expected keys; for indefinite integrals differentiate the reviewed
antiderivative on the stated domain; for polynomial/rational equations derive
all exact roots, collect original denominator restrictions and check real
solver/substitution; for linear systems require exact determinant, Cramer,
residuals and independent linear solving; for simplification compare exact
polynomial expression and for geometric series confirm convergence and exact
sum. Fingerprints dedupe mathematical structure; same answer alone does not
make two different questions duplicates. This is bounded answer certification,
not general proof grading or a substitute for teacher judgement. Complete
step-by-step pedagogical explanations beyond checked result/method are not
claimed. Symbolic calculations occur only during offline review.

```sh
# From this repository, using the existing backend environment:
backend/.venv/bin/python docs/question-bank/compile.py
# Explicit reviewed regeneration only:
backend/.venv/bin/python docs/question-bank/compile.py --write
```
A changed compiled artifact additionally needs explicit review and pin update
in `backend/app/assistance/question_bank.py`. The compiled catalogue in that
directory is a small immutable data store; runtime builds a read-only,
indexed lookup and never receives teacher-authored exercise data. Serving
is not a scraping pipeline or a live database exposed to a teacher. With
larger approved imports a separately indexed immutable database artifact may
replace the JSON storage without changing the private retrieval contract.
Exact SHA pin protects the reviewed source revision; the browser rejects
stale revisions, arbitrary response shape and unknown source links.
No migration or user DB write.

## Verification record for first tranche

The first offline compile rejected all 25 system rows due to a local
compiler variable-name shadowing defect; corrected and all 152 independently
verified. Actual exact artifact SHA-256
`bb8211643237599cb16bcf96c1fda20e9d82620e722eb6882ce3ae77244058bd`.
Initial frontend type-check caught strict narrowing issues; fixed and
type-check/lint passed. Focused SQLite 6/6, frontend 15/15 (includes existing
practice client and curriculum). First real compiled browser reached the
actual student PDF and failed searchable author attribution because the
single long source line contained a Unicode dash, making that line a
visible raster instead of native text. The PDF remained local; repaired
with separate citation lines and normalized punctuation. Verified student
PDF now includes searchable source and no keys; separate teacher PDF contains
keys and source. Rerun browser 18/18 enabled and 3/3 disabled, including
actual AI tools entry, no student bank access, local-only slide exclusion,
9→8 matching eligible quadratic exercises, two nonoverlapping sets 5 then
3, explicit fallback, 390px UI, no out-of-origin requests or JS errors.
All classrooms and documents were disposable synthetic fixtures; no public
deployment, actual provider, model, teacher slide or student data used.
