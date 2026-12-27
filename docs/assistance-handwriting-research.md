# Handwriting correction: research and current scope

## Distinguish three different tasks

- **Geometric smoothing** cleans small interior pen deviations without trying
  to understand letters, formulas or handwriting style. InkPlot already
  supports local strength and native before/after preview, and the server
  recomputes an explicitly confirmed separate editable copy. The original is
  protected; a destructive in-place rewrite was previously rejected because
  it could corrupt later collaborators' resize and Undo geometry.
- **Recognition and typesetting** reads handwriting into a reviewable
  candidate text or mathematical expression. It is not a claim that a
  mathematical answer is correct. Existing selected-ink and cropped-image
  review supports manually entering a formula, previewing it, and explicitly
  confirming the interpretation. No real OCR/recognition provider is connected.
- **Semantic handwriting correction** would recognize a writer's intended
  notation then reproduce a cleaner handwritten form. That needs recognition
  accuracy, glyph/stroke generation or recognition-to-native typesetting,
  preservation of ambiguous geometry and review; it cannot be inferred from
  smoothing. The most practical next action for mathematical legibility is
  **Recognize & review → native typeset equation**, without replacing the
  original ink. Preserve smoothing as a separate local action for natural
  handwriting, and optionally investigate constrained shape snapping later.

## Candidate comparison from official documentation (2026-12-27)

