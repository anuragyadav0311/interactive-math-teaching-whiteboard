# Bounded exact real polynomial integration

The initial separately structured operation accepts a list of 1–7 ascending
real rational coefficients (degree at most 6), and either no endpoints or two
ordered finite rational endpoints of absolute value at most 16. Input uses the
existing bounded rational literal format (raw numerator ≤4096, denominator
≤256); canonicalization preserves the zero polynomial and normalizes trailing
zeros. No input expression parser, symbolic string evaluation, user-defined
function, nonpolynomial/singular integrand, infinite bound, variable
substitution, numerical approximation or complex value is supported.

Primary construction builds a zero-constant primitive exactly. The independent
bounded result verifier differentiates its coefficients and requires exact
polynomial identity, then checks each endpoint by explicit powers and checks
the area independently by the sum of integrated monomial differences from
the original coefficients. Reversed endpoint orientation is preserved, equal
endpoints give zero, and the indefinite proof explicitly gives the arbitrary
real constant. Every polynomial is continuous on the finite real domain;
therefore the fundamental theorem applies to the promised scope. The existing
isolated worker also builds rational-domain SymPy `Poly` objects from the
structured coefficients and cross-checks exact derivative and endpoint values.
No string sympification or arbitrary `integrate` is used at runtime. Proof
sizes and rational bit lengths are bounded; worker limits are unchanged.
Only the reviewed additional source file is admitted by the existing native
isolation allowlist.

The solver is not initially exposed through the general text expression tool;
source-guided private practice and teacher review are a separate integration
stage. Broader calculus (general integrals, singularities, improper limits,
substitution, series, multivariable integration) must not be represented as
verified capabilities.

Verification: combined polynomial-integral, structured-system and existing S2
suite 111 passed, 1 skipped, 1 pre-existing test dependency warning (9.78s).
Includes 104 independent exact SymPy integration oracle fixtures, known
negative/reversed/equal/zero/fractional/maximum-supported-degree cases,
strict malformed and forged proof controls, and actual native worker execution
of new/old structured plus scalar actions. Whole preceding frozen assistance
backend checkpoint 593 passed, 1 skipped, 2 prior warnings (123.68s).

## Source-guided private polynomial-integral practice

This bounded solver is now used in private practice, separately from the
ordinary general text math tool. The reviewed source is Augustus De Morgan,
*Elementary Illustrations of the Differential and Integral Calculus*, exact
1899 new reprint edition, Open Court Publishing Company, pp. 142–145,
[Connexion of the Integral with the Differential Calculus and Nature of
Integration](https://www.gutenberg.org/files/39041/39041-pdf.pdf#page=154),
[historical edition rights](https://www.gutenberg.org/ebooks/39041), author
1806–1871. Public domain USA, historical author term long expired in India.
Only a five-word short excerpt, independently reviewed mathematical rule and
metadata are stored. The original generated examples are not copied book
exercises. Manifest grows from eight to nine reviewed records, 8,417 bytes
below the unchanged 12 KiB cap, exact pin
`ec4db6cc4ea8a73e558ebb02e307e58b8a92f668dae8ef299f4765318045988a`.

Three original designed difficulty tiers (not empirically calibrated):

- Easy: single integer monomial, degree 0–6, indefinite and arbitrary C.
- Standard: at least two integer terms, degree 2–6, increasing finite integer
  endpoints; exact primitive and endpoint substitution.
- Challenge: genuine rational coefficients, degree 2–6, indefinite or finite
  rational endpoints, including reversed, equal and ordinary orientation.

Teachers can select the reviewed source/tier, generate or edit bounded typed
polynomial/endpoint fields and explicitly review a new independent key. The
strict private API and existing authority, timeout, replay, cancellation,
no-store and room/lesson boundaries are reused. The frontend separately
verifies the entire exact derivative identity and both evaluated endpoints
using bounded rational BigInt arithmetic. No unverified/spoofed result can
become a displayed key. The teacher output preserves exact signed result,
checked steps and source; the student output reconstructs only the questions
from structured data. The broader integration catalogue remains reference
only, as do improper, singular, nonpolynomial, volume and accumulation
problems beyond the verified bounded family. No provider, OCR, network,
textbook download or automatic board publication is involved.

Verification of the integrated scope: source-corpus and all-family tests
173/173; actual private system/integral API and negative proof controls 12/12;
final whole assistance backend 660 passed, 1 skipped, 2 existing dependency
warnings (124.98s), including actual 10-question, six-family mixed set.
Frontend assistance plus board toolbar 218/218 across 26 suites, TypeScript
and scoped oxlint pass. Real compiled integrated browser 62/62, including
all preceding 50 checks and 12 new integral/source/role/edit/teacher PDF/
student projection assertions, exact edited result -11/4 (reversed bounds),
no unexpected JS errors or classroom/lesson changes. Mobile 390px modal width
and scroll width both 376px; 44px input targets. After visual review, shortened
dropdown copy and set 44px dropdown targets; focused 8/8, TS/lint and actual
rebuilt mobile-only check PASS, each dropdown 155px wide and 44px high,
modal 376px/376px, no page error. No unnecessary repeat of the unchanged
full product browser suite for the copy/target-only adjustment.
