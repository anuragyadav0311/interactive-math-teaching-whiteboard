# Bounded elementary number theory

This exact structured integer task family adds three independently checked
operations, not an arbitrary number-theory or cryptographic solver:

- GCD and LCM of two positive integers 1–512 (canonical descending pair).
- Signed Euclidean division: dividend −9,999…9,999, positive modulus 2–97;
  unique quotient q and nonnegative remainder 0 ≤ r < modulus.
- Modular power: signed integer base −9,999…9,999, integer exponent 1…10^9,
  positive modulus 2–97. Answer is only the canonical exact residue, not the
  enormous unmodded integer, a power tower, rational/negative exponent, CRT,
  arbitrary divisibility proof or primality/factorization service.

Primary integer `gcd`, `lcm`, `divmod` and modular `pow` give an exact candidate.
The separate verifier never calls those primary operations: it enumerates
common divisors and bounded multiples to prove greatest/least and checks the
product identity; verifies integer quotient/remainder identity and range to
prove uniqueness; enumerates at most modulus distinct states of the repeated
residue multiplication from exponent 0 and establishes a complete cycle.
For the power, the first repeated residue proves all later residues because
transition is deterministic. If the exponent precedes the cycle start, take
its actual prefix state. Otherwise reduce `(exponent - cycle_start)` inside
the exact period. Composite moduli and non-coprime bases can have a transient;
never assume Fermat or a cycle beginning at exponent 0. Zero is a valid residue,
including base zero for a positive exponent. Strict schema, integer types
(no booleans/string coercions), exact task binding, 2KiB proof cap, bounded
loops (≤512 or ≤97 respectively) and existing worker isolation/CPU/wall/
network/output/security limits are retained.

Initial combined engine run found one incorrect **test fixture** that asserted
period 48 for (−9999 mod 97). The recurrence correctly produced 16; direct
integer exponent search independently confirmed 16. Fix fixture to known
period, not runtime math; final exact combined number/finite/integral/system/
isolation regression **199 passed, 1 skipped**, 1 existing deprecation warning
(13.69s). Exhaustive small independent Fraction/division/unmodded power checks,
250 larger direct cycle-oracle cases, exact 10^9 exponent, transient and zero,
forged/malformed/cross-input proof controls and actual new plus existing isolated
worker actions passed. Source-guided teacher practice integration is a separate
coherent scope.
