# Mathematics topic library and rights-checked references

The private practice dialog now includes a local topic browser and reference
bibliography. It is not a downloaded book corpus or an AI/RAG service.

## Implemented

- Twenty local catalogue topics across algebra/functions, calculus, linear
  algebra, proofs/discrete mathematics and probability/statistics. Nine are
  working generator mappings: the three independently checked existing
  families, each at all three designed tiers. Search titles, skill keywords
  and author/book metadata locally. Unsupported results explicitly say
  reference only; no arbitrary topic string is sent to a model or generator.
- Choosing a supported topic sets the actual existing family and difficulty;
  the teacher's selected examples remain intact and source review is reset.
  Nothing generates or is uploaded by choosing a topic. The current private
  request still contains only count, tier, known family names, seed and
  explicitly reviewed mathematical examples. The bibliography and search
  query never go into the request. A deliberate click opens fixed external
  publisher/author reference links with no referring classroom URL; there
  are no embedded pages, automatic downloads, or external content requests.
- Original deterministic exercises are constructed by the S11 implementation,
  using the exact known mathematical expressions and limited candidate
  attempts. Normalized signatures prevent duplicates/source copies *within
  a set*, and keys only exist after the independent S3 worker certifies each
  expression. This is not a guarantee of uniqueness across all separate
  sets: repeated seeds deliberately reproduce a set and equivalences may
  recur across sets. No copied book exercise, solution, page, image or
  wording is used.

## Designed difficulty rubric

| Family | Easy | Standard | Challenge |
| --- | --- | --- | --- |
| Linear equations | One inverse operation, integer values | Collect variables on both sides | Rational coefficients on both sides |
| Quadratic equations | Two distinct integer roots, monic | Nonmonic or repeated roots | Discriminant cases and bounded finite parameter checking |
| Derivatives | One nonconstant monomial | Polynomial combination of two nonconstant terms | Supported sine/cosine/exponential chain with polynomial inner function |

These levels reflect structural skill requirements, not empirical student
difficulty calibration. Existing engine rejections remain partial/unsupported
instead of creating unverified answer keys. Broader calculus, including
limits, integrals, sequences, differential equations and multivariable
calculus; systems, matrices, proofs and statistics are listed only as
reference/backlog topics until independent verification is implemented.

## Verified bibliography (metadata, no imported content)

Reviewed 2026-12-27 on author or publisher pages. Licenses can differ among
editions, years, ancillary material and rights owners; pin the particular
asset/edition and approval before content ingestion. An AIM-approved book
does not by itself carry a uniform redistribution license.

