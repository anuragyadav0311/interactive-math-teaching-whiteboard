# Independently verified descriptive statistics

## Scope and teacher experience

This deterministic local practice family describes explicit, finite datasets.
It is not a statistical-inference engine, probabilistic model, general
expression evaluator, data importer, or model-generated answer service.

In the existing teacher-only Practice dialog choose Probability and statistics,
Descriptive statistics, difficulty, then quantity. The three indexed recipes
are:

* Easy: arithmetic mean, median, and range of unsorted integer observations.
* Standard: those descriptive measures plus exact population variance (divide
  squared deviations by the stated population size (n)).
* Challenge: those measures plus exact sample variance (divide by (n-1)).
  Rational observations, negative values, duplicate values, odd/even sample
  lengths, and zero spread are supported. The sample convention is explicitly
  stated, not silently inferred.

Original datasets are generated using the bounded local recipe; permutations
of the same multiset are not distinct questions in one set. A teacher may edit
the question using 1–12 explicit integers or fractions, at least two values
for the sample-variance recipe. Each numerator is at most 4096 in absolute
value and each positive denominator at most 256. No decimal approximation,
arbitrary expression, infinity, missing value, unknown population or sample,
or malformed fraction is accepted. Editing immediately hides the old key;
an independently verified fresh receipt is required before review/export.
Source choice remains optional. Students see only the task, its data and
required denominator; teacher key and source provenance remain private.

## Mathematical verification

The worker calculates the arithmetic mean, middle order statistic(s), range
and (where requested) exact centered squared deviations using rational
arithmetic. The independent backend checker uses separate identities:

* `n * mean = sum(x)`.
* Each middle witness must satisfy its zero-based order-statistic rank
  (`count(x < witness) <= rank < count(x <= witness)`); the median is the
  arithmetic mean of the witness(es). This preserves multiplicity.
* Minimum/maximum must be observations, bound every observation, and have
  difference equal to the nonnegative stated range.
* For variance, with `d = n` (population) or `d = n-1` (sample),
  `variance * n * d = sum(i<j, (xi - xj)^2)`. This pairwise proof is
  independent of the centered calculation. Singleton sample variance is
  undefined and refused. Zero variance is valid.

The canonical receipt binds the exact task including observations/order and
multiplicity, schema and engine version, count, witnesses and explicit
divisor. Unexpected fields, altered data, noncanonical rationals, unverified
identities or oversized results fail closed. Proof numerators/denominators
are limited to 256 bits, and serialized proof to 4096 bytes.
Browser validation additionally uses BigInt rational arithmetic and an
independent raw-moment expression before presenting any answer. Worker and
browser do not accept a model's asserted answer. There is no provider call,
classroom-state write, or remote textbook retrieval.

## Source and rights

George Udny Yule (1871–1951), *An Introduction to the Theory of Statistics*,
C. Griffin, limited, first edition (1911), Averages pp. 106–132, Measures of
Dispersion pp. 133–156. The exact University of Michigan scan's title,
contents and p.134 definition were reviewed:
https://books.google.com/books?id=hwwYAAAAMAAJ

The National Digital Library of India catalogue independently lists the
1911 edition, author, publisher and Open access:
https://ndl.iitkgp.ac.in/ch_document/internet_archive/ia_books/anintroductiont01yulegoog
Author death year: https://mathshistory.st-andrews.ac.uk/Biographies/Yule/

The original 1911 edition is public domain in the USA; the record identifies
this edition only, not later revisions or scan/browser assets. The corpus
contains a nine-word excerpt from the p.134 definition and an explicitly
reviewed original mathematical rule. No book download or historical
exercise/dataset was reproduced. The modern sample denominator `n-1`
is an original independently checked extension, not attributed verbatim to
Yule's historical convention. The exact approved scan and catalogue URL
pair is allowed solely for this pinned source record, not as a general corpus
URL allowlist or runtime network capability.

The corpus is 13 reviewed sections, 12,926 bytes, SHA-256
`5f6aa34b5af6b80a0d20290deacedc232116c2040994b1c288f2db84124d819e`.
The index covers 10 exact families / 30 mapped difficulty tiers, 6,155 bytes,
SHA-256 `a717516f549cd4cfdf4c0667790001a804415f3c4864d442cce3cc57d3967b2a`.
The topic browser has 41 entries (30 supported, 11 reference-only).
General statistical inference, regression and distributions remain
unavailable; the library is not a comprehensive statistics curriculum.

## Verification

* Backend focused 26/26, including 900 exact comparisons with independent
  Python standard-library statistics functions (300 datasets x 3 task
  kinds), original recipe variation, adversarial receipts and input bounds,
  actual isolated worker and owner-only publication.
* Targeted mixed/source/index regression: 34/34, 302 deselected, preserving
  the previous families and exercising mixed generation across all ten.
* Frontend: 33/33 in seven focused suites, exact backend fixtures, independent
  BigInt proofs, forgery rejection, source index, teacher/student projection;
  TypeScript --noEmit and affected oxlint --deny-warnings passed.
* Actual newly compiled Chrome: 29/29. Five generated questions per tier
  took 1799ms, 1795ms and 1795ms respectively (single local measurement,
  not an SLA). Actual 390px mobile: 376px client/scroll width, 66px editor
  height. Fresh proof for population variance 8/3 (n=3) and sample variance
  5/3 (n=4, divisor 3), teacher PDF including exact checked answers and 1911
  provenance; student PDF question-only with the explicit denominator. No
  browser runtime exception, external textbook/API request, private peer
  traffic or classroom mutation. Actual old-key invalidation, singleton
  sample and zero denominator rejection tested.
* No broad unrelated test repetition or model work in this tranche during
  concurrent release work. Remaining project-wide acceptance and live
  OCR/model/provider gates are not inferred from these focused checks.
