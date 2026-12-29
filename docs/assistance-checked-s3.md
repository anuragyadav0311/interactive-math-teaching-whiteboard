# Checked typed mathematics — M9 S3

**Implemented locally, explicitly off by default.** This is a deterministic,
bounded exact algebra service in the existing S2 isolated worker. It does not
read a classroom on its own, call a model/provider, enable a UI, interpret
natural-language or selected objects, create/place graphs, or certify a
release. Graph conversion/fit/markers are S4; semantic interpretation and
dimensions are S5; later placement, source provenance, practice and physical/
faculty acceptance remain separate. Ordinary M8 math, collaboration, lesson
and renderer paths remain unchanged.

## Authority and failure semantics

Both ASSISTANCE_CORE and ASSISTANCE_EXACT must be explicitly on, plus
ASSISTANCE_CHECKED. All are off in default and production configuration.
First POST a typed explicit mathematical request to interpret; an actual
S2 worker result is only reading_ready. POST verify explicitly using
the actual request/job/revision, identical source/operation/variables/domain/
units/evaluation point, and exactly that current same-tab confirmed reading.
Fresh owner/admission/live room checks still run before body, admission and
result commitment. A second tab, peer writer, viewer, changed reading,
stale revision, or disabled gate cannot verify. A full worker queue returns
429 without retiring the accepted reading. A successful verification retires
the first receipt and begins a separate job; replays return the same actual
receipt. Cancel, room lifecycle, loss of authority and flag retirement retain
the S1/S2 fail-closed behavior. No new file/network/credential access to
the worker; no output goes to board, lesson, room WS or ordinary client state.

Supported claim groups include real finite sets with independently measured
multiplicities, empty and all allowed reals; explicit retained exclusions and
conditions; exact values/relations, classified points and separately labeled
endpoints. An unsupported family/cost is not an empty solution set.
Unresolved with an explicit reason distinguishes undefined original
syntax at a point, a domain that cannot be established, or an unsupported
symbolic set. Conflicting checks contain no certified claim. A parameter
ambiguity and degree unit ambiguity require clarification rather than guessed
values or conversion. Exact results may omit optional approximations rather
than incur an uncertified rounding error. No text from model/worker errors
is echoed. A structurally valid wire object by itself is **not** proof.

## Implementation and mathematical evidence

- **Rational-polynomial oracle**, independent of SymPy: exact Fraction
  coefficient arrays, bounded polynomial division/GCD, cross-product identity,
  integer powers, derivative coefficients, quadratic field exact comparison
  and substitution through the original unsimplified syntax. Costs: max degree
  32 for rational subexpressions, max 100,000 coefficient work, 1,024 bits;
  S2 caps on text, tree, expansion, exponent, wall, CPU and memory still
  apply. Exceeding a bound fails closed, including the rendered wire cap.
- **Solve**: reduce each side to a bounded rational-coefficient polynomial
  (no remaining nonconstant denominator), then independently reduce residual
  degree. Constant zero -> all allowed values, nonzero -> none. Linear
  nonzero coefficient -> one root; degree two exact discriminant sign
  establishes 0/1/2 distinct roots, double root check by derivative and
  multiplicities, no complex roots admitted. Compare against pinned SymPy
  real solveset + roots; check count, exact root values and multiplicities.
  Independently substitute every allowed root into the original left/right
  syntax, retain/filter original denominator/power-zero holes and restrict
  exact real intervals/half-lines. A canceled denominator is never forgotten;
  a general rational or radical equation is unsupported. A correct single
  substitution does **not** establish completeness.
- **Simplify/evaluate**: independent exact coefficient reduction and common
  denominator cross-products, verified against the SymPy rational form.
  Every original denominator must remain nonzero, including a canceled
  factor; constant undefined syntax or evaluation at an excluded point is
  unresolved, never an exact infinity/value. A typed evaluation point must
  bind the unique variable and be explicitly rational. Non-rational
  simplification is unsupported. Zero-to-zero power is unsupported (no
  implicit convention); variable power-zero carries a nonzero restriction.
- **Differentiate**: polynomial coefficient rule; bounded sum/product/
  chain rule for supported sin(g), cos(g), exp(g), ln(g), sqrt(g) of rational
  polynomial, checked by exact comparison with the independent symbolic
  engine derivative. ln/sqrt have explicit positive-interior conditions
  (constant sqrt(0) is treated exactly). An exact rational witness can
  establish conditional domain nonemptiness, but samples NEVER certify a
  mathematical identity or establish domain emptiness. If the restricted
  witness search cannot establish interior, result is unresolved. Retain all
  original exclusions; no certificate at a restricted endpoint, and no
  ordinary derivative claimed for abs(x). Radian identities only; explicit
  degrees need clarification/conversion first. Unsupported trans/parameter
  families refuse.
