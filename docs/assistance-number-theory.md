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

## Original source-backed teacher practice

One additional reviewed historical source record now links all three designed
practice tiers to exact mathematical concepts in **Augustus De Morgan,
*Elements of Arithmetic*, Walton & Maberly 1858 printing (Seventeenth
Thousand)**: Book I, Section IV, §§92–103 pp. 46–50 (greatest common divisor,
least multiple and the integer division identity) and Appendix IX,
Propositions 4–6 pp. 195–197 (remainder cycles of powers). The
[exact underlying edition](https://www.gutenberg.org/files/68662/68662-h/68662-h.htm)
and [Project Gutenberg public-domain metadata](https://www.gutenberg.org/ebooks/68662)
identify the 1858 printing, author 1806–1871, and US public-domain status;
the ordinary Indian literary-work term described in the reviewed rights
register also expired. One nine-word rule excerpt was included, bringing the
curated author-specific quotation count to 25 words across historical De Morgan
sources, within the unchanged cap. No full book, historic exercise or answer
bank is acquired, reprinted or sent to a model. The signed Euclidean quotient
and general finite-cycle handling (including non-coprime base and composite
modulus) are original mathematical extensions of the reviewed concepts; the
historical prose does not claim our complete implementation.

| Level | Original family recipe |
| --- | --- |
| Easy | Two positive numbers with coprime or common-factor cofactors; exact GCD and LCM |
| Standard | Signed dividend and positive modulus; exact Euclidean quotient, zero or positive remainder |
| Challenge | Large positive exponent ≥2 (generated ≥1000); rotate unit/nonunit bases and prime/composite moduli; exact residue including possible transient |

Current bounded input rules still apply; this is not CRT, arbitrary congruence
solving, an exponent tower, primality/factorization, general proof or discrete
mathematics. Original candidate requests use the reviewed section recipe,
seed-bound fresh numbers, and within-set canonical deduplication (unordered
GCD/LCM pair, normalized modular-power base with same modulus/exponent). Each
candidate/edit is independently verified in the isolated worker and through
separate API computation. Client validates strict exact receipt fields and
provenance, recomputes GCD via Euclid, quotient identity/floor, and power via
binary modulus-aware exponentiation plus finite cycle comparison. Teacher proof
steps show exact Euclidean derivation, signed quotient identity or residue
cycle start/length, repeated state, exact exponent reduction and final residue.

Normal teacher flow selects elementary number theory in Proofs & discrete
mathematics, difficulty and count; no required book selection. Optional
collapsed historical provenance and advanced explicit source choice remain.
Typed edits guard all integer bounds; an edited prior key is hidden until
fresh independent verification. Private source/teacher PDF keeps exact answer
and checked steps; student output reconstructs only the original task from
structured integer data, never raw backend prose, private keys, receipt IDs or
historical metadata. Participant cannot request private generation; valid
private generation and edits never mutate the board or classroom. No provider,
book network retrieval, live data or credentials are used.

Integration verification: source/curriculum/all-family eligibility **286/286**
(30.89s), new actual private API and prior finite **20/20** (15.72s), including
20 seeds per new tier, deliberately mixed source cases, exact nine-family
mixed set of ten questions, malformed/forged worker, role-scope, source binding
and edit controls. Frontend all assistance/toolbar **231/231** in 29 suites,
TypeScript and scoped lint clean. Actual new compiled browser **28/28**; three
five-question sets 1.793–1.801s local synthetic generation, independently
checked teacher edits GCD18/LCM108 (54,36), exact quotient −19 remainder8
(−239 /13), and 2^1,000,000,000 modulo8 exact0, transient starts3 and period1.
Invalid modulus, exponent above cap and power-tower text blocked; actual 390px
editor 376px content/scroll and 44px inputs. Actual teacher PDF includes exact
proof/edition attribution; student worksheet contains only questions, no keys,
source or room mutation. Zero browser runtime errors or outside model/book
requests. Prior actual finite regression **34/34**, prior actual curriculum
**19/19** (10 Standard checked integrals 48ms pending/4.358s ready).

Final exact whole backend assistance **881 passed, 1 skipped**, 2 previous
dependency deprecation warnings (161.91s). Final actual compiled earlier
advanced **62/62**, retaining selected/reviewed examples, all previous small
math/critical/system/integral paths, actual teacher PDF/student segregation,
live/saved review, ordinary End/lesson conflict behavior, and no runtime
errors. Existing prior finite and indexed curriculum also passed as above.
All existing explicit source selections and teacher/student authority remain;
no provider, downloaded model, external credentials, public deployment,
main glyph design or branch push is involved in this scope.
