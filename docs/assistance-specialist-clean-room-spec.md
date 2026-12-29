# Optional specialist recognizer — factual clean-room research contract

This is a specification for future independent research, not an implementation,
a license opinion or authorization to bundle a third-party recognizer. No
AGPL source excerpts, third-party code, model bytes or training data are
included. Reference: the [pinned model card](https://github.com/abelnotes/abelnotes/blob/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad/ml/MODEL_CARD.md)
and [official training documentation](https://github.com/abelnotes/abelnotes/blob/c243be4ebd4dabf12bab3e7741efd2d26f19f4ad/ml/README.md).

## Known, public factual model interface

- Inputs are one explicitly selected formula's ordered vector pen paths
  (finite x/y points, independent stroke boundaries). Not arbitrary pixels,
  prose, a whole board, or a model's free-text instructions.
- Official docs identify height normalization and arc-length resampling into
  six point channels (position, positional change, stroke boundaries). Exact
  numeric semantics, tolerances and reference examples must be documented or
  independently produced before cross-runtime parity can be claimed.
- Model is an encoder-decoder transformer, convolutional stem downsampling
  4, 4 encoder and 4 decoder layers, 256 model width, 8 heads, feedforward
  width 1024, 228 vocabulary items, maximum target length 192. The published
  data header specifies these sizes, token IDs and numeric tensor metadata.
  Greedy token decoding with cached previous states is described publicly.
- Pinned ABLM weights at c243be4ebd4dabf12bab3e7741efd2d26f19f4ad, SHA-256
  088707f2bbaf0e39556e9c2b3cf56b2e6fb4f48c78e9868971a17dbdbe952fb2,
  7,909,632 bytes. Artifact independently verified as non-executable version
  1 container: fixed magic/version/JSON-header-length prefix; JSON describes
  kind, model configuration, vocabulary and special IDs, and tensors by
  name, dimensions, storage representation, position and byte extent.
  Numeric tensors are q8 int8 with per-axis float32 scale or IEEE f16.
  Validate metadata uniqueness, expected model hash, shapes, expansion budget,
  range/alignment/no overlap and finite numeric values before allocation.
- Important unknowns: formal on-disk format contract including axis scale
  layout and tensor naming/weight tying; convolution padding/bias semantics,
  positional encoding, layer ordering, normalization epsilon, attention scaling,
  activations, tokenization and grammar constraints, termination and rendering
  treatment. Header and high-level docs are not a complete normative
  inference specification. Resolve via a publicly documented specification,
  author-provided portable graph/reference vectors or independent mathematical
  design and exact reference parity. Do not derive a permissive implementation
  by copying/translation of AGPL runtime source.
- There is no trained equivalent ONNX/SafeTensors asset in the pinned
  published tree. Published ONNX export is from PyTorch checkpoints, not an
  independently approved ABLM conversion; no checkpoint is qualified or
  available there. A smoke test with random weights is not model qualification.

## InkPlot-side contract if ever approved

The existing private, owner-only selection/review and provider-neutral local
transport stay unchanged. Use an optional teacher-device lightweight
recognizer process or dedicated bounded Worker, never a forced new app, remote
device discovery, anonymous service or shared runtime state. Request contains
only the selected normalized/finite bounded strokes, exact fresh request/input
revision and no other room/user identity or data. Response contains a single
unconfirmed literal math suggestion, bounded token/reading metadata, optional
uncertainty, explicit model/version and status. Refuse empty, mixed/multi-formula,
nonfinite, oversized, malformed or unsupported input; reject stale, revoked or
mismatched origin/session/request output. Use exact fixed endpoint if local
paired transport; avoid arbitrary URLs and external upload. No provider/model
cost or network egress by default. The stroke selection/source stays unchanged;
teacher edits and confirms the reading before independent exact checker, then
separately previews/approves native equation or graph placement. Confidence
never confers mathematical certainty. The geometry-only smoothing tool remains
separate.

## Required independent acceptance

A later clean-room developer must not copy or port the upstream AGPL source;
they receive only public model facts, independently defined numerical tests and
the approved data-only artifact. Before product consideration: (1) exact
static tensor/header/dependency/runtime review and legal/licensing decision,
(2) independent feature parity on bounded hand-certified strokes, (3) tensor
operation/encoder/decoder token/logit parity against authorized reference
vectors, exact result and abstention parity on frozen synthetic holdout,
(4) broader held-out consented writing incl multiple writers, ambiguous case,
negatives, radicals, fractions, nested superscripts, matrices, mixed/multiple
formula rejection and OOD, confidence/error/coverage/latency/peak-memory
measurements on approved devices, (5) real supported browser/teacher-device
and actual UI privacy/role/cancellation/original retention/explicit approval,
faculty acceptance and default-off negative path.

The model is separately CC BY-SA 4.0, requiring applicable attribution, source
and license links, modification disclosure, and compatible share-alike for
distributed adapted weights. AGPL code and its corresponding-source obligations
must not be confused with weight terms or satisfied solely by using a network
boundary. Owner/project license review must precede any distribution or service.
Existing small synthetic score 19/22 (one wrong at minimum confidence 0.866)
is not an acceptance gate. No higher model or hosted service is being activated.
