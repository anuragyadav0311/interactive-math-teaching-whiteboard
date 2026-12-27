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