| Candidate | Input/output and deployment | What to test before selection |
| --- | --- | --- |
| [MyScript Cloud math recognizers](https://developer.myscript.com/docs/cloud/4.2/recognition-capabilities/recognizers/) | Hosted recognizer for digital ink; math mode can return LaTeX, separate shape/text recognizers support different use cases. [Export formats](https://developer.myscript.com/docs/cloud/4.2/interactivity-integration/import-and-export-formats/) include math representation formats. | Good stylus path to compare. Review vendor terms, data retention, cost, exact authenticated endpoint and confidence/ambiguity. No assumption of consumer account access. |
| [Mathpix stroke processing](https://docs.mathpix.com/reference/post-v3-strokes) / [image processing](https://docs.mathpix.com/reference/post-v3-text) | Hosted APIs for captured stroke coordinates or formula image; can return math notation. Stroke request cap is 512 KB per official docs. | Compare raw vector and minimized image results on identical synthetic expressions. Configure server-only credential, retention, budget, permitted pinned endpoint and exact consent. No keys, requests, or charges here. |
| [Google ML Kit Digital Ink](https://developers.google.com/ml-kit/vision/digital-ink-recognition) | Offline device-side stroke recognition for Android/iOS, not a direct browser backend mathematical-structure recognizer. | May help a future native mobile handwriting input, not immediate web math recognition. Test nested equations/fractions independently; do not equate text recognition with equation parsing. |
| [pix2tex / LaTeX-OCR](https://github.com/lukas-blecher/LaTeX-OCR) | Local image-to-formula OCR. [Code license](https://github.com/lukas-blecher/LaTeX-OCR/blob/main/LICENSE) is MIT; [release notes](https://github.com/lukas-blecher/LaTeX-OCR/releases) describe CC BY-NC-SA model weights trained on arXiv data. | Formula images, not raw digital ink; confirm exact artifact/weight/data terms (especially commercial rights), handwritten accuracy and local resource use. No download. |
| [UniMERNet](https://github.com/opendatalab/UniMERNet) | Local image-to-LaTeX model that reports evaluating printed and handwritten expressions. Repository Apache-2.0; [tiny model card](https://huggingface.co/wanderkid/unimernet_tiny) declares Apache-2.0. Official repo lists tiny/small/base checkpoints at roughly 441 MB/773 MB/1.3 GB. | Promising local candidate for cropped formulas, but exact artifact licensing and independent handwriting accuracy, M2/8 GB memory, latency, and safe process isolation still need actual verification. No weights downloaded. |

Recommendation for an approved later comparison: test one stroke-native
math recognizer (MyScript or Mathpix) and one small local formula-image
recognizer, using the same curated synthetic/authorized writing fixtures.
Candidate documentation is not our benchmark or a final provider choice.
The current provider settings are preference/status only and cannot activate
either service.

## Lightweight measured synthetic geometry (no OCR)

`inkGeometryBenchmark.test.ts` uses four deterministic noisy 2D paths against
known intended analytical trajectories (plateau, sine, arc, diagonal).
Root-mean-square coordinate error compares the original with current
conservative smoothing at strength 100. This is geometry only, not letters
or recognition.

| Path | Original RMSE | Smoothed RMSE | Relative change |
| --- | ---: | ---: | ---: |
| Plateau | 0.942809 | 0.839861 | 10.92% lower |
| Sine | 0.884969 | 0.851950 | 3.73% lower |
| Arc | 0.884969 | 0.882681 | 0.26% lower |
| Diagonal | 0.884969 | 0.884977 | 0.00089% higher |

Smoothing is intentionally conservative and not guaranteed to improve every
path. Every fixture retains endpoints, point count and original input.
Separate tiny-dot, narrow-bar, small-superscript and sharp-turn controls
produce no changes. Existing actual browser tests establish copy preview,
source protection, separate confirmation, privacy, Undo/Redo, reconnect and
ordinary PDF export. This demonstrates why the current geometric mode alone
cannot solve poor legibility or miswritten letters.

Frontend 4 focused suites, 10/10 tests passed. No model calls, credentials,
artifact/dataset downloads, real student writing, or recognition claims.

## Proposed actual recognition acceptance (requires separate approval)

Use a fixed versioned corpus of synthetic and explicitly authorized strokes
and images; separate handwritten, printed, skewed, partially obscured and
adversarially ambiguous samples. Include decimal/thousands ambiguity,
minus versus fraction bars, x versus multiplication, exponent/subscript
position, radicals, Greek letters, nested fractions, integral bounds and
multiple expressions. Preserve raw pointer order/coordinates only when the
owner explicitly selects compatible strokes; never send full board,
participant information, pressure/timing when unneeded, or undisclosed
images. For image models, crop, redact and minimally encode; release pixels
after review. Test image and raw-stroke routes separately.

Compare exact normalized notation (not only character similarity), ambiguous
span alternatives, abstentions, parseability, verified downstream mathematical
claims and error types. Record accuracy by sample class, false confident
readings, p50/p95 latency, peak memory, CPU, cancellation and actual cost/usage.
No unchecked proposal may enter the classroom or checker as a confirmed
reading. Automatic recognition is **candidate** generation; the teacher
still checks original vs typeset reading, confirms, and inserts a separate
ordinary equation/answer if valid. Unsupported or low confidence paths keep
manual input working. The existing S9 manual review and synthetic proposal
tests are safe fixture gates, not measurements of candidate providers.

## Suggested next AI capabilities (prioritized)

1. Actual reviewable math image/ink recognition with provider-neutral
   adapter and explicit consent.
2. Natural-language math problem interpretation with assumptions and a
   verified typed reading, then existing exact solve/graph and guided board
   insertion.
3. Broader independently verified question families and later rights-cleared
   reference retrieval; teacher-controlled difficulty, originality and hints.
4. Private explanations/checking of student reasoning with explicit source
   selection and uncertainty labels, not autonomous grading or public edits.
5. Optional native geometry suggestions (axes, circles, shapes) in a private
   preview; no automatic background overwrites or inferred identity.

These are recommendations, not implemented model features. Source pinning,
authorization, storage/privacy, independent mathematical evidence and
physical resource acceptance precede any actual live activation.

Backend provider/correction/corpus cross-check: initial combined run 55/56
passed; one unchanged S9 exact `power` case timed out under concurrent work.
The same isolated test then passed (1/1); exact combined rerun passed 56/56
in 14.17 s, one existing Starlette/httpx deprecation warning. No solver
limit, timeout or test expectation was changed.
