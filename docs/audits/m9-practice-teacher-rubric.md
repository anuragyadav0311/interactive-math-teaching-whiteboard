# M9 P09 — human teacher calibration rubric (not a completed pilot)

Deterministic checking, source review and browser acceptance are engineering
evidence. They do not establish pedagogical difficulty, usefulness or
similarity to a particular teacher's lesson. This is a separate proposed
human review, not an existing rating or teaching trial. Do not use student
names, class uploads or externally transmitted examples in this review.

## Selection protocol

- Use synthetic or teacher-authorized, de-identified example sets. Sample the
  currently supported 22 generated families across Easy, Standard and
  Challenge, and both generated worksheet sizes. Also sample the actual
  stored library separately; a stored author's problem is not a newly
  generated variant.
- Choose the target skill and intended learner prerequisites before revealing
  the candidate worksheet. Include topic-only, explicitly reviewed examples,
  one short/exhausted pool, one unsupported sample and one edited question.
- Blind the initial rater to claimed tier, source recipe and checked key.
  Solve the final printed questions independently, then reveal the exact
  private key. Use another teacher when feasible to resolve disagreements.
- Record family/tier, synthetic fixture ID or approved local example label,
  requested/verified item count and exact corpus/generator revision. Record
  the reviewer’s rating and correction separately; no automatic model
  grading or automatic acceptance of a mathematically disputed item.

## Rubric (per question, 1–5)

| Dimension | 1 | 3 | 5 |
|---|---|---|---|
| Skill and intended similarity | Unrelated skill or same answer by coincidence | Related skill, but different prerequisites or task | Same intended concept/operation, substantially new operands or context |
| Novelty / non-copy | Identical or trivially equivalent to a reviewed example/earlier item | Similar structure with limited fresh reasoning | Distinct task within the same skill; no rescaled duplicate or implicit template clone |
| Difficulty | Clearly far outside target or missing prerequisites | Plausibly adjacent tier; judgment needed | Appropriate challenge for intended tier and learner prerequisites |
| Clarity and completeness | Ambiguous or missing constraints; multiple incompatible readings | Usable after minor wording correction | Self-contained, precise notation, assumptions, domain and request |
| Worked-key usefulness | Wrong/unsupported, or cannot be independently solved as printed | Correct answer but pedagogical explanation could improve | Independently solved exact key and concise, appropriate explanation |
| Printable usability | Cropped/misnumbered, unreadable or answer leaks in student version | Legible but needs small spacing/notation correction | Correct question order, workable space, readable math, correct attribution and no answer leakage |

Record the teacher's actual solution and observed estimated minutes to solve,
then ask whether another prerequisite or representation would be required.
Mark any missing topics explicitly; do not interpret a satisfactory sample as
coverage of all engineering mathematics.

## Review decisions

- **Hard stop:** wrong/ambiguous mathematics, unverified key presented as checked,
  duplicated reviewed example or rescaling, lost stated bound/condition, source
  attribution missing when required, or a disclosed private key/comment/draft.
  Remove or correct and independently recheck; never fill an unavailable slot.
- **Revise:** any other dimension below 3 or inconsistent difficulty
  recommendations. Preserve the previous and corrected worksheet revisions.
- **Candidate suitable for teacher use:** all hard requirements pass, each
  question rates at least 3 on skill, difficulty, clarity and usability, and
  the teacher explicitly accepts that particular set. This is not a universal
  calibrated grade-level difficulty guarantee.

The teacher remains in control of preview, exact checked revisions and sharing.
Real educators/learners, broader difficulty labels and physical classroom
acceptance remain untested until separately authorized.
