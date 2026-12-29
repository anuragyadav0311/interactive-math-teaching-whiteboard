# Pending calculus source certification, not part of active question bank

Following verified 544-record main `7c48bf5`, a separate **local** review-only
source branch examined complete author-supplied integral groups from
Matthew Boelkins, *Active Calculus Single Variable*, second edition (2025),
exact official source `7a1df88a01aee7e55922bff1513ca2019c0e5af5` pinned by
`bulk_sources.json`. [Original book](https://activecalculus.org/single/),
[author colophon and redistribution license](https://activecalculus.org/single/frontmatter-3.html),
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). All source
formula/answer adaptations in the review JSON retain CC BY-SA 4.0; private
application code licensing is not inferred from that corpus license.

Seven complete authored exercise groups in Sections 5.3–5.5 produce 28
recognized distinct integral evaluation prompts. Actual independent strict
TeX token parsing (no evaluation of source TeX/scripts), elementary explicit
sum/product/quotient/chain derivative rules and separate SymPy exact symbolic
derivative/equality prove **21** exact authored antiderivative subparts, each
with a correct real interval/domain and source ID/XML ordinal. Every one of 21
independent deliberately wrong +x mutations rejected. Existing bank
antiderivatives were checked for equivalent source repetitions. Evaluation
subpart only; do not claim the source's separate instructional explanations
or methods have all been verified. Seven unresolved prompts remain pending.

- 3 explicit radical examples: x√(x−1), x²√(x−1), x√(x²−1), with exact original
  continuous domain and verified differentiable open intervals; endpoints
  not silently included as ordinary two-sided differentiability points.
- 4 exact standard trig log-absolute answers: tan/cot/sec/csc, using the real
  nonzero-log domain theorem with separately computed derivative and direct
  trig identity. Defined on full real open intervals between respective
  tangent/secant or cotangent/cosecant poles. No arbitrary branch selected.
- 3 actual rational partial-fraction author answers: exact rational poles
  {-1,1}, {1,2,3}, {3}; all original linear log absolute zeros precisely match
  the source pole set. Real integrand and author answer domain agree; separate
  symbolic formal logarithm derivative and explicit nonzero real log theorem
  agree. No extra hole or omitted pole.
- Remaining smooth exact source author antiderivatives include composite
  exponential/trig and substitution/by-parts expressions; x log(x²) retains
  x≠0. All are authentic individual subparts, not generated examples.

One actual source author answer in Section 5.4 has a stray `z` in an x integral
(`sin(e^x) - z cos(e^x)`), so it was not accepted as written. Separate corrected
candidate `sin(exp(x)) - exp(x)cos(exp(x))`, derived by u=exp(x) then integration
by parts, independently proved by both derivative checks, is retained as
source-key correction review. No quiet alteration or additional accepted
count. Other unsupported-domain/missing-paired-answer/advanced expressions
were not forced into the accepted group.

Exact `next-active-calculus-review.json` SHA
`e8aad530297711102211d694f3d09662fb0cfad74eb46ccaded0adb1cd725ba7` includes
all 21 review receipts, original author expressions/citations, exact domain,
separate correction proposal and rejection map. It is **not** the actual
active reviewed catalogue, not teacher-visible and not counted in544. Source
rights and exact identity, separate per-family compiler/derivative-domain
certificates, source attribution/PDF and strict live UI/roles must be added
and verified before any future promotion; no large model or provider needed.

Reproduce using the earlier local pinned 113-file review source root:

```sh
backend/.venv/bin/python docs/question-bank/bulk_calculus_author_review.py \
  /path/to/exact-reviewed-text-sources /path/to/new-review-only.json
```

The script exclusively creates new output. No source or application data was
changed by this source-only review branch. No hosted CI dispatch, provider,
physical test or source activation for these additional21 keys.
