# Exact licensed source pack: wave equations, vector calculus and numerical methods

The 49-unit fixture and original receipts are data-only, with the following
separate source terms. All source texts, normalized adaptations, answer keys,
source locators and compiled exercise records belonging to each source ID are
identified by that ID. These source licenses are **not** a license change for
the separate software or data from the other authors. No author endorsement
is claimed. Preserve attribution, exact edition, original link and applicable
license when redistributing the adapted records.

| Source ID | Original exact author edition and rights | Source units / certified parts |
|---|---|---|
| `lebl-diffyqs-2026` | Jiří Lebl, *Notes on Diffy Qs: Differential Equations for Engineers*, ed. 6 v6.12, Dec. 11 2026, © 2008–2026. [Author source](https://www.jirka.org/diffyqs/), [exact PDF link](https://www.jirka.org/diffyqs/diffyqs.pdf), exact author source commit `27b9e725d757eb61dccb38dcb7e1a3cbe7250799`. Original dual license, this subset uses [CC BY-SA 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/), not noncommercial. | 18 / 23 |
| `chasnov-vector-2022` | Jeffrey Robert Chasnov, *Vector Calculus for Engineers*, HKUST author edition, © 2019–2022. [Exact author PDF](https://www.math.hkust.edu.hk/~machas/vector-calculus-for-engineers.pdf), SHA-256 `7621fcfcd730c2b06f549b6ef8b79d0864aeb229086da597204321a47666f82e`. [CC BY 3.0 Hong Kong](https://creativecommons.org/licenses/by/3.0/hk/). | 14 / 22 |
| `chasnov-numerical-2022` | Jeffrey Robert Chasnov, *Numerical Methods for Engineers*, HKUST author edition, © 2020–2022. [Exact author PDF](https://www.math.hkust.edu.hk/~machas/numerical-methods-for-engineers.pdf), SHA-256 `7e68e286bae0564e0dea3952e5ea04a2b982318d58f93faeb40923e714ddbeba`. [CC BY 3.0 Hong Kong](https://creativecommons.org/licenses/by/3.0/hk/). | 17 / 23 |

Changes: extracted the exact numbered authored exercises/explicit subparts,
normalized notation/instructions for standalone study, preserved source
conditions/parameters, produced and independently verified solution keys.
The original author PDF and full text have separate exact local review hashes;
only bounded source extracts (not the entire books) are redistributed here.
The fixture preserves the author source/answer text, original file/line or
lecture/printed-page and source evidence digest. No source excerpt is a
student/teacher upload, protected commercial textbook, external answer key or
model output. The Chasnov exercise provenance was reviewed, excluding any
indicated third-party adaptations. The original visual numerical source and
key (problem p.40 and answer p.173, PDF pp.47/180) confirmed the bars around
f''(r)/f'(r); layout extraction omitted those bars, not an author error.

`source-excerpts.json`: 107,091 bytes SHA-256
`7459d1bf666092bd2a2d3948d2ad6e349138665e6974310d4cbf45700cfc4cc1`.
Three original independent checked receipts (review-only, no runtime
activation) reproduce byte-identically against that fixture, offline:

- `next-engineering-wave-review.json` (23 parts, 11 authored keys):
  `fbc6b2efaa7e491dab113daf8cf4ef8702d62a93fe9d3ebfc28e19923b7c4e27`.
- `next-chasnov-vector-flux-review.json` (22 parts, 22 authored keys):
  `4f56450cd52c5552f404f584af7fc3ac58d8afebefbc846b48b9ad4e4d735d58`.
- `next-chasnov-numerical-review.json` (23 parts, 23 authored keys):
  `fe89f68d2b6793ebe39398c37b78a660d6f4f7f00b84151fcd72c9bed1021925`.

Run the independently replaying exact compiler on a new output path:

```sh
python docs/question-bank/build_engineering_wave_vector_numerical_pack.py --replay --out /new/regular/path.json
```

The three independent proof programs retain the mathematical computations,
including exact PDE/initial/boundary residuals, direct flux and differential
identities, recurrence, convergence order, quadrature and spline matrix
certificates. The portable copy swaps absolute local PDF/SQLite paths for a
bounded pinned source fixture, not the original computation. A portable
adapter naming conflict in the first replay was corrected; all three
subsequently reproduce the exact original byte-for-byte receipts. 68 wrong
key controls were refused in those original computations. No network access,
model or arbitrary source execution is required.

The compiler requires the three preceding exact pack hashes, all 722 existing
records and complete source identities. Initial source-unit comparison found
no exact source unit overlap; canonical operation/operands across the new
cohort are unique. A lexical nearest-neighbor pre-triage searched each source
task over all 722 preceding records and found no identical source unit;
highest-ranking candidates were reviewed (e.g. heat versus wave, gradient
versus conservative potential, numerical iteration versus convergence proof,
pipe velocity versus mass flux). Standalone presentation review further
distinguishes Lebl 4.7.101 versus 4.8.2 (same initial functions but different
speed/solution and requested method), no reused whole question; related
subparts have distinct mathematical targets. Runtime enforces unique IDs,
source-part locators/fingerprints, normalized full prompt content and all
presentation bounds. Teacher questions retain original proof premises when
the source states the identity to prove, and the answer carries the derivation.
Teacher key stays private; student worksheet contains only the attributed
question, not the private answer. The compiled pack is fixed and default-off;
activating the optional index is a separate decision, not an automatic effect
of review or build. Broader source curation remains unfinished.
