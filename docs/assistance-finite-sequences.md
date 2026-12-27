# Independently verified finite sequences and partial sums

## Scope

This is a bounded exact local algebra practice family. It handles explicit
arithmetic (AP) and geometric (GP) recurrence rules, their nth term and the
finite sum through that term. It does not infer an unspecified sequence rule,
find unknown parameters from ambiguous observations, evaluate arbitrary
expressions, solve recurrence equations generally, or calculate infinite
series, convergence, limits or differential equations.

Choose Algebra & functions → Finite sequences and sums → difficulty →
quantity, then Generate. Easy uses signed integer APs; Standard uses integer
first term and a nonnegative integer GP multiplier 0–4; Challenge includes
both signed rational AP and GP, especially zero, one, negative and fractional
multipliers. Fresh generated source-specific values are original, not copied
historic exercises. A teacher can explicitly edit the first term, the rule
and the index (and sequence type in Challenge). The previous private answer
is hidden immediately and a fresh independently checked receipt is mandatory.

The given first term and step must be exact rational numbers, numerator
absolute value ≤4096, positive denominator ≤256 before reduction. For a
geometric multiplier the reduced numerator absolute value is ≤32 and
denominator ≤16. The index n is an integer 1–24. The proof is limited to
256-bit exact numerators and denominators and 2048 serialized bytes.
Decimals, unreviewed symbolic expression inputs, hidden answer parameters,
unknown rules, NaN, zero denominators and out-of-range indices fail closed.
An explicitly stated multiplier is interpreted by multiplication even when
previous terms are zero. It is not inferred by dividing consecutive terms.

## Independent proof

The evaluator applies finite closed forms (with a special first term for
n=1, not ambiguous 0^0):

* AP: t_n = a + (n−1)d; S_n = n(a+t_n)/2.
* GP: t_1 = a, t_n = a q^(n−1) for n>1;
  S_n = a(1−q^n)/(1−q) when q≠1 and n a when q=1.

The independent checker recomputes up to 24 terms by exact repeated
addition (AP) or multiplication (GP), then accumulates the partial sum.
The receipt must match the given task, canonical rational data, schema,
engine version, checked term and checked sum. The separate browser validator
uses BigInt rational recurrence and accumulation without accepting any
unchecked worker prose. The fingerprint uses the actual finite term list
within the specified sequence kind, preventing duplicate constant/zero or
singleton sequences with different irrelevant multipliers. The teacher
sees the exact answer and derivation; student worksheet/PDF exports contain
only the question's explicit rule and index, no key or private source record.

Advanced mixed generation still admits at most ten topic families per job
and now rejects choosing more families than questions, preventing a silently
dropped topic when the selectable library contains eleven families. Teacher
UI limits new choices to the selected quantity and keeps chosen topics
removable if the quantity is lowered. Existing five-/ten-question limits are
unchanged.

## Reviewed source and rights

G. A. Wentworth (1835–1906), *The First Steps in Algebra*, Ginn & Company,
Boston, 1904 printing (copyright 1894); chapters XIII (arithmetical
progression), §§165–171, pp.189–194, and XIV (geometrical progression),
§§173–178, pp.197–200. Exact title/copyright/contents and finite term/sum
derivations reviewed in the Project Gutenberg original 1904 edition
transcription at https://www.gutenberg.org/files/36670/36670-pdf.pdf.
Gutenberg catalogue states US public-domain status and author dates:
https://www.gutenberg.org/ebooks/36670.

Only the three-word excerpt "the common ratio", and independently reviewed
mathematical rules, were added (24 words total from Wentworth across all
existing catalogued excerpts, within the pinned author limit). No full
book, copied exercise, later edition, or broader license is claimed.
Zero/constant multiplier cases are explicitly handled by the modern exact
recurrence definition, not falsely attributed as a separate historical
formula. Historical direct AP and GP closed forms are the source concept;
all first-term, step and index choices are fresh local generation.

New immutable source section count 14; corpus is 14,024 bytes and SHA-256
`6fb5d1a6ada6c8d0ac06fba09c563f53fa04d0fbb70448c20ceaf47d087714f1`.
Index 11 exact families / 33 difficulty mappings, 6,900 bytes SHA-256
`0468f2353242676b438988c84e7e88101dfad6c8cea5325287db9978c3d7c2b3`.
Browseable catalogue 44 topics (33 verified, 11 reference-only). No external
book fetching, provider/model access, student data or network API key in
this local deterministic workflow.

## Focused verification and actual acceptance

* Backend focused 32/32 in 10.26s, including 600 exact comparisons against
  independent standard-library `itertools.accumulate` with rational values,
  known zero/one/negative multiplier and boundary cases, forged receipts,
  20 seeds per tier, actual isolated worker, owner-only endpoints and
  edit/replay behavior. Mixed-set excess topics rejected and ten selected
  families including the new one actually checked without dropping any.
* Selected prior/mixed/source/index regression 35/35 in 35.18s; 340
  deselected. Existing Starlette dependency deprecation warning preserved.
* Frontend 36/36, eight targeted suites; TypeScript --noEmit and affected
  oxlint --deny-warnings passed. An initial failed bibliography assertion
  showed the first seven cards no longer included an unavailable reference
  item and exposed hardcoded Yule year in the reusable historical rights
  copy. Corrected original first-page order and generic rights copy, then
  reran the identical focused suite.
* Actual compiled Chrome 45/45. First run exposed undersized mobile inputs.
  Switched only the new sequence editor to the existing 44px mathematical
  input grid and reran the actual browser suite. At 390px dialog client and
  scroll widths both 376px; input heights 52/44/44px. Direct editing verified
  q=0,n=1; q=1; signed rational AP/GP. Teacher PDF retained exact fraction
  answers and 1904 source; student PDF had the explicit rule and question
  only, no teacher key/source. Indexed request payload excluded board and
  book data. No private peer frame, classroom mutation, external API/book
  request or JS runtime error. Five questions per tier: 1803/1797/1803 ms in
  this bounded measurement (not an SLA).
* Entire previous prompt queue was not falsely re-certified. Remaining
  provider quality and specialist handwriting, broad curriculum and final
  project-wide integration are still separate gates; no push or production
  changes. Existing verified local owner preview unchanged.