- **Critical points**: real polynomial degree <=3, coefficient derivative
  and checked derivative roots, exact local Taylor sign of derivative (no
  sampling), original expression coordinates substituted independently.
  Cubic repeated stationary root is an inflection, not extremum. Constant
  gives all allowed interior points stationary, no fabricated isolated
  list; linear nonzero gives none. On a finite interval compare the
  closure's exact endpoints and every interior stationary candidate; open
  endpoint is an unattained boundary value, not a certified point, and it
  can prevent an attained extrema elsewhere. Boundary claim separate from
  stationary set. General half-line extrema and higher degree/constrained
  nonpolynomial classification are unsupported at this stage.
- **Confirmed algebra for S0 word templates**: explicit typed equations
  with supplied variable and unit binding and exact domain. E.g. 3p=90,
  p>=0 -> 30; 2p=-10 with p>=0 -> empty; w(6-w), 0<w<6 -> exact maximum
  9 at 3. These are *not* claims about automatic reading, dimensions or
  inference from the word problem. Teacher-confirmed units are preserved,
  including the supplied dependent area binding; S5 must establish source
  semantics and dimensions.

Checked explanation steps are built only from the successful checked
transforms, not model-generated chain of thought. A step that cannot fit
the bounded wire is omitted, never truncated into a different expression.
Stable receipt IDs are minted in the server upon successful evidence
validation; each claim must include its primary proof receipt, both
rational/rule and SymPy where necessary, exact substitution for finite
roots and assigned coordinates, and supplemental domain or derivative
receipts as applicable. The S3 checker provenance version differs from S2
preparation; pinned engine versions are explicit in checks. Frontend
strict decode rejects missing primary proofs and invalid unresolved or
boundary metadata; the verify adapter is explicit and unused by ordinary
UI. No model-supplied authority or untrusted proof claims.

## Instructor review and verification

[Versioned instructor worksheet v1](ai-design/s3-instructor-review-v1.json)
contains 45 frozen S0 cases (Q01–Q14, R01–R11, D01–D07, C01–C10 and
the explicit confirmed algebra portion of W01/W02/W05), independent
expected values/conditions and proof descriptions, and review slots.
Automated tests compare actual outputs with those exact expectations
(including intentional refusals); independent instructor/faculty review
is **pending**, not simulated, no holdout reused. Q11/derivative/
critical graph parts remain S4, natural-language cases remain S5.
Extra checks: canceled root/identity, irrational interval comparison beyond
binary64, long exact decimals, degrees vs radians, incompatible domains,
open endpoints, high degree refusal, and deliberate corrupted SymPy
candidate/root-count/multiplicity/derivative/identity tests. Real private
API exercises feature gates, confirmation, second-tab/peer rejection,
queue fullness without loss of reading, actual independent proof receipts,
unresolved/unsupported/clarification, units, and retirement. A real
headless synthetic classroom verifies private claims do not appear in
ordinary populated frames, logs or durable lesson; S2 expensive worker
responsiveness and kernel isolation are retained. Full exact ordinary
regression and receipts are recorded in the project transcript. Local
engineering checks are not hosted CI, physical-browser, instructor, or
provider/release acceptance.

### Owner F2: bounded higher real polynomial roots

The checked solve and solve-and-graph path additionally handles rational-
coefficient polynomial residuals of degree 3 or 4, not arbitrary symbolic or
variable-denominator equations. Original polynomial identity and domain must
be established before checking roots. A dense exact Fraction square-free
decomposition reconstructs the monic polynomial, and Sturm variations
isolate and count every distinct real root; factor membership proves
multiplicity. Separately constructed SymPy polynomial real algebraic roots
must agree in count, intervals and multiplicity, with exact original
substitution for rational roots or transformed rational-factor divisibility
for algebraic roots (including a rational affine image of one CRootOf).
No sampled near-zero is evidence of completeness. Nonreal roots are not
solutions in the confirmed real domain. Rational boundaries are compared
exactly, including open/closed endpoints.

Rational roots are returned as exact rational values. Other roots keep the
normalized polynomial and unique **open rational decimal interval** in the
canonical internal `RootOf(polynomial; lo < variable < hi)` certificate.
The teacher sees a separately labeled display approximation alongside the
exact isolation. Private worksheet and separately approved native answer
retain exact proof; no approximate claim is silently promoted to exact.
The additional S7 sparse Descartes checker independently validates the
complete allowed real set and multiplicities. Scope is bounded coefficient
bit length (128 after monic normalization), strict Cauchy bound (at most
2^40), oracle work and isolation split limits; no higher-degree generic
expansion. Two exact authored pure math modules are readable by the existing
literal isolation allowlist; network, writes, other source and resource
boundaries are unchanged. Existing flags remain off by default.

Fixture: `backend/tests/test_assistance_f2_quartic.py`. Actual typed,
teacher-only solve, independent recheck, private graph, explicit separate
graph/answer review and confirmation, native cold restore and PDF:
`node e2e/r9-f2-quartic.mjs` against its own synthetic loopback room.
