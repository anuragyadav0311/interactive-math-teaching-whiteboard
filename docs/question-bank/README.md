# Source-backed mathematics question bank

**New bulk intake:** [BULK-INGESTION.md](BULK-INGESTION.md) describes the
separate offline 853-unit source review database, 118 independently certified
new source subparts (544 retrievable source records), exact source licenses,
and the separate tested reviewed-pack index prototype. Raw intake is never
a teacher-facing verified question merely because it has a source key.

**Engineering extension receipt:** see [ENGINEERING.md](ENGINEERING.md) for the
unchanged engineering branch, 128 direct exercises from seven author books, the
previous total426 across66 topics/15 works, and separate licensed attribution.
The newer bulk extension above adds118 linear-algebra source subparts, taking
the directly retrievable total to544 across73 topics/15 works.
The original 298-question section below is retained as a historical receipt.
**Optional current indexed v2:** [INDEXED-V2.md](INDEXED-V2.md) describes
the separate default-off revisioned corpus of 876 questions / 122 topics /
19 actual author works, preserving the exact 544 legacy records. Four
independently certified additional packs contribute 64, 114, 68 and 86 authentic
exercise parts. Only this explicit v2 capability serves the expanded records;
the existing v1 catalogue and source inputs remain unchanged.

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
   The first tranche does NOT cover the whole syllabus. The two then-uncovered
   branches initially showed zero imported exercises; see the current tranche below.
5. **Optional teacher slide matching.** Local-only pasted complete formulas
   (one per line) or explicitly selected .pptx text are reviewed in the
   teacher's tab, with exact literal exclusion and optional topic suggestions.
   The bounded local PPTX parser is implemented and Chromium-tested, not
   uploaded. Image OCR/semantic equivalents are not silently inferred.
   No uploaded slide corpus, model usage, or durable classroom data.
   Teacher must consent to use of materials; actual Safari/Windows evidence
   remains separate. See the precise verification receipt below.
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

### Historical initial counts: 152 direct questions, 16 topics, 2 historical books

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

Initial branch totals: Calculus 72, algebra 55, linear algebra/geometry 25,
probability/statistics 0, proofs/discrete 0. All 152 reviewed records
certified; no equivalent duplicate fingerprint admitted. Full calculus breadth, D/E and actual geometry were initial gaps; the next tranche adds coverage, not completeness.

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


## Broadening tranche: 235 directly indexed questions, 32 topics, six works