| Book | Author / edition | Current official rights evidence | Decision |
| --- | --- | --- | --- |
| [College Algebra 2e](https://openstax.org/books/college-algebra-2e/pages/preface) | Jay Abramson et al., 2021 edition, current web text | Current CC BY-NC-SA 4.0; [publisher's reuse policy](https://help.openstax.org/s/article/OpenStax-textbook-licensing-and-customization); [book-specific AI permission notice](https://openstax.org/books/college-algebra-2e/pages/1-key-equations) | Link/metadata only; no generative-AI ingestion without permission |
| [Calculus Vol. 1](https://openstax.org/books/calculus-volume-1/pages/preface), [Vol. 2](https://openstax.org/books/calculus-volume-2/pages/preface), [Vol. 3](https://openstax.org/books/calculus-volume-3/pages/preface) | Gilbert Strang and Edwin Herman et al., 2016 volumes, current web text | Current CC BY-NC-SA 4.0; publisher explicitly addresses prior written authorization for generative-AI ingestion | Link/metadata only; no book content |
| [Active Calculus Single Variable 2e](https://activecalculus.org/acs2e/) | Matthew Boelkins, 2025 | [Edition colophon](https://activecalculus.org/single/frontmatter-3.html) states CC BY-SA 4.0 | Potential licensable reference candidate; separate exact source, attribution/share-alike and intended-use review |
| [Linear Algebra](https://hefferon.net/linearalgebra/) | Jim Hefferon, author-hosted online edition; exact revision unpinned | [Author's license/source page](https://hefferon.net/source.html) offers GFDL or CC BY-SA 3.0 US | Potential candidate; pin exact revision and verify individual content rights |
| [Book of Proof](https://richardhammack.github.io/BookOfProof/) | Richard Hammack, third edition | Author page specifies CC BY-NC-ND 4.0 | Reference only; no adaptation or exercise derivation without permission |
| [Introductory Statistics 2e](https://openstax.org/books/introductory-statistics-2e/pages/preface) | OpenStax, second edition | Current web CC BY-NC-SA 4.0; earlier [publisher PDF notice](https://assets.openstax.org/oscms-prodcms/media/documents/Introductory_Statistics_2e_-_WEB.pdf#page=4) states CC BY 4.0 | Conflicting edition/version notices; link only until exact applicable rights are resolved |

The [AIM approved textbook list](https://textbooks.aimath.org/textbooks/approved-textbooks/)
is a useful discovery index, not a permission to copy all listed books.
No book archive, paid text, model training set, instructor manual or
copyrighted exercise bank is fetched, copied, indexed or embedded here.

## Safe expansion plan

1. Keep first-party structured mathematical problem families as fallback.
   Establish explicit topic/subskill/level prerequisites; measure meaningful
   improvements with fixed seeded cases, independent checks and teacher review.
2. If permitted licensed reference material is later approved, register an
   exact source edition, asset digest/license/rights and attribution, allowed
   scope and retrieval boundary. Reject unknown rights and external arbitrary
   URLs. No copyrighted exercise wording or answer-bank copying; use topic
   concepts, not verbatim questions or a distinctive exercise sequence.
3. Author original parameters, novel problem structures and solutions from
   skill specifications (or reviewed model proposals after actual AI
   authorization). Verify every generated expression and complete answer with
   independent mathematical logic; normalize and deduplicate structurally.
   Applying a different title/difficulty label is not a verifier.
4. Expand answer verification by discipline: rational/algebraic simplification,
   independent derivative and critical-point paths; antiderivative derivative
   check plus domain/constant handling and definite-value checks; limits and
   series with explicit assumptions; exact rational linear-algebra certificates;
   probability/statistical assumptions and arithmetic; proof/discrete
   correctness boundaries. Unsupported claims fail closed until each family
   passes its own acceptance.
5. Future model-assisted question authoring requires real provider, separate
   exact-data consent, rights policy, proposal schema, budget and independent
   checking. Never use provider text as a trusted answer or permit provider
   control of board actions. Add optional difficulty calibration and
   cross-set repeat avoidance only with separately reviewed storage/privacy
   design.

Verification: local TypeScript, five unit suites 17/17, actual compiled
S11 practice browser 22/22 with local search, reference-only integral
exclusion, real chain-rule selection, actual original linear generation
with five checked keys, no bibliography wire payload, private review/
regeneration/worksheet/End/locked-saved-board regression. Synthetic local
rooms only; not a full corpus, model evaluation or production release.

## Actual reviewed source-section generation (phase 2)

This augments, rather than replaces, the original deterministic generator and
metadata-only bibliography above. It is a small curated offline text corpus,
not general retrieval-augmented generation, a full book database, or arbitrary
math question generation.

| Reviewed work | Edition and section | Source-guided implementation |
| --- | --- | --- |
| [Calculus Made Easy](https://www.gutenberg.org/files/33283/33283-src/33283-src.htm), Silvanus P. Thompson (1851–1916) | Second enlarged edition, Macmillan, 1914, Chapter IV p. 24 | Positive integer power rule: distinct high-enough exponents and nonunit coefficients, Easy |
| Same exact edition | Chapter VI p. 35 | Sum rule: two independently selected nonconstant polynomial terms, distinct powers, nonzero constant, Standard |
| [First Course in the Theory of Equations](https://www.gutenberg.org/files/29785/29785-pdf.pdf#page=23), Leonard E. Dickson (1874–1954) | John Wiley & Sons, 1922, Chapter II §12 pp. 13–14 | Distinct integer roots (Easy); nonmonic and repeated roots (Standard); scheduled positive, zero and negative discriminant classes (Challenge) |

Rights evidence: Project Gutenberg identifies [#33283](https://www.gutenberg.org/ebooks/33283)
and [#29785](https://www.gutenberg.org/ebooks/29785) as US public-domain books;
their original title pages establish the 1914 and 1922 editions. The historical
underlying works are over 95 years old and both named authors died more than
70 years ago. The [US Copyright Office Circular 15A](https://copyright.gov/circs/circ15a.pdf)
describes the maximum 95-year term for published works of that period; the
[Indian Copyright Act, 1957 §22](https://upload.indiacode.nic.in/showfile?actid=AC_CEN_9_30_00006_195714_1517807321712&filename=a1957-14.pdf&type=actfile#page=15)
provides the ordinary author-death-plus-60-year rule for literary works
published within the author's lifetime. These facts support reuse of the
short historical rules in this scope, not any claim about modern editions,
additional third-party content, all jurisdictions or legal advice.
No full book, book file, figure, exercise set or answer key was acquired or
redistributed. Only two short mathematical rule quotations from Thompson
and one from Dickson are transcribed; the explanatory rule formula and
fresh coefficients/difficulty structure are the implementation's own.

### Contract and independent verification

- The fixed repository manifest is under 3 KB, with three reviewed sections,
  exact author/title/edition/page, rights and source URLs, small quoted rule,
  normalized mathematical concept and SHA-256 per excerpt and formula. The
  loader pins SHA-256 of the entire approved manifest, caps size/count/fields
  and permits only reviewed source-rule/recipe pairs. It reads that single file,
  not an uploaded file, user URL, remote document or arbitrary text. Frontend
  projection parity is tested byte-for-byte against the manifest.
- A teacher chooses a section/difficulty explicitly in the practice browser;
  ordinary topic selection or incompatible family mixes remove the source
  selection. The only additional request field is the reviewed section ID;
  the server validates section/family/tier and existing teacher authorization.
  A source request uses the actual section recipe, not just a changed label
  or the original general template. Its deterministic seed is bound to exact
  section content; the unchanged standard generator remains the fallback
  when no section is selected. No external provider, key or URL is used.
- Each generated candidate must still pass the existing family/tier oracle,
  normalized equivalent-question/example rejection and independent S3 exact
  worker proof. Dickson's worked-example algebraic equivalents are excluded.
  Retry and regenerate use the same section; the teacher may edit a question
  with an independent recheck, and the result is explicitly an edited
  question rather than a historical source exercise.
- Source ID + exact manifest revision stay in the private no-store teacher
  receipt and must match on resume and amendment. The teacher review UI and
  private teacher key PDF cite the section; the student projection remains
  original questions only, with no private receipts, source selection metadata
  or answer keys. Existing room/board data and lifecycle authority are unchanged.
- Source-guided generation currently covers five source/tier mappings across
  two works, not all maths. Other bibliography remains metadata-only including
  the modern editions for which ingestion rights are not established.
  Broadening the corpus requires independently checked additional families,
  per-section rights review, new provenance-bound recipe validation,
  attribution and tests before enabling each topic. A true model-driven
  proposal/retrieval engine, all calculus topics and recognition still need
  separate implementation and authorization.

### Verification record (2026-12-27)

Initial corpus-only run was 15/17: two Easy cases fell into a worked example
coefficient family (quadratic coefficient 1, linear coefficient -2). The
construction was corrected, and explicit normalized checks now exclude the
historical worked examples. Combined S11 + corpus passed 79/79; final 80/80
after power-regeneration regression (all ten occupied slots over three seeds).
Five focused frontend suites passed 22/22 plus TypeScript and scoped lint.
First compiled browser run was red on a PDF extraction assertion after all
preceding checks; extraction expected a contiguous line although the actual
PDF wrapped the source title. Normalized legitimate wrapping and retained
actual PDF evidence. Rerun passed 31/31; final exact build passed 32/32
including 390px source review (376px width / 376px scroll), five independent
source-guided exact keys, real title/author/edition text in the exported teacher
PDF, question-only student preview and unchanged room/board. No browser JS
exceptions. Final default-off compiled toolbar passed without any private
requests. Integrated all-assistance backend 483 passed, 1 skipped, 2 existing
deprecation warnings; all assistance/frontend toolbar 209/209 across 24
suites. No weakened verification limits or test expectation for math.

## Source expansion: all nine original generator mappings

The initial 3-section corpus is extended to 6 sections from three historical
works. The three additional exact sections are:
- Thompson, same 1914 edition, Chapter IX p. 67, composition/chain rule.
  Challenge candidates now rotate sine, cosine and exponential outer
  functions and use genuinely composite inner polynomials with two
  nonconstant terms. Original expressions, not the book's exercises.
- [G. A. Wentworth, The First Steps in Algebra](https://www.gutenberg.org/files/36670/36670-pdf.pdf#page=33),
  exact 1904 Ginn & Company printing (1894 copyright), author 1835–1906,
  Chapter II §§49–54 pp. 25–28. Easy/Standard source-guided original
  transposition exercises with positive integer roots (one step or
  variables on both sides).
- Same Wentworth printing [Chapter X §139 pp. 136–137](https://www.gutenberg.org/files/36670/36670-pdf.pdf#page=144),
  Challenge fractional linear equations. Both variable coefficients are
  noninteger rational numbers with constant denominators; designed
  noninteger rational solutions and independent exact verification.
  No arbitrary variable denominator or unverified domain extension.

[Project Gutenberg #36670](https://www.gutenberg.org/ebooks/36670) identifies
the underlying work as public domain in the USA, author death 1906; the exact
title/copyright pages confirm 1904 printing/1894 original copyright.
No additional protected book content, full archive, model or network
service was accessed. The tiny curated manifest revision is 5414 bytes:
SHA-256 1ca1a223dc7f89c6057293855d50e8dadd6be72377e9891d3100ecc7412ba05b.
Source search supports multiword and singular/plural terms without remote data.

Verification: backend S11+source 92/92, frontend 3 focused suites 16/16,
TypeScript and lint. First compiled browser run passed old paths and new chain
case then failed to find plural query "linear fractions"; fixed local source
search alias from plural to recognized singular, exact fresh compiled
S11 35/35 including real source-specific checked chain-rule and fractional
linear sets plus unchanged saved/room state. This is coverage for all nine
original deterministic generator family/tier combinations, not all topics or
math branches. No integral or matrix/system support is inferred from the
existing exact one-variable solver.

## New bounded calculus family: stationary points and local extrema

The previous exact checker already has an independent real-polynomial
critical-point operation (degree at most 3); practice now exposes it rather
than asking a model or inventing new unverified mathematics. A seventh
reviewed source section is Thompson's historical 1914 Chapter XI pp. 93–99,
stationary condition and classification. The mathematical formula is
transcribed compactly; the modern exact adjacent-derivative-sign logic
is the implementation's own independent proof, not a claim that setting
the derivative to zero alone certifies a local extremum.

| Level | Original task | Verification boundary |
| --- | --- | --- |
| Easy | One real quadratic stationary point | Exact rational root, original polynomial substitution, independent maximum/minimum classification |
| Standard | Cubic with two distinct integer stationary points | Complete two-root set, exact original coordinates, local maximum/minimum signs |
| Challenge | Repeated stationary inflection, no real stationary point, or two irrational stationary points | Complete exact real derivative roots, correct multiplicity and no false extrema, exact root/coordinate/classification agreement |

All polynomial inputs remain bounded to real differentiable quadratics and
cubics in x: no arbitrary function, implicit differentiation, interval
endpoint claim, multidimensional optimization or unsupported matrix/integral
path. Existing S3 rational coefficients/signs and symbolic engine must agree.
The practice job also independently checks derivative-root-set completeness,
multiplicity, class and one-to-one roots/critical-point coordinates before
providing a key. A forged worker class or swapped x-coordinate is refused;
unsupported edits invalidate old keys and explicit regeneration is required.
Student projection asks for actual classification with no keys/source
selection/private data. Teacher no-real-root case specifically says
“No real stationary points”, not an unrelated equation failure.

Current library coverage: seven reviewed sections, three historical editions,
twelve actual source/family/difficulty mappings for linear equations,
quadratics, derivatives and bounded stationary points; 23 browseable topics
across five maths branches with unsupported topics explicitly unavailable.
Original fallback and earlier verified history preserved. Source manifest
checksum remains pinned, with its small reviewed excerpts (formula and
source prose within each source quote budget).

### Concrete next mathematics expansion (not enabled)

Exact current S2/S3 grammar and worker are single-variable for solving and
have no integral/matrix operation. Do not route a matrix or simultaneous
system through the ordinary one-variable solver or rely on AI output.

A later source-guided 2x2 system stage can use Wentworth's exact 1904 printing,
[Chapter XI §§151–156 pp. 162–164](https://www.gutenberg.org/files/36670/36670-pdf.pdf#page=170)
on simultaneous equations and elimination (same existing historical rights
basis), initially *reference only*. Implement a new typed bounded rational
2x2 coefficient/constant structure and exact solution-kind contract
(unique/no/infinite). Independent paths: rational Gaussian elimination
with rank and pivot certificates, determinant/Cramer identities for full
rank, and exact substitution, rank/nullspace or contradiction certificates.
For inverse/determinant later, separate exact bounded operation with
Gaussian-elimination determinant and independent direct expansion, inverse
identity checks, singularity and row/column order tests. Support 3x3 only
after shape/bit-size/resource limits and independent proofs, adversarial
malformed/duplicate rows and zero pivots pass. Add source attribution,
teacher private review and question-only student projection separately;
do not present unsupported values as solutions.

Initial integral stage should be scoped to exact real polynomial terms with
explicit bounds or constants of integration. Verify antiderivative
coefficients independently and differentiate the result using S3; require
exact endpoint substitution for definite integrals, preserve domain and
arbitrary constant for indefinite ones, reject divergence/singularities
rather than inventing values. Limits, series, multivariable, statistics and
proofs need different structured mathematical verification before accepting
an expanded corpus. No paid textbooks or protected material is needed to
begin those stages. These are planned gates, not implemented/accepted features.

Verification of this bounded calculus family: source/S11/S3 combined 205/205;
new direct/API/forgery suite 6/6, expanded with explicit four-family fallback
control 7/7. Final integrated backend assistance suite 528 passed, 1 skipped,
2 existing deprecation warnings (111.20 s) before adding that test-only
four-family control; exact 7/7 rerun includes it. Integrated frontend
24 suites 210/210 after the additional critical receipt test, TypeScript
and scoped lint green. Final exact compiled browser 40/40, including all
old flows, real source-guided actual critical classes, teacher no-stationary
key, student question-only preview and unchanged board/closed classroom.
Actual screenshot in the synthetic evidence directory. No automatic
recognition, matrix/integral solver, provider activation or deployment.

### Structured linear-system expansion (now implemented)

The earlier proposal above is superseded for the specific bounded 2×2/3×3
rational-system scope. The initial separate exact typed verifier and independent
rank/solution-family/contradiction certificates are implemented, isolated and
tested (see `assistance-linear-systems.md`). Source-guided original practice
from the historical Wentworth elimination section now has three independently
checked tiers. Eight reviewed sections, 15 source-tier mappings, five verified
families and 26 catalog topics across five branches are the current bounded
scope. The UI distinguishes verified linear systems from still-reference-only
standalone matrix operations and broader linear algebra. Targeted backend
152/152, integrated frontend 214/214, actual compiled browser 50/50, including
private teacher proof, source provenance, student questions-only and narrow
layout. Full mathematics coverage and automatic OCR remain incomplete.

### Bounded polynomial-integral expansion (implemented)

The prior proposed initial integral scope has now been implemented separately:
real rational polynomials of degree at most six, finite rational endpoints
between -16 and 16 or indefinite primitive with arbitrary constant. Exact
coefficient derivative identity, independently computed endpoint sums and
structured symbolic check agree before keys are available. Original practice
from De Morgan's exact 1899 historical reprint teaches the fundamental theorem
and integration constant, not reproduced source exercise questions. Three
additional designed tiers cover single indefinite terms, definite integer
polynomial sums and rational signed/reversed/equal/indefinite cases. Nine
reviewed sections, 18 source-tier mappings, six verified families and 29
browseable topics across five branches form the current bounded library.
General calculus and standalone matrix operations remain reference-only;
this is not full mathematics coverage. See `assistance-polynomial-integrals.md`.

### Teacher-first pre-indexed library workflow

The normal teacher-facing practice dialog now opens on **By topic** without
requiring any book/source choice: maths branch → topic → designed difficulty
→ number (5 or 10) → explicit Generate. The existing selected-equation or ink
assistant continues to open its explicit reviewed-example workflow by default;
Advanced options preserves the old mixed-family, typed/selected/saved example,
optional seed and explicit reviewed-source selection, including confirmation
and private lifecycle. Switching modes retains reviewed examples but never
sends them in a topic-only request. Unsupported reference topics visibly
remain disabled for generation; their bookkeeping is not misrepresented as
verified maths, and the broader corpus is not complete.

The immutable local curriculum index (`practice_curriculum.json`, 3,549 bytes,
SHA-256 `a28d09e054e9c431817de01a94e98c0a1eedda26cf1a58bf408c9e460ae82ff2`)
pre-binds six topic groups in their actual maths branches to 18 compatible
source section/difficulty generator recipes. Each mapping is checked against
the exact pinned rights-reviewed section manifest; missing, inconsistent,
unsupported or altered recipes fail closed. Its frontend mirror is checked
byte-for-byte. The backend loads and indexes the manifest once per process;
topic-only lookup is bounded and constant-size, not runtime book reading or
model retrieval. The server selects the exact approved section itself; topic
and curriculum revision plus source and source revision are bound to all
private receipts. The existing worker still validates each original candidate,
including mathematical equivalence/deduplication, and each regeneration or
edit gets a fresh verified key. Topic-only mode rejects additional arbitrary
examples or explicit source override, which are available separately in the
advanced, reviewed workflow. Teacher provenance is compact and collapsed in
normal mode and remains in the private teacher PDF; student projection cannot
receive private source metadata or keys.

Timing: actual local API representative runs (start receipt / complete set):
5 Easy linear 5.2ms / 2.013s; 10 Challenge derivatives 5.6ms / 3.999s;
5 Challenge systems 4.7ms / 1.127s; 10 Standard integrals 8.2ms / 3.353s.
Actual compiled browser 10 Standard integrals, pending receipt 49ms / all keys
verified 4.856s on first run and 3.844s on final compact visual run. These
measurements are local synthetic workloads, not an instant generation SLA.
The UI shows bounded honest progress while independent verification runs.

A preverified answer pool was evaluated but deliberately not added at this
stage. It would require a finite immutable synthetic-only corpus of original
variants, per-entry exact source/recipe/engine/proof revision binding, strict
proof schema and fresh verification, safe per-job deduplication, no user or
tenant content ever in shared caches, clear invalidation on source or solver
change and enough actual variation. Current cached index avoids book lookup
and measured verification is 1–4 seconds. Publishing stored answers or
trading independent verification for instant appearance is not justified;
the fresh source-backed generation and per-question proof remain authoritative.

Verification of this exact teacher-first scope: 23/23 index and real topic-only
role, source-receipt, replay, regeneration and explicit advanced-source tests.
Whole backend assistance 683 passed, 1 skipped, 2 prior dependency warnings
(165.24s). Frontend all assistance/toolbar 223/223 in 27 suites, TypeScript
and scoped oxlint clean; after only shortening mobile copy and omitting a
redundant mobile badge, focused receipt/selection tests 12/12, TS/lint clean.
Actual newly compiled curriculum browser 19/19 twice including final 390px
form screenshot (376px width/scroll width, all dropdowns 314×44px, Generate
fully visible), keyboard topic and Enter generation, source selection,
unsupported statistics, source/teacher PDF, student projection, private
classroom authority and preserved advanced examples; no JS error or outside
book/model request. Existing advanced workflow browser 62/62; actual toolbar
17/17, selected ink 6/6, private publication 28/28 and full end-to-end flow
18/18. Those cover old explicit source review, individual edit/regeneration,
manual ink and image, same-tab saved review, actual held mutation and lost
receipt, student PDF key segregation, account sign-out, desktop/mobile controls,
ordinary graph/answer placement, peer convergence/reload, and normal board
traffic while generation is pending. No default provider/network/credentials,
public deployment or source push in this scope.

### Independently checked elementary counting and finite probability

The first 18 indexed mappings remain intact. Two finite-mathematics families
are now added: counting/combinatorics under discrete mathematics and elementary
finite probability under probability/statistics. All three designed difficulty
tiers per family are generated from an approved exact historical rule section
and independently checked: ordered/unordered distinct selections, distinct
multiset arrangements, uniform single draw, independent repeated draws with
replacement, and uniform distinct subsets without replacement. Every probability
question specifies the equally likely sampling model. The teacher's structured
integer edit requires a fresh proof; exact rational probabilities and integer
outcome counts are checked independently throughout. See
`assistance-finite-math.md` for limits, proofs, rights, and acceptance.

The immutable local corpus now covers **11 sections** (10,585 bytes,
SHA-256 `1c913ddd622ddef8e02e6cd44363ca80feae16ab5484432eb1437e907b95cb5f`),
**eight topic families, 24 mapped difficulty tiers** (4,789-byte curriculum index,
SHA-256 `2791c782ae96915093a45af4f5bc606b58fe391ef0a788230b99e7b329c84de1`),
and **35 browseable topic/subskill entries** (24 verified, 11 reference-only).
The newly reviewed US-public-domain works are De Morgan's exact 1858
*Elements of Arithmetic*, counting section, and Jevons's exact 1883
*The Principles of Science*, finite probability section. No full book or
historical exercise is ingested; selected short concept rules guide original
fresh question recipes. Broader probability distributions, statistical inference,
proof writing, relations and number theory remain reference-only. No claim of
all-maths coverage, general retrieval or arbitrary model-generated questions.
Teacher flow remains branch → topic → difficulty → quantity → Generate,
without mandatory source selection; optional collapsed provenance and
explicit advanced source selection remain. Topic-only requests carry no
historical book text, board data, private image, or external model request.

### Elementary number-theory tranche (bounded)

The nine-family library now adds three independently checked elementary
number-theory tiers: GCD and LCM of two positive integers, signed Euclidean
quotient/nonnegative remainder, and exact finite modular power residue
(including a non-coprime transient, exponent up to 10^9 and modulus 2–97).
A fresh source-specific recipe is tied to De Morgan's exact public-domain
1858 *Elements of Arithmetic*, Book I Section IV §§92–103 pp.46–50 and
Appendix IX Propositions4–6 pp.195–197. Signed Euclidean and non-coprime
finite-cycle cases are original mathematical extensions, not historical exercise
copies. See `assistance-number-theory.md` for exact limits, independent proofs,
rights review and actual browser/API results.

The current bounded pinned corpus is **12 reviewed sections**, still under
12KiB (11,668 bytes; SHA-256
`5bd880928fb0c3df966311a7d433bbe46ff5ab16d8cbe7825e62a59bbf14e844`), and
the immutable topic index is **9 exact families / 27 tier mappings** (5,441
bytes; SHA-256 `bd4d63b618b85bbc1da645634fb4e462c4647420dd435de6d0c4aa79e408188a`).
There are **38 browseable topic/subskill entries**, 27 verified and 11
reference-only; the previous eight families remain. The teacher-first indexed
workflow retains the simple four fields and optional collapsed source details.
Unsupported broader gaps include arbitrary inequalities/functions, limits and
continuity, general nonpolynomial integrals, series, differential equations,
multivariable calculus, standalone matrix/vector/eigenvalue operations,
proof/logic/relations, Chinese remainder theorem and power towers, general
probability distributions, descriptive statistics and statistical inference.
Actual automatic OCR/provider-dependent math and broad licensed content are
still separate unfinished work. This finite local library is neither an
all-maths curriculum nor a live model-powered question service.

### Descriptive-statistics tranche (bounded)

The next family adds three verified topic tiers: exact mean/median/range,
population variance with explicit divisor n, and sample variance with n-1.
Each fresh synthetic dataset is generated locally, preserving multiplicity;
teacher edits require a new checked rational receipt. Calculation uses
centered deviations; backend subsequent proof uses independent pairwise
squared differences, rank witnesses and extrema; browser checks raw moments
with exact BigInt arithmetic. See `assistance-descriptive-statistics.md` for
domain limits, source rights and actual API/browser/teacher/student PDF checks.

The additional approved section is Yule's exact 1911 first edition of
*An Introduction to the Theory of Statistics*. Only a nine-word excerpt and
reviewed mathematical rule are included, with the modern sample divisor
extension explicitly labeled. No historical exercise or dataset is copied.
The new corpus has **13 reviewed sections** (12926 bytes; SHA-256
`5f6aa34b5af6b80a0d20290deacedc232116c2040994b1c288f2db84124d819e`);
the indexed library has **10 exact families / 30 tier mappings** (6155 bytes;
SHA-256 `a717516f549cd4cfdf4c0667790001a804415f3c4864d442cce3cc57d3967b2a`)
and **41 browseable entries** (30 supported, 11 reference-only).
The earlier nine families remain. General inference, general distributions,
regression, series, limits, general integration, differential equations and
other earlier broad gaps are still not supported. This does not imply live
provider acceptance, automatic mathematical OCR or a comprehensive library.

### Finite-sequence tranche (bounded)

Add signed integer arithmetic sequences, explicit integer-multiplier
geometric sequences and signed rational arithmetic/geometric sequences.
Each question specifies first term, common difference/multiplier and the
finite index; teacher receives independently verified nth term and partial
sum; student receives the question only. Zero, one and negative geometric
multipliers and singleton cases are explicit, not unguarded division or
ambiguous powers. No infinite series, general recurrence solving or inferred
sequence rule. Source is the reviewed exact Wentworth *The First Steps in
Algebra*, 1904 printing, chapters XIII–XIV (3-word excerpt + original checked
mathematical rules with explicit modern bounded multiplier cases).
See `assistance-finite-sequences.md` for actual domain/proof/source/teacher
and student PDF behavior and 45/45 real compiled browser checks.

There are now **14 reviewed sections** (14024 bytes, SHA-256
`6fb5d1a6ada6c8d0ac06fba09c563f53fa04d0fbb70448c20ceaf47d087714f1`),
**11 exact families / 33 difficulty mappings** (6900 bytes, SHA-256
`0468f2353242676b438988c84e7e88101dfad6c8cea5325287db9978c3d7c2b3`),
and **44 browseable entries (33 supported/11 reference-only)**. Existing
five-/ten-question limits remain. A mixed practice set cannot select more
families than questions; no selected topic silently disappears. All
previous ten families remain, including the earlier descriptive statistics
family. Remaining unsupported calculus (limits, infinite series, general
integrals/differential equations, multivariable), general functions and
inequalities, standalone matrices/vectors/eigenvalues, proof and logic,
broad probability distributions/statistical inference and provider-dependent
automatic recognition remain explicitly separate. This is a useful bounded
local library, not comprehensive all-branches mathematics or a claim of
live AI-powered question generation.

### Offline curator intake and deterministic candidate generation

See `assistance-library-curator.md` and
`scripts/review_math_library.py` for the new operator-side metadata intake
workflow. It separates independently reviewed source and reuse declarations,
the exact section/recipe contract, pre-indexed eligible topic/tier sections,
and deterministic review-only candidate manifests and frontend projections.
The teacher still does not select a required book. New sections can be
reviewed and later integrated without manually adding source-specific UI
components. Default preferred section changes require explicit mapping and
a separate reviewed source commit with new pins; there is no automatic
book ingestion, source activation, runtime model call or arbitrary URL
retrieval. Existing catalog content, hashes and preferred mappings are
unchanged (14 sections, 11 exact families/33 tiers). Actual reviewed existing
source proof sampling and 24 targeted +70 selected regression tests
passed; broader curriculum and real provider/recognizer acceptance remain
separate.

## Calculus A1: finite-point limits and continuity

The branch/topic/difficulty workflow now includes **Limits and continuity**.
This is 12 verified families, 36 tier mappings and 15 exact reviewed source
sections; it is not a claim of arbitrary limits or a complete calculus
curriculum.

- Easy: polynomial substitution at a finite integer point; evaluate both
  one-sided limits and test the function value.
- Standard: expanded quadratic/cubic numerator divisible by a nonzero
  multiple of x−a. The original rational function stays undefined at the
  puncture even if the exact limit is finite or zero.
- Challenge: two polynomial branches at a finite rational junction and a
  separate assigned or absent junction value. Construct and distinguish
  jump, removable hole, mismatched assigned value and continuous cases.

[Whitehead, An Introduction to Mathematics](https://www.gutenberg.org/files/41568/41568-pdf.pdf#page=194),
Alfred North Whitehead (1861–1947), Williams & Norgate / Henry Holt (1911),
Chapter XV, pp. 189–191. The [Gutenberg catalogue](https://www.gutenberg.org/ebooks/41568)
identifies this original work as public domain in the USA. The catalogue and
chapter are the source evidence, with a nine-word concept excerpt only; no
book files, problems, answers or layouts are imported. The linear factor
and piecewise examples are first-party, parameterized and independently
checked. Modern OpenStax texts remain reference-only (see their current
publisher permissions above).

The isolated worker checks the finite structured inputs and evaluates with
Horner arithmetic and synthetic division. The API recomputes independently
via exact shifted polynomial coefficients and refuses mismatched receipts;
the browser further checks every field and exact rational value before
display. The student worksheet receives only structured questions, while
the local private teacher export contains source and checked answers. Editing
replaces the current key only after another independent check. Existing
teacher recognition and classroom privacy boundaries are unchanged.

Unsupported: arbitrary expressions, limits at infinity, transcendental
and pole behaviour, general limit proofs, infinite series, and
multivariable limits. Current finite-series and polynomial-integral
contracts stay unchanged. No provider or API credential is needed.

Verification: affected backend suite 453/453, including 300 exact
generated answers compared against SymPy, real owner-only worker edits,
forged-receipt refusal and corpus/curator regressions. One initial curator
test hardcoded the previous catalogue size (14 existing plus two synthetic
rows); the final test checks 15 plus two without loosening policy.
TypeScript and focused lint clean; six web suites 28/28. Compiled Chrome
20/20 with separate teacher and student rooms, no external requests or JS
errors, actual three-tier generation, safe mobile editing (376 px
client/scroll widths, controls ≥44 px), and separate real PDFs. No push or
deployment from this tranche.

## Calculus A2: tangent and normal lines

In the teacher's private question generator, choose **Calculus → Tangents
and normals**, then a difficulty and 5 or 10 questions. This local addition
brings the catalogue to 13 exact families, 39 difficulty mappings and 16
rights-reviewed sections. The topic does not require a connected model.

| Tier | Original generated practice |
| --- | --- |
| Easy | Find the point and tangent slope for a quadratic at an integer |
| Standard | Find the equation of a cubic tangent at an exact fractional point |
| Challenge | Find tangent and perpendicular normal lines; explicitly handle a horizontal tangent and vertical normal |

Source: [Whitehead, *An Introduction to Mathematics*, original 1911 edition,
Chapter XV, pp. 183–184](https://www.gutenberg.org/files/41568/41568-pdf.pdf#page=187),
with edition and public-domain-USA evidence in the [Gutenberg catalogue](https://www.gutenberg.org/ebooks/41568).
Only an eight-word passage on tangent slope is retained. Normal-line
exercises are InkPlot's original application of that concept plus
perpendicular slopes. No book files or exercises are copied.

The bounded worker applies the power rule and exact rational Horner
evaluation. The API independently recovers the slope from exact centered
secants and checks incidence and perpendicularity. The browser recomputes
every key before display. Teachers can verify structured edits; old answers
are hidden during edits, and the replacement is not shown without a fresh
check. The student worksheet contains only the joint question prompt; the
teacher key includes checked answers, optional steps and provenance.

Accepted input: three or four rational coefficients and a bounded real
abscissa; grade rules stay in force for edits. No arbitrary formula
execution, general implicit curves, additional AI model, public deployment
or changes to existing critical-point, integral, or limits practice.
The offline curator can prepare review exports but does not activate sources.

Verification on Mac/T7: 508/508 affected backend regressions; 240
independent SymPy comparisons plus 360 bounded Challenge inputs; forged
worker refusal; TypeScript and scoped lint clean; 31/31 focused web tests;
21/21 actual compiled Chrome checks and teacher/student PDF text extraction.
The offline curator independently checked 30 questions and all four
review-only manifests/mirrors matched the active bytes. No deployment.

## Calculus A3: geometric area between curves

Use **Calculus → Area between curves**. Easy asks about two straight
lines with no interior crossing (including a shared endpoint). Standard
has one exact interior crossing; Challenge has two distinct rational
crossings and three strips. Bounds are ordered, and each strip contributes
its positive area. Summing a signed integral is not equivalent when curves
cross. Existing signed polynomial integral questions are unchanged.

The topic uses [Hardy, *A Course of Pure Mathematics*, historical third
edition (1921), Chapter VI, § 145 and Examples LIV](https://www.gutenberg.org/files/38769/38769-pdf.pdf#page=322)
and [Gutenberg public-domain-USA evidence](https://www.gutenberg.org/ebooks/38769).
Six words are retained as provenance for counting each part positively.
All curve pairs and questions are constructed by InkPlot, not copied from
the book. The catalogue now has 14 exact families, 42 tier mappings, and
17 reviewed sections. Bounds remain fixed and small; no provider involved.

The worker obtains bounded exact split points and integrates the
polynomial difference by the power rule. The API independently certifies
all roots with factor identities and verifies each positive strip by
Simpson's exact identity for quadratics. The browser verifies the receipt
again using exact fractions. Invalid or mismatched roots, zero-width
intervals, coincident lines and unsupported irrational/multiple quadratic
roots are rejected rather than rounded or guessed. Only the teacher's
private review receives the roots, upper curve, and exact strip sums;
student worksheets get only questions.

Verification: 566/566 affected backend tests, including 240 separate
SymPy area calculations and 350 bounded Challenge cases;
35/35 focused web tests, clean TypeScript and scoped lint;
21/21 actual compiled Chrome checks with private teacher/student PDFs;
30 independent curator questions and exact four-output mirror agreement.
No provider, public deployment or GitHub push from this tranche.

## Calculus A4: geometric and p-series convergence

Choose **Calculus → Geometric and p-series convergence**. Easy uses a
nonnegative ratio below one and an exact geometric sum. Standard includes
signed ratios, unit-magnitude cases, and growing/alternating terms. It
asks for the sum only when the series converges. Challenge classifies
rational-exponent p-series, including the harmonic and nondecaying cases,
without promising a generic exact p-series sum.

Sources: [Hardy, *A Course of Pure Mathematics*, 1921 third edition,
§ 88](https://www.gutenberg.org/files/38769/38769-pdf.pdf#page=204) and
[§§ 174–175](https://www.gutenberg.org/files/38769/38769-pdf.pdf#page=411),
[Gutenberg rights catalogue](https://www.gutenberg.org/ebooks/38769).
Two six-word concept excerpts, separate exact section mappings, no book
exercise or notation rendering copied. There are 15 exact families, 45
difficulty mappings and 19 reviewed sections after this tranche.

The worker applies the exact convergence predicates and real geometric
sum. The API verifies inequalities via rational numerators and
denominators and proves a purported sum via its linear fixed-point
identity. The browser checks the receipt again with exact BigInt
arithmetic. An identical harmonic question cannot fill another slot.
Private teacher and student outputs remain one-way projections. No
arbitrary series/analytic continuation, Taylor/remainder bounds,
differential equations, higher-degree operator, or model dependency was
added. Existing finite sequence and signed integral tools are unchanged.

Verification: 630/630 affected backend tests; 240 source/original exact
cases compared with independent arithmetic or SymPy improper-integral
limits; 39/39 focused web tests; TypeScript and scoped lint clean; 21/21
compiled Chrome checks with real separate teacher/student PDFs; curator
30 checked originals and four byte-identical review-only outputs.

## Calculus A5: quadratic surfaces

Choose **Calculus → Partial derivatives, gradients and tangent planes**.
Easy evaluates the x partial for an integer mixed quadratic at an integer
point while holding y fixed. Standard evaluates both components of its
gradient at a fractional point. Challenge finds a tangent plane at a
fractional point, including horizontal planes where the gradient vanishes.
No automatic graph insertion or external model is needed.

Historical source: [A. E. H. Love, Infinitesimal Calculus,
Encyclopædia Britannica, historical eleventh edition (1911), §§ 39–44](https://www.gutenberg.org/files/40009/40009-h/40009-h.htm)
and [Gutenberg public-domain-USA catalogue](https://www.gutenberg.org/ebooks/40009).
Five words of concept provenance only; first-party fixed polynomial
coefficient and point recipes supply each exercise. The catalogue count
now totals 16 exact families, 48 difficulty mappings and 20 reviewed
sections. General vector fields, multiple integrals and higher
derivatives remain reference only.

The worker uses the partial power rule. With the other coordinate held
fixed, exact centered differences independently identify each partial for
a quadratic. The API uses those and incidence to certify the plane; the
browser recomputes with exact rational BigInt operations. Private teacher
PDFs keep historical citations searchable through familiar Latin
ligature/section spellings, without changing displayed maths glyphs.
Student PDFs receive only reconstituted question lines.

Verification: 685/685 affected backend regressions, including 240
independent SymPy derivative/plane comparisons and 72 horizontal-plane
samples. Full web suite: 2,283/2,283 (125 files), TypeScript and scoped
lint clean. Compiled Mac Chrome 21/21 including access boundaries,
responsive exact edits and real teacher/student PDF checks. Offline
curator verified 30 originals and reproduced all four pinned bytes.

### Initial calculus increment boundary

Locally verified A1–A5 now cover finite limits and continuity; tangents
and normals alongside established differentiation and critical points;
geometric area including crossings plus existing signed integration;
bounded geometric/p-series convergence; and exact quadratic-surface
partials, gradients and tangent planes. This is a useful initial
syllabus, not all calculus. The next approval sequence is the broader
B algebra/trigonometry tranche. Existing weighted or general AI/OCR
acceptance, deployment and physical Windows testing are distinct gates.

## Algebra/trigonometry B1: exact unit circle

Choose **Algebra & functions → Exact unit-circle trigonometry**. Easy
uses first-quadrant special values in degrees (including the boundary
axes). Standard uses signed/coterminal radians and the exact value or
undefined tangent. Challenge finds every exact solution in one turn
from 0 inclusive to 2*pi exclusive. Only supported ratios and 30/45-degree
unit-circle angles are accepted, not arbitrary trigonometric expressions,
identity proofs or numerical inverse approximations. Periodicity cannot
count equivalent questions as different slots.

The primary historical reference is [Hugh Blackburn, *Elements of Plane
Trigonometry*, original Macmillan 1871 edition, Chapter V pp. 28–33](https://www.gutenberg.org/files/32973/32973-pdf.pdf#page=34)
and [Gutenberg public-domain-USA catalogue](https://www.gutenberg.org/ebooks/32973).
Five words for source attribution only; no historical exercises or
figures copied. Exact trigonometric quadrants are independent of any
textbook problems. Total verified coverage: 17 families, 51 difficulty
mappings, and 21 reviewed source sections.

The worker reflects across the unit-circle quadrants. The API
independently uses exact complex rotations in the quadratic fields for
30° and 45°, and certifies all one-turn solutions. The browser checks
again using exact integer surds. Radian display remains searchable in
teacher/student PDFs; only the teacher key includes answers and the
historical attribution. Advanced source browsing now derives each source's
branch from the pinned curriculum instead of a stale fixed family list.
Mobile editor controls meet the 44px minimum and support signed entry.

Verification: 745/745 affected backend tests, including 240 exact
angle-vs-SymPy checks, all 25 inverse cases and all three private tiers;
2,287/2,287 full web tests (126 files), clean TypeScript and scoped lint,
compiled Mac Chrome 23/23 with real separate PDFs and advanced taxonomy,
and 30 checked curator exercises with all four exact pinned output files.

## Algebra/trigonometry B2: linear inequalities

Choose **Algebra & functions → Linear inequalities and intervals**.
Easy uses one comparison with a positive integer coefficient. Standard
uses rational coefficients on both sides and reverses the comparison
when isolating `x` requires division by a negative number. Challenge
intersects two comparisons; an open/closed interval, empty set, single
point and all real numbers are distinct outcomes. This does not claim
nonlinear inequalities, absolute-value cases or systems of inequalities
in several variables. The editor exposes four exact coefficients and
the sign per comparison rather than accepting unrestricted expressions.

The historical reference is [G. H. Hardy, *A Course of Pure Mathematics*,
3rd edition (1921), Chapter I §§9–11, pp. 17–21](https://www.gutenberg.org/files/38769/38769-pdf.pdf#page=36)
and the [Gutenberg public-domain-USA catalogue](https://www.gutenberg.org/ebooks/38769).
Only six words for source attribution; all question variants are original.

The exact worker isolates each comparison and intersects its results.
The independent API checks affine sign cells and the membership of each
endpoint without trusting the worker's flips. The browser also recomputes
the result from exact rational BigInt arithmetic. A retired key is hidden
during an invalid or pending edit. The teacher's PDF contains checked
answers and source, while the student PDF contains only the questions.

Verification: 803/803 affected Python tests, including 240 independent
SymPy comparisons and 360 compound stress cases; 2,291/2,291 full web
test cases (127 files), TypeScript and scoped lint clean; 21/21 actual
compiled Chrome checks including the 390px editor and separate PDFs.
The offline curator generated 30 approved original cases and reproduced
all four source and curriculum files byte-for-byte. Current catalogue:
18 supported families, 54 difficulty mappings and 22 reviewed sections.

## Linear algebra and geometry C1: vectors and lines versus planes

Choose **Linear algebra & geometry → Vector products and line–plane
geometry**. Easy is a signed 2D dot product; Standard is the signed
3D cross-product vector with rational components and deliberately
parallel examples; Challenge classifies an exact parametric line as
crossing, parallel and disjoint, or lying in the plane. If it crosses,
report the parameter and all three coordinates. A zero direction or zero
plane normal is not accepted. There is no arbitrary geometry parser or
claim of general computational-geometry coverage.

The original historical reference is [Edwin Bidwell Wilson's *Vector
Analysis*, based on J. Willard Gibbs's lectures, original 1901
edition](https://archive.org/download/cu31924001246341/cu31924001246341.pdf),
chapter II pp. 55–110, [Cornell scan and public-domain-USA notice](https://commons.wikimedia.org/wiki/File:Vector_analysis;_a_text-book_for_the_use_of_students_of_mathematics_and_physics,_founded_upon_the_lectures_of_J._Willard_Gibbs_.._(IA_cu31924001246341).pdf).
The six-word table heading is attributed; no historical exercises or
artwork copied. The source exception pins the precise reviewed tuple and
does not widen which websites the ordinary curator accepts for proposals.

The worker uses component products, signed cyclic minors and parametric
substitution. The independent API uses polarization, oriented determinant
checks and linearity/incidence. The frontend rechecks using rational
BigInt; false orientation or wrong plane points cannot produce a private
printable key. Questions that are merely reparameterizations of the
same line and plane do not count as distinct slots.

Tests: 663/663 affected backend cases, including 240 independent
SymPy results, malformed and wrong worker controls, and all three private
lifecycle paths. Full web 2,295/2,295 (128 files), clean TypeScript and
scoped lint. Compiled Mac Chrome 21/21 with mobile edit and real separate
PDFs; 30 curator originals and four exact manifest/projection checks.
Current reviewed catalogue: 19 families, 57 tier mappings, 23 sections.

## Linear algebra and geometry C2: checked two-by-two matrices

Choose **Linear algebra & geometry → 2×2 matrices: determinants,
inverses and eigenvalues**. Easy uses integers, including zero
determinants. Standard uses rational matrices and includes singular cases.
Challenge covers distinct rational real roots, repeated roots with a one-
or two-dimensional eigenspace, and matrices with no real eigenvalues.
Matrices requiring irrational real eigenvalues and larger matrices
remain explicitly outside this exact topic; no rounded substitute is
labelled verified.

The reviewed source is [Arthur Cayley's original 1858 memoir, sections
17–22](https://upload.wikimedia.org/wikipedia/commons/1/1a/A_Memoir_on_the_Theory_of_Matrices_%28IA_jstor-108649%29.pdf)
and the [Royal Society source record and JSTOR issue's public-domain
notice](https://www.jstor.org/stable/108649). The solver uses original
bounded exercises and just eight attributed words, not historical
questions or images. The two pinned source URLs do not broaden general
curator intake.

The isolated worker computes diagonal products, adjugates and exact
quadratic roots. The independent verifier checks the determinant by
elimination, an inverse by both multiplication orders, and spectrum
completeness via exact trace/product, determinant and rank. The
front end independently validates the complete key again before rendering.
Affected backend: 715/715, with 240 independent SymPy checks and real
private routes. TypeScript and scoped lint passed; 2,299/2,299 full web tests, and
compiled Mac Chrome 22/22 including exact edited matrices, refusal of
irrational real values, responsive inputs and both real PDFs. Curator
30/30 with four matching pinned files. Current catalogue: 20 families,
60 tier mappings, 24 historical sections.

## Probability and statistics D: joint, total and inverse probabilities

Choose **Probability & statistics → Conditional probability and Bayes’
rule**. Easy multiplies within one ordered path of a two-box experiment.
Standard adds the disjoint marked outcomes across two boxes. Challenge
reverses the condition to ask which of three boxes a marked token came
from. Choice probabilities are positive and sum to one. Zero/one
likelihoods are valid: the joint or total can be zero, and a selected
box can have zero posterior with positive overall evidence. Conditioning
on impossible evidence is explicitly blocked. No distributions, statistical
inference, personalized prediction or arbitrary user data are involved.

The reviewed source is [Laplace, *A Philosophical Essay on Probabilities*,
Truscott and Emory translation, first English edition (1902), chapter III,
pp. 11–19](https://www.gutenberg.org/files/58881/58881-h/58881-h.htm)
and the [Gutenberg record](https://www.gutenberg.org/ebooks/58881).
Thirteen words are attributed; all exercises are original.

The worker uses weighted rational branch probabilities. The API certifies
the result by separately constructing integer counts in a uniform sample
space and independently checking the stated denominator. The browser
checks the receipt again using rational BigInt. Backend: 770/770 affected,
with 240 generated exercises independently verified by explicit ticket
enumeration and actual owner/replay/permission checks. Full frontend
2,302/2,302 (130 files), TypeScript and scoped lint passed. Actual compiled
Chrome 24/24, 390px controls at 44px, separate intended PDFs and no
participant key leak; 30 checked offline originals and four exact mirrors.
Current catalogue: 21 families, 63 tier mappings, 25 reviewed sections.

## Discrete mathematics and number theory E: finite propositional logic

Choose **Proofs & discrete maths → Propositional logic and truth
tables**. Easy evaluates a formula over two given truth values. Standard
classifies one three-variable formula over all eight assignments.
Challenge checks equivalence of two formulas and gives an actual
counterexample when they differ. The editor supports `not`, `and`,
`or`, `implies`, `iff` and parentheses. It requires parentheses to
disambiguate chained implications and equivalences. Quantifiers,
predicate logic, open-ended proofs and arbitrary syntax are not
supported by this generator.

Source: [Whitehead and Russell, *Principia Mathematica*, Volume I,
Cambridge original edition (1910), introduction and Part I §§1–4](https://www.gutenberg.org/files/78050/78050-h/78050-h.htm);
[exact Gutenberg record](https://www.gutenberg.org/ebooks/78050).
The four-word section heading is attributed; not a copy of book
exercises, proof text or figures. Original bounded exercises use
introductory classical truth-functional semantics, not the book's type system.

The worker evaluates each assignment independently. The API implements
Boolean bitset semantics and reconstructs the first disagreeing
valuation. The browser rechecks the complete proof before keys or PDFs.
Affected backend 825/825 including 240 independent SymPy exercises.
Full web 2,306/2,306 (131 files), TypeScript and scoped lint clean;
21/21 actual compiled Chrome checks, including a 390px edit and actual
PDF counterexample only in the private teacher version. Curator 30/30
with all four pinned projections matching.

## Initial A–E catalogue slice

22 active families × 3 tiers = 66 specific topic/difficulty mappings,
backed by 26 reviewed historical sections. Introductions now cover
A: bounded calculus; B: algebra and exact trigonometry; C: linear
systems, vector geometry and exact two-by-two matrices; D: elementary
probability, descriptive statistics and conditional/Bayes probability;
E: finite counting, elementary number theory and propositional logic.
The date-stamped entries above trace earlier increments. These are
friendly starting paths, not all mathematics. A topic not implemented
stays visibly reference-only. The offline curate/review/install policy,
teacher consent, private answer proofs and deployment/Windows gates
remain separate requirements.
