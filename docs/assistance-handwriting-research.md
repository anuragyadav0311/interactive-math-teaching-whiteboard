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

## Later M9 decision: dedicated recognition, not a general-model pen tool

The teacher requested an existing lightweight specialist for ordinary handwriting.
Keep geometric stroke smoothing deterministic, incremental and private; never
load any model for every movement or silently replace teacher ink. A specialist
recognizer is an optional explicit read/preview of selected compatible strokes,
whereas a generative model is reserved for separately approved semantic
interpretation when it is needed. Current general local/hosted visual readers
are optional explicit reviewed-fallback routes, not the pen's default behavior.

| Candidate | Actual fit and evidence | Decision |
| --- | --- | --- |
| [MathNote OCR 0.2.1](https://pypi.org/project/mathnote-ocr/) | Strongest raw-coordinate candidate: 8.0 MB PyPI wheel, Apache-2.0 declared, bundled 1.2M-param CPU CNN/transformer/GNN, LaTeX and symbol boxes/alternatives/tree, incremental cache and correction. Wheel SHA256 `cc18d5c773cf8db80d3aad0abdae86025951ba4a4e098d5f03f0e19d045105a6`, trusted publishing commit `4adb1695744469328c23c65f1fd805c42aeddf7a`. Alpha; no independent exact-expression benchmark, demo larger unreleased model. Dependencies include Torch, torchvision, NumPy, Pillow, PyYAML and ziamath. | Prioritize a bounded future acceptance only after checkpoint/training-data rights, model loader and all exact compressed+unpacked dependency artifacts are verified. Existing standard Python3.11/3.12 and four targeted T7 project/cache environments have no Torch/torchvision/MathNote dist-info; no ready specialist was found. Mac package-host DNS unavailable, exact committed weights/training dirs not verifiable from the available official sources. Cannot establish the approved incremental ≤1 GiB install gate. No install or download. |
| [ink-on](https://github.com/kimseungdae/ink-on) | Browser Worker with 7.2 MB quantized CoMER ONNX + ONNX Runtime Web; accepts strokes but rasterizes them. Reported CROHME 2014 exact-expression accuracy 36.41%, ≤1 edit 53.25%. [CoMER upstream](https://github.com/Green-Wood/CoMER) archived, no visible license covering original weights; wrapper code Apache-2.0 is not proof of model rights. | Not suitable for automatic correction or redistribution without verified weight license. No download. |
| [MyScript SDK](https://developer.myscript.com/docs/) | Native/web math recognition offerings, commercial terms and authorized SDK/credentials required. | Evaluate only following explicit provider/license selection. No paid call or integration. |
| [Mathpix](https://docs.mathpix.com/reference/post-v3-strokes) | Hosted math strokes/images, exact source transfer and a paid provider/API budget decision. | No credentials or real calls. |
| Chrome native handwriting recognition / ML Kit Digital Ink | Chrome's native handwriting surface is platform-dependent (not a qualified Mac/Safari browser math engine); ML Kit supports native mobile text/gesture strokes, not a mathematical-layout engine. | Not a portable web formula recognizer. |
| Seshat / MathBrush | Seshat published GPLv3, older CROHME implementation and Linux qualification with Boost/Xerces; no Mac proof. MathBrush university iOS/iPad application, not a qualified redistributable browser engine. | Not immediate portable drop-ins. |

The actual macOS built-in Vision text reader is now a separate selectable
**literal text extraction (not math OCR)** in the approved local companion.
It requires no new model install. In a synthetic benchmark on this Mac,
inference peak RSS 50.2 MB, cold 49.90 s, warm 19–51 ms within the probe.
Simple handwritten `2x+3=7` was exact; the same confidence 1.0 applied to a
lost superscript (`x2 - 5x + 6 =0`) and a fraction incorrectly split over
three lines. Multiple-problem crop returned two lines. Thus confidence is
not a mathematical or layout guarantee. Known adjacent letter/digit or
multiple-line ambiguous results refuse to manual; a suggested single
line is still editable and unconfirmed.

Actual compiled browser passed the real macOS reader's synthetic crop →
literal draft → mandatory teacher confirmation/edit → independent checked
answer2 and private native graph (16 checks), with no crop to the classroom
backend/peer, no hosted connection and no original ink overwritten. Native
reading cold path may be slow; generic local Qwen vision inference was not
attempted when resource checks refused the actual 8 GB host headroom.
Teacher-device companion is the primary local option when InkPlot is
hosted elsewhere; optional same-host reader is for explicitly configured
developer/self-host setup only. The approved hosted visual adapter contract
and optional same-host bridge were exercised with synthetic reader
transports, not live provider/model inference. These do not complete
semantic handwriting recognition or automatic mathematical correction.

Next specialist gate: verify exact license/provenance and incremental size
before installing any candidate, test in isolated CPU runtime against
known synthetic digit/operator/negative, superscript, fraction, matrix,
multi-line, look-alike and out-of-distribution fixtures; measure structural
exactness, refusal, p50/p95 latency and peak memory. If a specialist fails
structural accuracy or resource limits, retain deterministic smoothing,
manual/optional literal reading and separate editable correction preview.
