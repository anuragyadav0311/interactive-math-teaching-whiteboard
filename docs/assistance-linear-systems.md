# Bounded exact structured linear systems

This is a separate mathematical verification path, not an extension of the
existing single-variable text parser or an arbitrary symbolic/model answer.

Input is a strict JSON object with a square 2×2 or 3×3 coefficient matrix and
constant vector, represented by small exact integer/rational strings. Raw
numerators are bounded to 4096 and denominators to 256; no floats, arbitrary
expressions, exponents, variable names, extra fields, external data or
unbounded arrays. Accepted input is normalized to canonical fractions.
Proof arithmetic is exact Fraction with a 256-bit intermediate ceiling and
the existing isolated worker limits (4 s wall, 2 s CPU, 512 MiB supervisor
guard, 32 KiB transport, no network/process access or file writes). The only
additional source admitted by native isolation is the reviewed solver file.

Primary construction uses exact Gauss-Jordan on [A|b] and its invertible
row transformation T. The independent result verifier does not use the
reducer or trust its classification: exact determinant/minor expansion
establishes rank(A), rank([A|b]) and invertibility(T); exact products establish
T[A|b] = returned canonical RREF and prove its pivot structure. For a unique
solution, exact Cramer determinant identities and substitution both agree.
For infinitely many solutions, exact particular substitution, homogeneous
basis substitution, independent basis rank and canonical free-coordinate
construction establish the complete affine solution family. For inconsistent
systems, an explicit contradiction row weight vector w verifies w^T A = 0
and w^T b ≠ 0. No unchecked approximate or guessed result is returned.
Tampered ranks, forged classifications, incomplete/dependent bases, wrong
coordinates, noncanonical fractions, wrong input and contradiction witnesses
are refused.

This initial solver is not arbitrary linear algebra: it does not handle
rectangular matrices, dimension >3, nonlinear systems, complex numbers,
general eigenvalues or an unbounded parser. Future standalone matrix
operations require separately structured proofs. The private practice
integration is a distinct next step.

Initial test run showed 28/31 passing: a known-answer fixture RHS was wrong,
random test inputs exceeded the explicitly supported denominator bound, and
the new worker source was not admitted by native isolation. Corrected the
fixtures (without enlarging input limits), and added only the exact trusted
solver source to the existing isolation file allowlist. Combined solver +
existing S2 isolation suite: 78 passed, 1 skipped, 1 known test dependency
deprecation warning; actual isolated worker path and ordinary one-variable
worker preserved. Includes 120 bounded randomized systems against an
independent SymPy rank/substitution test oracle, plus forged proof controls
and known exact cases.
