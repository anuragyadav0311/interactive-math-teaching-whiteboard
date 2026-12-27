# Bounded exact elementary counting and finite probability

Separate structured input and proofs, never arbitrary mathematical text,
floating point or randomized estimate. Distinct ordered/unordered selections
from 0–32 labelled objects, selecting 0–n; multiset arrangements of two to
five positive group counts with total at most 24 (objects identical within
groups, distinct between them). Finite probability uses 1–32 distinctly
labelled uniformly likely objects, 0–n marked. A single draw, 1–10 independent
uniform draws with replacement, or 1–min(10,n) uniform subsets without
replacement; asks for exactly r marked objects, 0≤r≤draws. An impossible event
within a valid sample space has exact probability zero. An invalid sample
space (e.g. n=0 or drawing more objects than exist without replacement) is
refused. No arbitrary probability expression, unequal event weights, continuous
probability, unknown distribution or statistical inference.

Primary count construction uses exact integer permutation/combination/factorial
formulae. Probability returns both exact favourable/total integer counts and
the fully reduced rational result. Independent backend verifier checks
canonical input, bounded proof size, version and fields, and uses separate
Pascal include/exclude recurrence for combinations, subset count times k!
for ordered selection, successive group insertion for multiset arrangements,
finite labelled outcomes for one draw, weighted count DP for independent
replacement draws, and descending subset-size/marked-count DP for distinct
objects without replacement. Separate labelled-outcomes and integer checks
establish exact total and favourable counts, and the rational is cross-checked
by integer multiplication. No primary solver, math.comb/perm/factorial or
probabilistic approximation is invoked in the independent verifier. All
proof integers ≤128 bits; maximum task dimensions make all loops bounded.
Only this exact trusted source is admitted by the existing isolated worker;
its normal input/output/time/CPU/memory/network and filesystem guards remain.

Verification: combined new finite proof, old rational system, polynomial
integral and existing S2 worker suites 159 passed, 1 skipped, 1 pre-existing
warning (10.95s). Includes exhaustive small direct permutations/combinations,
multiset unique enumerations, independent labelled outcome enumeration for
all bounded small draw configurations, 80 larger random full mass-conservation
fixtures for both replacement models, exact zero/impossible/certain and maximum
count cases, noncanonical/malformed/adversarial proof and actual isolated worker
new and all three old action paths. Private practice integration and front-end
independent proof projection will be a separate scope.
