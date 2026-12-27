# Mathematics topic library and rights-checked references

The private practice dialog now includes a local topic browser and reference
bibliography. It is not a downloaded book corpus or an AI/RAG service.

## Implemented

- Twenty local catalogue topics across algebra/functions, calculus, linear
  algebra, proofs/discrete mathematics and probability/statistics. Nine are
  working generator mappings: the three independently checked existing
  families, each at all three designed tiers. Search titles, skill keywords
  and author/book metadata locally. Unsupported results explicitly say
  reference only; no arbitrary topic string is sent to a model or generator.
- Choosing a supported topic sets the actual existing family and difficulty;
  the teacher's selected examples remain intact and source review is reset.
  Nothing generates or is uploaded by choosing a topic. The current private
  request still contains only count, tier, known family names, seed and
  explicitly reviewed mathematical examples. The bibliography and search
  query never go into the request. A deliberate click opens fixed external
  publisher/author reference links with no referring classroom URL; there
  are no embedded pages, automatic downloads, or external content requests.
- Original deterministic exercises are constructed by the S11 implementation,
  using the exact known mathematical expressions and limited candidate
  attempts. Normalized signatures prevent duplicates/source copies *within
  a set*, and keys only exist after the independent S3 worker certifies each
  expression. This is not a guarantee of uniqueness across all separate
  sets: repeated seeds deliberately reproduce a set and equivalences may
  recur across sets. No copied book exercise, solution, page, image or
  wording is used.

## Designed difficulty rubric

| Family | Easy | Standard | Challenge |
| --- | --- | --- | --- |
| Linear equations | One inverse operation, integer values | Collect variables on both sides | Rational coefficients on both sides |
| Quadratic equations | Two distinct integer roots, monic | Nonmonic or repeated roots | Discriminant cases and bounded finite parameter checking |
| Derivatives | One nonconstant monomial | Polynomial combination of two nonconstant terms | Supported sine/cosine/exponential chain with polynomial inner function |

These levels reflect structural skill requirements, not empirical student
difficulty calibration. Existing engine rejections remain partial/unsupported
instead of creating unverified answer keys. Broader calculus, including
limits, integrals, sequences, differential equations and multivariable
calculus; systems, matrices, proofs and statistics are listed only as
reference/backlog topics until independent verification is implemented.

## Verified bibliography (metadata, no imported content)

Reviewed 2026-12-27 on author or publisher pages. Licenses can differ among
editions, years, ancillary material and rights owners; pin the particular
asset/edition and approval before content ingestion. An AIM-approved book
does not by itself carry a uniform redistribution license.

| Book | Author / edition | Current official rights evidence | Decision |
| --- | --- | --- | --- |
| [College Algebra 2e](https://openstax.org/books/college-algebra-2e/pages/preface) | Jay Abramson et al., 2021 edition, current web text | Current CC BY-NC-SA 4.0; [publisher's reuse policy](https://help.openstax.org/s/article/OpenStax-textbook-licensing-and-customization); [book-specific AI permission notice](https://openstax.org/books/college-algebra-2e/pages/1-key-equations) | Link/metadata only; no generative-AI ingestion without permission |
| [Calculus Vol. 1](https://openstax.org/books/calculus-volume-1/pages/preface), [Vol. 2](https://openstax.org/books/calculus-volume-2/pages/preface), [Vol. 3](https://openstax.org/books/calculus-volume-3/pages/preface) | Gilbert Strang and Edwin Herman et al., 2016 volumes, current web text | Current CC BY-NC-SA 4.0; publisher explicitly addresses prior written authorization for generative-AI ingestion | Link/metadata only; no book content |
| [Active Calculus Single Variable 2e](https://activecalculus.org/acs2e/) | Matthew Boelkins, 2025 | [Edition colophon](https://activecalculus.org/single/frontmatter-3.html) states CC BY-SA 4.0 | Potential licensable reference candidate; separate exact source, attribution/share-alike and intended-use review |
| [Linear Algebra](https://hefferon.net/linearalgebra/) | Jim Hefferon, author-hosted online edition; exact revision unpinned | [Author's license/source page](https://hefferon.net/source.html) offers GFDL or CC BY-SA 3.0 US | Potential candidate; pin exact revision and verify individual content rights |
| [Book of Proof](https://richardhammack.github.io/BookOfProof/) | Richard Hammack, third edition | Author page specifies CC BY-NC-ND 4.0 | Reference only; no adaptation or exercise derivation without permission |
| [Introductory Statistics 2e](https://openstax.org/books/introductory-statistics-2e/pages/preface) | OpenStax, second edition | Current web CC BY-NC-SA 4.0; earlier [publisher PDF notice](https://assets.openstax.org/oscms-prodcms/media/documents/Introductory_Statistics_2e_-_WEB.pdf#page=4) states CC BY 4.0 | Conflicting edition/version notices; link only until exact applicable rights are resolved |

The [AIM approved textbook list](https://textbooks.aimath.org/textbooks/approved-textbooks/)
is a useful discovery index, not a permission to copy all listed books.
No book archive, paid text, model training set, instructor manual or
copyrighted exercise bank is fetched, copied, indexed or embedded here.

## Safe expansion plan

1. Keep first-party structured mathematical problem families as fallback.
   Establish explicit topic/subskill/level prerequisites; measure meaningful
   improvements with fixed seeded cases, independent checks and teacher review.
2. If permitted licensed reference material is later approved, register an
   exact source edition, asset digest/license/rights and attribution, allowed
   scope and retrieval boundary. Reject unknown rights and external arbitrary
   URLs. No copyrighted exercise wording or answer-bank copying; use topic
   concepts, not verbatim questions or a distinctive exercise sequence.
3. Author original parameters, novel problem structures and solutions from
   skill specifications (or reviewed model proposals after actual AI
   authorization). Verify every generated expression and complete answer with
   independent mathematical logic; normalize and deduplicate structurally.
   Applying a different title/difficulty label is not a verifier.
4. Expand answer verification by discipline: rational/algebraic simplification,
   independent derivative and critical-point paths; antiderivative derivative
   check plus domain/constant handling and definite-value checks; limits and
   series with explicit assumptions; exact rational linear-algebra certificates;
   probability/statistical assumptions and arithmetic; proof/discrete
   correctness boundaries. Unsupported claims fail closed until each family
   passes its own acceptance.
5. Future model-assisted question authoring requires real provider, separate
   exact-data consent, rights policy, proposal schema, budget and independent
   checking. Never use provider text as a trusted answer or permit provider
   control of board actions. Add optional difficulty calibration and
   cross-set repeat avoidance only with separately reviewed storage/privacy
   design.

Verification: local TypeScript, five unit suites 17/17, actual compiled
S11 practice browser 22/22 with local search, reference-only integral
exclusion, real chain-rule selection, actual original linear generation
with five checked keys, no bibliography wire payload, private review/
regeneration/worksheet/End/locked-saved-board regression. Synthetic local
rooms only; not a full corpus, model evaluation or production release.
