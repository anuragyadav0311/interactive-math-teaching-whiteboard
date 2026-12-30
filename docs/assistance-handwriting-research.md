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

## Independent specialist qualification — 2026-12-29

The original MathNote OCR selection still cannot be safely installed. Its
publicly inspected checkpoint-loading path is not a data-only verification
contract, and exact training/checkpoint rights and dependency footprint are
unresolved. No unsafe pickle loading or package installation was performed.

A separate candidate, [AbelNotes formula recognition](https://github.com/abelnotes/abelnotes/tree/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad),
has now been measured using only a fixed set of locally authored synthetic
pen strokes (not raster OCR, real teachers, students, classroom data, or a
general language model). The exact upstream commit above and
[model card](https://github.com/abelnotes/abelnotes/blob/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad/ml/MODEL_CARD.md)
and [model notice](https://github.com/abelnotes/abelnotes/blob/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad/assets/licenses/math_ink_NOTICE.txt)
identify the code license as AGPL-3.0 and weights as CC BY-SA 4.0 (separate
terms). The author's stated input provenance is HWRT symbols (ODbL 1.0),
MathWriting LaTeX labels only (CC BY-SA 4.0), author handwriting and lecture
notes with permission; noncommercial-only MathWriting ink and CROHME are
explicitly excluded by the model card. These are author-provided rights
statements, not an independent audit of every training sample.

Exact model: 7,909,632 bytes; SHA-256
088707f2bbaf0e39556e9c2b3cf56b2e6fb4f48c78e9868971a17dbdbe952fb2.
ABLM is a data-only tensor container. Independently checked header/version,
166 tensor ranges and shapes, all q8 scales/f16 values finite, no overlapping
ranges or unexpected payloads, 7,765,220 parameters (31,060,880 bytes widened
float32), 228 tokens. No pickle or dependency installation was needed.

The initial native-Dart sandbox failed closed before attempting any model
execution. The subsequently qualified existing Dart SDK compiler and Node
runtime used reviewed pure-Dart core source privately in a research directory,
six pinned implementation files with import-only substitutions for independent
minimal data shapes and a null native acceleration stub, no dependency hooks or
third-party executable. The compiled scratch JavaScript was 309,953 bytes.
The exact tested scope was a Node 26.7 permission-limited JS context inside
macOS OS-level network/write denial. Synthetic canaries independently proved
permitted exact file read, denied unrelated file read, write, child-process
launch and loopback network, no Node globals/dynamic code in the evaluated
context, and actual listener had no connection; a separate OS-only probe
proved write and loopback denial. Node's documented permission system alone
is not a security boundary for malicious code; this was an additional guard
for statically reviewed pure code, not a general untrusted code sandbox. CPU,
wall and peak RSS had explicit limits. No code/weights were added to the
InkPlot repository or product.

The 32 fixture/answer pairs were frozen before inference:
input SHA-256 bb29275b5a00439b916017e96ab00e405babc9498bc5b0cc404f11d7c0e965b2,
answer SHA-256 ecdf80357da1fe0f1e03d06d85b769e551f1cc8d31e3496e298d88b8ea4a67a5.
Labels were withheld from the recognizer. Exact scoring strips only whitespace,
left/right LaTeX sizing markers and braces of single alphanumeric exponents;
variable case, operands, operators and fractions remain exact.

| Synthetic scope | Exact result |
| --- | ---: |
| Calibration (excluded from held-out score) | 5/6 |
| Independent flat expressions | 7/8 |
| Independent superscripts | 6/8 |
| Independent fraction layout | 6/6 |
| **Independent held-out** | **19/22 (86.36%)** |
| Nonsense/out-of-distribution | 3/4 raw incorrect suggestions, 1 empty refusal |

The actual compiled CPU run finished 32 fixtures in 8.77 s, initial model
load 87 ms, held-out p50 244.5 ms/p95 356 ms (max 392 ms), sampled peak RSS
117,968 KiB (115.2 MiB, including runtime). The three held-out errors were
case confusions: handwritten lower-case y was rendered as upper-case Y.
At minimum token confidence >=0.80 there were 15 correct out of 16 accepted
diagnostic suggestions (one incorrect Y^3-7 with confidence 0.8662);
>=0.92 retained only 1/22 (correct), >=0.95 none. These thresholds are
descriptive, not a validated confidence calibration. The three noise
conditions produced mathematical-looking but meaningless labels at low
confidence (<0.45); they must not silently publish or replace any ink.
No real handwriting accuracy, natural-language recognition, handwriting
restyling, matrices, multiple formulas or physical browser/faculty acceptance
can be inferred from this small stylized corpus. The preexisting conservative
stroke smoothing measures geometry only; its RMSE is not comparable to
expression accuracy. Teacher review, original source retention and separate
verified equation creation remain compulsory.

### Integration rights and architecture, no activation

The repository at the verified baseline has no tracked project-root software
license; frontend/package.json declares private and no license. Dependency
notices (SymPy and mpmath) do not confer a license on InkPlot's own code.
Consequently do not embed, copy or distribute AbelNotes AGPL implementation as
part of InkPlot without the owners' explicit licensing review and approval.
For conveyed combined/derived work and modified software used over a network,
consult the [license](https://github.com/abelnotes/abelnotes/blob/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad/LICENSE)
(including sections 5 and 13) and qualified advice; adding a service boundary
alone does not automatically settle all combined-work obligations. Separately,
the model's [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
weight redistribution/adaptation requires its own attribution, license,
change disclosure and compatible share-alike treatment. No permission to
release either component has been inferred here.

Three technically distinct options:

1. Prefer an official separately licensed data-only portable model release and
   an independently permissive runtime. The official
   [training documentation](https://github.com/abelnotes/abelnotes/blob/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad/ml/README.md)
   describes the stroke representation, model and ABLM export. A clean-room
   developer should receive only factual format/architecture specification
   and independently establish math and tests. The proposed [interface and
   parity checklist](assistance-specialist-clean-room-spec.md) records known
   facts and important gaps; it is not a replacement implementation.
   A literal port or line-by-line translation is not an independent runtime.
   The upstream [ONNX exporter](https://github.com/abelnotes/abelnotes/blob/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad/ml/src/export_onnx.py)
   requires an original PyTorch checkpoint via torch.load; the pinned tree
   contains no official equivalent trained ONNX or SafeTensors artifact.
   A random-weights export would not qualify recognition. No exporter was run.
2. A genuinely standalone optional AGPL recognizer process could use the
   existing teacher-device local transport as a separately licensed tool, not
   a new desktop application. It would still require explicit owner approval,
   required source/license availability, local process security, private
   consent/session handling and independently verified data terms. No unsafe
   model fallback or remote teacher-device scanning.
3. A genuinely independent separately hosted AGPL review-only service could
   offer required corresponding source under its own terms, but adds hosted
   handwriting transmission, authorization/retention and resource costs.
   This is not preferred for the owner's local/privacy goal and cannot be
   activated without an explicit project/license/privacy decision.

No external contact, package/model installation, public release, paid call,
shared service, live inference or application flag change occurred. Keep
MathNote blocked pending safe artefact/rights, AbelNotes as promising but
unqualified for production, Apple Vision optional literal review and existing
safe smoothing/manual workflows available.

## P13 reversible handwriting mode and specialist protocol engineering (2026-12-30)

The owner's preference remains **MathNote OCR for math** and **Google ML Kit for language**. No new OCR model was installed, downloaded, enabled or selected automatically. Product offers an explicitly scoped **Read handwriting** action for complete unlocked selected ordinary pen strokes, and **Read handwriting photo** for a private local still image; general image/ink review remains. **Smooth strokes** remains deterministic local geometry only (not recognition), and **Typeset copy** is a separate teacher-reviewed action: private supported notation is safely rendered, an ordinary editable text copy is separately previewed/confirmed, and original ink remains. For actual native equation/answer/graph placement use the independent checked math tools and separate publication permission. No raw LaTeX/HTML from a provider is executed or rendered. The existing explicitly approved local/hosted crop readers may optionally return draft text when configured; they are not relabeled as qualified handwriting specialists. Without a reader, the original source and manual correction work offline.

### Selected vector boundary and exact private source binding

A separate v1 normalized **aspect-fit-1024** packet contains only each selected complete ordinary stroke's x/y points, in current scene order with separate pen-up boundaries. Translation and rotation use the actual native element geometry, common extent preserves aspect, integer quantization is deterministic; tiny marks within the selected group remain. Current scene order is not claimed to be historical pen timing; no per-point timestamps are available in these stored native objects, so do not infer them from optional third coordinates, updated times or pressure. No pressure, IDs, names, metadata, unrelated board strokes/images/shapes or graph content in vector packet. Reject no visible extent, mixed/locked/incomplete/missing/oversized/nonfinite geometry, protected objects and changed selection. Only in-tab preview uses this packet currently, no production vector network route. UI explicitly says specialist not connected and vector not sent. Exact cross-runtime canonical packet hash checked independently in TS and Python on the same original synthetic geometry `b0f0c59f309ecfb79b7e98e44e3367227928f7618d89bcb0d3684551c7ff1b85` (also rotated order/blank tests).

Independent private specialist codec lease uses actual owner/room/token-version authority, current tab, request and approved profile revision, exact source refs object id/version/versionNonce/source hash, ordered source digest and normalized packet digest, or exact sanitized PNG crop SHA. This is a separate bounded one-shot **test-only callable**, not an externally reachable endpoint. Explicit consent, five-minute expiry, cancellation, exact authority/current source recheck before request and response; stale/mismatched/deleted or canceled work consumed/refused, no automatic alternate vendor. No raw geometry or caller IDs in native vendor envelope. Existing browser crop workflow separately binds exact approved crop digest and current captured selected source, releases pixels after review and retires on source change/End/logout/expiry. Only the already-existing approved reader route can send metadata-free explicitly approved PNG. Rotation/redaction/source review preserved; no actual raw stroke network transfer. The delayed Typeset copy now retains the exact frozen teacher-reviewed ink rows all the way to copy preparation and existing backend exact source guard. A real red fixture proved old simple recapture accepted changed geometry with unchanged object version/nonce; safe new guard refuses, requires reselection/review rather than recapturing changed ink. No automatic reread, replacement, overwrite or new board writer.

### Offline specialist codecs, not configured providers

| Candidate and source | What the P13 engineering actually checks | Qualification HOLD |
|---|---|---|
| [MathNote OCR 0.2.1](https://pypi.org/project/mathnote-ocr/0.2.1/) / [author repository](https://github.com/YonatanNemtsov/mathnote-ocr) | Primary docs still list bundled 8.0 MB wheel and ~1.2M CPU parameters; normalized ordered strokes are compatible in principle. Preserve previous exact wheel/checkpoint and rights audit. | The published model path is not yet verified data-only; actual checkpoint/training rights and exact Torch/torchvision dependency footprint remain unresolved. No unsafe checkpoint load or new download, no claims of OCR accuracy. Approved <=1 GiB install/resource bound not demonstrated. |
| [Google ML Kit Digital Ink](https://developers.google.com/ml-kit/vision/digital-ink-recognition) | Official native mobile on-device language/stroke recognition; user preference preserved. | Android/iOS SDK, not portable desktop browser recognizer or equation-layout engine. Future native client only; no separate desktop app required. Current optional existing macOS Vision literal crop text is not formula OCR or a universal browser language solution. |
| [AbelNotes pinned model card](https://github.com/abelnotes/abelnotes/blob/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad/ml/MODEL_CARD.md) | Earlier separate synthetic qualification (19/22 disjoint, no actual user writing) and data-only artifact/AGPL plus weights licensing review remain in existing research. | Neither AGPL code nor weights are embedded, copied or activated; permissive runtime parity/license compatibility and human recognition accuracy separate. |
| [Mathpix stroke](https://docs.mathpix.com/reference/post-v3-strokes), [image](https://docs.mathpix.com/reference/post-v3-text) and [privacy](https://docs.mathpix.com/concepts/privacy) / [retention](https://docs.mathpix.com/concepts/data-retention) | Offline native request codec uses exact one-shot cropped PNG or identical normalized stroke arrays, `metadata.improve_mathpix:false`, never session/streaming, no arbitrary URL. Exact declared synthetic model version and bounded response/quality parsed, compare native one-expression text and LaTeX, low confidence/blank/crossed/mixed/multiple/units/malformed refused. | Official documentation states input/derived data not persisted for retrieval or QA with that flag; request/billing metadata still retained. Actual retention/deployment/region contract, endpoint pin/auth and prices/cap/preflight required; not verified in real account. No credential/request/cost here. |
| [MyScript REST 4.5](https://developer.myscript.com/docs/cloud/4.5/rest/new-api/) | Offline math stroke request with same original normalized x/y arrays, no `t`/`p`, explicit synthetic calibrated scale and one LaTeX response safely converted to literal review. Different vendor only under independently created explicit test lease. | Actual physical scale/mm calibration and exact immutable version/terms/retention, HMAC/app credential server-only and tariff/hard cap remain unapproved. No real inference; native response cannot prove actual model snapshot without approved evidence. |

The backend `handwriting_gateway.py` contains only bounded request/response codecs and one-shot source binding, no actual socket/listener/credential retrieval. Vendor-specific live pricing/usage, gateway replay and current authority/cancellation, rejection/unknown charges and privacy must fit P11's durable reservation contract before any approved deployment. User's preferred MathNote/ML Kit are not silently substituted by these alternative research codecs. No provider automatic switch and no transmission to both on one accepted source lease. Explicit simulated comparison uses the identical synthetic subset, not actual vendor output or OCR performance.

### Source review and exact typed copy

OCR presentation conversion only accepts bounded explicit safe structure: whole fraction parentheses (including raised fractions), grouped powers/negative exponents, simple identifier subscripts, square root extent, exact decimal literal and supported relation signs. Adjacent numeric whitespace, unbraced multi-character script extent, unmatched delimiters, arbitrary TeX macros/links/HTML, tables/arrays/crossed-out/units and unsupported root indices do not become trusted math; return manual/clarification rather than flatten. Source text and structured proposal show together; explicit per-symbol selection from original alternatives for 1/l, 0/O, y/Y and relation signs; unresolved alternatives cannot be approved just by clicking a manual button. Actual teacher edit or complete choices, and a separate exact comparison checkbox, required. For unchanged ambiguous source the teacher chooses “Keep” for that specific symbol. Other wording/check prompts distinguish sign/fraction bar, exponent/multiplication, decimals, units, grouping and radical extent, not vendor confidence guarantees. A safe generated local typeset preview is distinct from literal text; unsupported raw markup must be corrected before sending to checker/copy. Independent exact math still requires new reviewed mathematical revision and publication approval. Ordinary native original/Undo/Redo/export remain intact.

No model resources/large dependencies, new provider route, actual OCR/real handwriting or new UI design/theme. The existing offline literal review, geometry smoothing, explicit crop readers and manual correction paths remain. Actual specialist quality, latency, rights, cost and external faculty/physical hardware are separate HOLD gates under P14, not inferred from synthetic codecs or browser rendering.

### M9 completion audit — P03 notation and lifecycle correction

The current offline specialist codec parses bounded structural atoms rather than joining LaTeX characters or unbraced script fragments. It emits `pi*x` and `x_1*y` for an explicitly delimited `\pi x` and `x_{1}y`. An adjacent numeral after a constant, subscript, power or radical, a mixed numeral (including `2\frac{1}{3}`), hidden-brace adjacency, repeated ungrouped powers, malformed nesting or incomplete expressions require manual review. Exact decimal spelling, explicitly grouped signed/whole-fraction powers and `\frac{x_{1}-2}{\sqrt{y+3}}` remain supported. The separately guarded literal-text route and the hosted-neutral, server-local, standalone local and macOS literal-extraction response boundaries share a frozen plain-notation corpus; ambiguity never grants a checked result. The original proposal's marked code-point ranges remain visible even after an explicit teacher edit.

For Mathpix fixtures, both high-confidence native fields must normalize to the same complete structure and the exact declared version must match; additional unqualified reply metadata is refused rather than interpreted as complete coverage. This deliberately narrow synthetic reply shape is not an assertion about a live vendor's complete response schema: actual metadata, coverage/clipping evidence and allowed fields require independent P09 qualification. MyScript raw LaTeX has no embedded version, so the synthetic codec now additionally requires a matching trusted transport-version attestation; an actual immutable native version/transport has not been proven. A matching response remains an unconfirmed transcription, never automatic recognition accuracy or a proof.

Private ink captures now bind the actual reviewed geometry as well as the ordinary object IDs/stamps. A detected changed source, crop expiry, revoked reading destination, cancellation, or workspace retirement releases its private pixels/reading and cannot turn the previous source into a new confirmation. Smoothing and editable text copies still require separately previewed native positions with the original retained; text placement allows the original ink's stroke extent. The server rechecks repeat previews and retires an unconfirmed exact copy when the source/base is rejected or the owner's last admitted socket disconnects. An already accepted operation retains its ordinary idempotency receipt, not a second authoring authority. Same-account tab scope remains private; no new socket protocol or provider endpoint was enabled. Physical pen and handwriting quality, external data and vendor retention remain explicitly untested.
