# Additional source-only linear systems/spaces review (29 Dec 2026)

From already downloaded and exact SHA-pinned Jiří Lebl author text *Notes on
Diffy Qs* version6.12, appendix `ap-linear-algebra.tex`, source commit
`27b9e725d757eb61dccb38dcb7e1a3cbe7250799`. Original author site
https://www.jirka.org/diffyqs/ and exact author repo LICENSE.md dual CC BY-SA4
or CC BY-NC-SA4; this adapted exercise/key review corpus uses only
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

`bulk_linear_span_review.py` parses 15 complete original numeric source lists,
43 direct author exercise subparts (8 complete solution sets for systems,
4 inverse solution systems,12 basis/dimension,8 nullspace bases,5 rank/nullity
questions,2 spanning subsets,4 Gram–Schmidt) using independently implemented
exact Fraction arithmetic and separate SymPy matrix/RREF/rank/nullspace/Gram
checks. Inconsistent systems use augmented rank, affine families include a
particular and a complete nullspace basis; source free parameter preserves
original variable assignment. Inverse solutions prove left/right inverse
and residual. Span questions verify source-subset membership, independence
and equality of column spans; kernel/Gram prove exact dimension, residual,
orthogonality and independent SymPy method. 24 actual supplied author keys
confirmed, including alternate valid basis vectors, no forced exact vector
choice where mathematical basis is not unique. 43/43 certified review-only;
first strict parser rejected six author key layout separators, corrected
only recognized numeric `\quad`/`\qquad` layout tokens and reran actual source.
Exact normalized equation-row sets (permutation and nonzero scalar multiples
removed) across 29 existing active systems and 12 new source systems have
zero collisions. No new template questions, source input execution, provider
or teacher data. Structural negative canaries (wrong particular/consistent
label, kernel vector/nullity and dependent basis) preserved; remaining exact
compiler and teacher/UI publication regression still required for promotion.

Actual source receipt `next-linear-span-authored-review.json` includes every
source part/line/SHA, exact operands and independent complete result,
source-provided answer and whether independently confirmed. All remain
`active:false`, separate from 544 main source; previous 21 calculus review
keys are also separate. No release/remote branch/physical test or deployment.

Reproduce using earlier pinned source text download (not an interpreter):

```sh
backend/.venv/bin/python docs/question-bank/bulk_linear_span_review.py \
  --source-root /path/to/reviewed-source --output /path/to/new-review.json
```