Four additional original historical editions are now used at exercise level:
- G. H. Hardy, *A Course of Pure Mathematics*, Cambridge University Press,
  third edition 1921, [exact historical edition, PG 38769](https://www.gutenberg.org/ebooks/38769).
  The catalogue marks it public domain in the USA and the author died 1947.
  Examples LVIII printed 329 and Chapter V miscellaneous examples 234 are
  transcribed at the original equation/parameter level. Finite both-sided
  and infinite limits are independently re-evaluated, not generated.
- Augustus De Morgan, *Elements of Arithmetic*, Walton and Maberly,
  seventeenth-thousand printing 1858, [exact title page and exercise text, PG 68662](https://www.gutenberg.org/ebooks/68662).
  Author died 1871; actual GCD/LCM exercises pp. 49 and 51. Positive integer
  parameters and exact Euclidean identities checked.
- W. A. Whitworth, *Choice and Chance*, fourth enlarged edition 1886,
  [Cornell digitization with public-domain rights statement](https://commons.wikimedia.org/wiki/File:Choice_and_chance%3B_an_elementary_treatise_on_permutations%2C_combinations%2C_and_probability%2C_with_640_exercises_%28IA_cu31924002940280%29.pdf).
  Author 1840–1905. The original title-page preface reports 640 exercises;
  only the selected 30 original problems below are reviewed and admitted,
  not all 640. Exact source words, operands and conditions were retained
  with newly worded instructions. Counting uses bounded factorial identities,
  Euclidean identities and independent finite enumeration. Exercise 265's
  attempted answer 7/36 was rejected; actual double-letter enumeration
  gives 1/6. No copied protected answer key, no real gambling content.
- H. E. Slaught and N. J. Lennes, *Solid Geometry with Problems and
  Applications*, Allyn and Bacon revised edition 1919,
  [PG 29807 exact title and 1919 copyright date](https://www.gutenberg.org/ebooks/29807),
  with both authors' death dates 1937 and 1951 respectively
  ([Smithsonian biographical record for Lennes](https://www.americanhistory.si.edu/fr/collections/object/nmah_1082771)).
  Source projection exercise Appendix II p.190 and supplementary computation
  pp.160–161. Exact trig identities and cross-sectional integration confirm
  geometric numerical results.

Additional Thompson original exercises XIX and XVIII and IX now include
integration by parts/substitution, definite integral areas and averages,
an improper endpoint, volumes of revolution and local extrema. Thompson
XVIII.5 includes both original requested regions (4/7 and 1/21), not just
one. The original XVIII.1 ambiguous signed-area answer is not imported.
As with the initial sources, only these exact historical underlying works
are included, no modern protected edition or full scanned textbook.

### Historical second-tranche coverage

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
| Algebra & functions | Quadratic equations | 9 | 11 | 0 |
| Algebra & functions | Rational equations and restrictions | 0 | 4 | 12 |
| Algebra & functions | Collecting like terms | 10 | 6 | 3 |
| Linear algebra & geometry | Two-variable linear systems | 8 | 8 | 0 |
| Linear algebra & geometry | Linear systems with fractions | 0 | 2 | 7 |
| Calculus | Finite limits and indeterminate forms | 1 | 1 | 5 |
| Calculus | Limits at infinity | 0 | 2 | 1 |
| Calculus | Integration by parts and substitution | 0 | 3 | 3 |
| Calculus | Definite integration and mean values | 1 | 1 | 1 |
| Calculus | Improper integrals | 0 | 0 | 1 |
| Calculus | Volumes of revolution | 0 | 1 | 0 |
| Calculus | Stationary points and local extrema | 0 | 2 | 0 |
| Algebra & functions | Trigonometric projection | 5 | 1 | 0 |
| Linear algebra & geometry | Solid geometry and volume | 3 | 8 | 1 |
| Probability & statistics | Finite sample space and letter probability | 1 | 6 | 2 |
| Probability & statistics | Position and matching probability | 1 | 2 | 1 |
| Probability & statistics | Bernoulli and binomial probability | 0 | 3 | 1 |
| Probability & statistics | Multinomial probability | 0 | 0 | 1 |
| Discrete mathematics | Greatest common divisor and least common multiple | 4 | 3 | 5 |
| Discrete mathematics | Combinations and ordered arrangements | 3 | 4 | 3 |
| Discrete mathematics | Combinatorial parity | 0 | 1 | 1 |

Second-tranche branch totals: calculus 95, algebra/functions 61, linear algebra/geometry
37, probability/statistics 18, discrete mathematics 24. These are **235 actual
stored source exercises**, not 235 templates or AI-generated questions.
Source-level subparts are counted individually where the original enumerates
separate mathematical tasks. Difficulty is a reviewed structural tier,
not a learning-outcome calibration. Uncovered advanced calculus, continuity,
general convergence/proofs, vector/matrix/eigenvalue geometry and statistical
inference are explicit curriculum gaps. The bank is designed for future
reviewed tranches; a source bibliography entry does not count as an imported
book. The historical probability set is not represented as broad statistics.

Artifact SHA-256:
`277331855cd53e402e7f1e0d06a3b4db62c2043d4d0bf059fb7e3daf2691dbf2`.
Compiler certified all 235 independent keys, zero equivalent duplicate
fingerprints. New wrong-key controls across 24 certificate kinds, complete
original two-area check, source-url and route controls: actual SQLite 7/7
passed (pre-existing Starlette deprecation warning only). Existing focused
frontend 15/15, TypeScript, scoped lint, production build passed. Real
compiled browser 19/19 with bank on and 3/3 bank off. Checked actual new
Whitworth retrieval, all five branches nonempty, unsupported tier disabled,
previous exact distinct retrieval/attribution/role/fallback/no-leak controls.
No production data, published deployment, model use or remote inference.


## Local teacher PowerPoint extraction and reviewed matching

The teacher may select a .pptx of at most 12 MiB, then explicitly press
**Read slide text on this device**. The file chooser alone reads nothing.
The reader is client-only, no server upload, model, network, external
relationship, macro execution or durable file/excerpt store. It accepts a
bounded ordinary ZIP with 512 entries, at most 100 numbered slide XML parts,
256 KiB declared expansion per slide and 1 MiB aggregate slide XML;
native deflate receives bounded 4 KiB input chunks and stops when the
declared output limit is exceeded. Central/local names, offsets, methods,
actual lengths, data descriptors, non-overlap and slide CRC32 are checked.
Reject encryption, ZIP64, unsafe names, duplicate parts, symlinks, macros,
DTD/entity declarations and malformed XML. It reads DrawingML shape/table
text, joins split runs, preserves paragraph and line-break boundaries, and
ignores speaker notes, external URLs, media and embedded files. Ordered
by slide part number (not a guarantee of presentation order); hidden
slide parts may be included, and the teacher must review the extracted
text. The 16,000-character display cap is explicit and any truncation
is disclosed. Older .ppt, PDFs, charts/indexed graphics, OCR, complex
math markup, equivalent formulas and semantic paraphrase matching are
not silently interpreted. Unsupported browser deflate displays a clear
paste fallback; no server fallback is performed.

After reading (or manually entering text), teacher independently reviews
the editable excerpt and clicks literal-match exclusion. Actual complete
formula (or stored exact question text) identifiers are excluded; only
bounded existing source IDs and ordinary retrieval filters are sent, never
the PPTX or original text. Keyword-based possible topics are reviewed and
teacher chooses a topic explicitly; no automatic retrieval, generation
or alteration. The existing original generator, answer-key separation,
role/room and features-off boundaries remain intact.

Verification: 18/18 actual isolated local ZIP fixture tests including
stored/deflated entries, valid data descriptor, standard CRC32, rejected
unsafe paths, local name mismatches, encrypted/unsupported method, ZIP64,
symlinks, macros, overlapping headers, DTD/entity declarations, declared
and actual expansion mismatch, duplicate parts, malformed and oversized
files, slide and aggregate caps. Combined focused frontend 33/33, scoped
TypeScript/lint and production build green. Actual Chrome compiled private
teacher/student test 25/25 enabled and 3/3 disabled. Real owned synthetic
deflated PPTX file chooser does not read before explicit action; malformed
file fails without excerpt mutation; split text runs join into a complete
quadratic expression, notes and external URL ignored, no automatic
exclusion, teacher reviews and selects topic, exact source ID excluded,
no raw slide material in actual API bodies/student frames, no browser
external request or JS exception, 390px layout and existing PDF flow.
Physical Safari/Windows and teacher-supplied slides are not claimed.


## Bounded direct-catalogue acceptance: 298 stored exercises, 43 topics, eight works

This closes the **initial bounded catalogue**, not an all-textbook/full-maths
promise. Additional content addresses continuity, implicit calculus,
non-geometric telescoping sums, the remaining eight Thompson XIX integration
problems, actual descriptive/inferential introductory statistics and
determinant/Cramer systems. All 14 source problems in Thompson XIX are now
represented, including connected real domains of logarithmic/rational
primitives; no expansion by inventing parameter variants. The source
bibliography for the earlier original generator remains a separate
reference resource.

New sources:

- **David M. Lane (project lead), Online Statistics Education: A Multimedia
  Course of Study**, Rice University, University of Houston–Clear Lake and
  Tufts University, official web version 2.0 (undated, reviewed 2026-12-29).
  [The official project explicitly dedicates the work to public domain and
  permits unrestricted reproduction](https://onlinestatbook.com/).
  Source-matching links: [Chapter 3](https://onlinestatbook.com/2/summarizing_distributions/ch3_exercises.html),
  [bivariate data](https://onlinestatbook.com/2/describing_bivariate_data/ch4_exercises.html),
  [normal distributions](https://onlinestatbook.com/2/normal_distribution/ch6_exercises.html),
  [estimation](https://onlinestatbook.com/2/estimation/ch8_exercises.html),
  [regression](https://onlinestatbook.com/2/regression/regression_exercises.html).
  Only the author's own stand-alone numerical exercise subparts are
  transcribed, not actual participant data/case studies, optional
  permission-only third-party exercise sections or the instructor answer
  manual. Exact rational answers, source data and independently checked
  decimal estimates (normal CDF checked independently by bounded
  quadrature and inverse residual) are reviewed and clearly rounded.
- **Leonard E. Dickson, First Course in the Theory of Equations**,
  John Wiley & Sons, 1922 original, author 1874–1954,
  [Project Gutenberg PP 29785, exact PD USA edition](https://www.gutenberg.org/ebooks/29785).
  Ch. VIII printed pp.122, 126, 128 and 129, numerical 3×3/4×4 determinants,
  source asked-for symbolic identities and complete three-variable systems.
  Independent determinant expansion and fraction-free elimination,
  Cramer and exact residuals with separate solve; original proof prompts and
  short verified derivations preserved.

The current publisher OpenStax licensing page explicitly prohibits
generative-AI offering use without permission and is CC BY-NC-SA;
[its reuse terms](https://openstax.org/books/calculus-volume-1/pages/1-introduction)
were reviewed but no current material was ingested. Other unverified,
inaccessible, protected or restricted editions remain reference-only.
No title is counted as imported unless a retained exercise was verified.

### Actual source counts

| Work | Verified stored exercise records |
| --- | ---: |
| Silvanus P. Thompson (1851–1916) • Calculus Made Easy | 93 |
| G. A. Wentworth (1835–1906) • The First Steps in Algebra | 80 |
| G. H. Hardy (1877–1947) • A Course of Pure Mathematics | 17 |
| Augustus De Morgan (1806–1871) • Elements of Arithmetic | 12 |
| William Allen Whitworth (1840–1905) • Choice and Chance | 30 |
| H. E. Slaught (1861–1937) and N. J. Lennes (1874–1951) • Solid Geometry with Problems and Applications | 18 |
| David M. Lane (project lead), Rice University • Online Statistics Education: A Multimedia Course of Study | 35 |
| Leonard E. Dickson (1874–1954) • First Course in the Theory of Equations | 13 |

### Current actual branch and topic/difficulty counts

| Branch | Easy | Standard | Challenge | Total |
| --- | ---: | ---: | ---: | ---: |
| Calculus | 23 | 41 | 46 | 110 |
| Algebra & functions | 24 | 22 | 15 | 61 |
| Linear algebra & geometry | 15 | 19 | 16 | 50 |
| Probability & statistics | 15 | 25 | 13 | 53 |
| Discrete maths & number theory | 7 | 8 | 9 | 24 |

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
| Algebra & functions | Quadratic equations | 9 | 11 | 0 |
| Algebra & functions | Rational equations and restrictions | 0 | 4 | 12 |
| Algebra & functions | Collecting like terms | 10 | 6 | 3 |
| Linear algebra & geometry | Two-variable linear systems | 8 | 8 | 0 |
| Linear algebra & geometry | Linear systems with fractions | 0 | 2 | 7 |
| Calculus | Finite limits and indeterminate forms | 1 | 1 | 5 |
| Calculus | Limits at infinity | 0 | 2 | 1 |
| Calculus | Integration by parts and substitution | 0 | 4 | 10 |
| Calculus | Definite integration and mean values | 1 | 1 | 1 |
| Calculus | Improper integrals | 0 | 0 | 1 |
| Calculus | Volumes of revolution | 0 | 1 | 0 |
| Calculus | Stationary points and local extrema | 0 | 2 | 0 |
| Algebra & functions | Trigonometric projection | 5 | 1 | 0 |
| Linear algebra & geometry | Solid geometry and volume | 3 | 8 | 1 |
| Probability & statistics | Finite sample space and letter probability | 1 | 6 | 2 |
| Probability & statistics | Position and matching probability | 1 | 2 | 1 |
| Probability & statistics | Bernoulli and binomial probability | 0 | 3 | 1 |
| Probability & statistics | Multinomial probability | 0 | 0 | 1 |
| Discrete maths & number theory | Greatest common divisor and least common multiple | 4 | 3 | 5 |
| Discrete maths & number theory | Combinations and ordered arrangements | 3 | 4 | 3 |
| Discrete maths & number theory | Combinatorial parity | 0 | 1 | 1 |
| Probability & statistics | Descriptive statistics: mean and median | 3 | 0 | 2 |
| Probability & statistics | Transforming statistical moments | 0 | 2 | 0 |
| Probability & statistics | Correlation and covariance | 1 | 1 | 0 |
| Probability & statistics | Normal distribution and percentiles | 7 | 8 | 2 |
| Probability & statistics | Confidence intervals | 0 | 0 | 2 |
| Probability & statistics | Linear regression and explained variation | 2 | 3 | 2 |
| Calculus | Continuity and removable/infinite discontinuities | 1 | 2 | 0 |
| Calculus | Implicit differentiation | 0 | 0 | 2 |
| Calculus | Infinite telescoping series | 0 | 0 | 2 |
| Linear algebra & geometry | Determinants and determinant identities | 4 | 1 | 4 |
| Linear algebra & geometry | Three-variable linear systems by Cramer rule | 0 | 0 | 4 |

**Remaining unrepresented subject coverage.** Every one of A–E has actual
direct questions. Calculus still needs broad continuous functions on
intervals, rigorous epsilon-delta/IVT proofs, general limits and asymptotic
techniques, related rates/tangents/optimization in more varied contexts,
full convergence/alternating/power/Taylor series, multiple integrals,
gradients/directional derivatives, Lagrange multipliers and vector
calculus. Algebra/functions has no general inequalities, polynomial
degrees beyond current quadratics, logarithm/equation/inequality families,
general trigonometric equations/identities or broad functions. Linear
algebra/geometry has determinant/linear systems and solid geometry but no
broad vector operations, inverse matrices, eigensystems, vector spaces,
rank/null-space or analytic geometry course yet. Probability/statistics has
exact finite and repeated trials, introductory moments, normal distribution,
known-sigma interval and simple linear summaries; general sampling,
t/chi-square tests, other distributions, hypothesis testing, ANOVA,
multiple regression and broader applied statistics are not imported.
Discrete maths includes GCD/LCM, arrangements, finite count and parity;
formal proofs/induction/contradiction, congruences/modular arithmetic,
recurrences, sets/logic, relations, graph theory and general number theory
need separately reviewed exercise packs. Empty tier choices must be shown
as zero and disabled; no invented content, AI or silent substitution.

### Extending safely without a model

The data store is the deterministic immutable indexed catalogue loaded once
per process; each retrieval selects actual stored question IDs from the
topic/tier pool. No AI or solving occurs at retrieval. For future approved
source packs, use exact source edition/rights allowlist, local text/OCR
transcription reviewed against original exercise locators and original
parameters (not arbitrary scanned copyrighted books), independently
authored keys, topic/difficulty classification and duplicate checks.
For a new exercise kind, implement an independently checked bounded
certificate first; unsupported proofs or uncertain extraction stay out.

The new offline stage_pack.py accepts a structured local JSON pack of
sources, topics and up to 500 reviewed exercises. It compiles the exact
prior manifest and merged candidate, rejects identity/source redefinition,
answer mismatch, unsupported maths, stale rights, equivalent questions or
duplicate locator, and exclusively creates a new review-only manifest
for inspection, never overwriting the existing review source, runtime
artifact or pin. No network, provider, source scanning service or action
on actual source file until explicit reviewed adoption.

    backend/.venv/bin/python docs/question-bank/stage_pack.py --pack REVIEWED_LOCAL_PACK.json --out NEW_CANDIDATE_REVIEW.json

The existing bounded compiler then verifies the explicit reviewed candidate
and writes the deterministic artifact only with --write. Changing the
runtime pin remains an intentional reviewed source change. Current caps
(3,000 records, 120 topics, 2 MB manifest/artifact, 500 questions per pack,
10 per retrieval and 256 exclusions per open session) are engineering
limits, not a cap on the envisioned curriculum. Beyond them, version
reviewed packs in shards or migrate the same immutable IDs/provenance and
indexes to a static SQLite/SQL database; measure memory, matching latency,
pagination and uniqueness before increasing limits. No automatically
generated substitutes and no paid AI/API required.

### Exact final bounded content artifact

SHA-256 f74bcc39e09397672cd401776729967e4af90b333c651d1308131a0888334ee3.
Offline compiler certified all 298 with no equivalent duplicate signatures.
The new stats binomial attempted key 0.2026 was rejected and independently
corrected to 0.2049 (exact 3437005/16777216, normal approximation 0.2037).
The actual browser verified all five branch labels and counts, all 43
topic labels and all 129 topic/difficulty counts; zero tiers disabled.
Actual modern publisher-declared public-domain source retrieval works
with three exact mean/median records and teacher key; original historical
source retrieval, local PPTX, exact exclusions/no duplicates, PDFs and
original fallback preserved. Full integration acceptance is a separately
recorded result, not represented by only this focused test.
