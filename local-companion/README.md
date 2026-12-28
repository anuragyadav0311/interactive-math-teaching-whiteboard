# Device-local AI image and ink reading

This is an **optional** teacher-device companion, not an external API, a server-side
localhost proxy, a board synchronization service, or a trusted mathematical
solver. InkPlot's ordinary mathematics, graphing, manual image review,
stroke smoothing, and deterministic verified practice work with no model.
Hosted visual profiles now have a separately opt-in generic adapter contract,
verified only with synthetic transports; real provider selection, credential
and live benchmark remain pending. See [provider configuration](../docs/assistance-provider-configuration.md).

## Enable and connect

The deployment operator must explicitly enable the ordinary AI user interface
and the local reader, for example with these values in the existing approved
deployment configuration (no credentials):

```sh
VITE_INKPLOT_ASSISTANCE_UI=1
ASSISTANCE_CORE=1
ASSISTANCE_EXACT=1
ASSISTANCE_IMAGE=1
ASSISTANCE_INK=1
ASSISTANCE_LOCAL_COMPANION=1
```

Existing checked/plot/place flags remain independent. Rebuild the frontend if
necessary. The API only advertises the capability to the authorized live
owner. The explicit flag adds precisely `http://127.0.0.1:17643` to the
document's `connect-src`; it does not add a public origin, disable existing
hardening, or allow other localhost services. Builds with CSP meta enabled need
`VITE_INKPLOT_LOCAL_COMPANION=1` in addition to the AI UI build flag.

For a remotely hosted InkPlot classroom this teacher-device route is primary.
The optional self-host mode can use an existing backend-local Ollama only
when they truly share a network namespace; it cannot reach a remote teacher's
localhost. This helper is just a lightweight local command/process, not a
separate app or installer.

On the **teacher's own device**, from a trusted checked-out InkPlot source
directory, with Python 3.11+ and an existing Ollama installation:

```sh
python3 local-companion/inkplot_local_companion.py --origin 'https://YOUR-EXACT-INKPLOT-ORIGIN'
```

Use the exact website origin including any non-default port, no path. For
local development, an explicit `http://127.0.0.1:PORT` or `http://localhost:PORT`
origin is allowed. The existing local Ollama model directory defaults to
`~/.ollama/models`; override with `--models PATH` if needed. In particular a
local external SSD's model folder can be used in place, optionally with
`--runtime-dir /PATH/TO/LOCAL/SCRATCH`. No model is pulled, copied, downloaded
or sent elsewhere by the companion. There is no global service install.

Optional macOS literal text extraction uses the existing macOS Vision
framework and existing Swift developer toolchain. Add `--macos-text-reading`
to offer it alongside Ollama, or use `--macos-text-only` to avoid starting
Ollama entirely. The tiny helper is compiled into scratch and reads only
the exact PNG bytes through stdin. It is not a downloadable mathematical
OCR model and cannot reconstruct complex notation. Apple's official
[Vision text recognition documentation](https://developer.apple.com/documentation/vision/recognizing-text-in-images)
documents on-device processing. Synthetic evidence on this Mac shows simple
handwriting recognized correctly, but superscripts and fraction placement
were lost despite high OCR confidence. The companion refuses known ambiguous
adjacent letter/digit and multiple-line readings; other suggestions are
always unconfirmed and must be compared with the original crop.
No API key or Apple account is required for this reader.

Keep the Terminal running. In the authorized classroom owner view, open
**AI tools → AI settings → Local AI server**. Paste only the companion's
one-time local pairing code. Select a listed eligible vision model or the
separately labelled macOS text extraction reader. Choose **Ask each time**
for image or ink recognition as desired. Browser local-network permission
may be required for an HTTPS website; do not bypass browser security or
publish Ollama if permission is refused. This implementation is exercised
through a compiled Chrome browser with loopback development origin. A
public HTTPS-site permission flow and other platforms require separate
actual evidence.

## Review flow

Choose a private local image or an authorized selected classroom image /
ordinary ink. Crop and permanently mask unrelated details. On each request,
explicitly authorize the displayed prepared pixels and selected local reader.
The local reader accepts only bounded static, metadata-free PNG crops (1 MiB,
1024×1024 pixels), no board ID, account, cookies, room JWT, source URL or
other page contents. Nothing is sent automatically when selecting a model.
A proposal is **not a mathematical answer**: compare its notation with the
visible original crop, correct it if necessary, and confirm the reading.
Only this reviewed text goes to the existing mathematical checker after
choosing the operation and domain. Only a separate confirmed public
placement can add the checked answer or graph to the board. No stroke
is overwritten. Unreadable, unsupported or failed recognition falls back
to manual review.

The companion exposes only loopback `127.0.0.1:17643`, exact origin/Host,
bounded requests, one-shot code, an ephemeral 15-minute session token,
one active inference and explicit cancellation/revocation. Tokens are
held in private workspace memory, never browser storage, URLs, board
records or logs. Closing or invalidating the workspace revokes it; after
expiry or disconnect, stop/restart the companion to generate a new code.
Stop with Ctrl+C. The separate Ollama runtime is cloud-disabled, on fixed
loopback 11435, with no pull/generate/arbitrary destination paths, one
bounded loaded model and no persistence between requests. It checks the
locally installed manifest and selected blob digests before inference,
refuses cloud/remote models and observes actual resource limits.
The local machine and its installed Ollama executable/model files are
assumed trusted; loopback is not a security boundary against malicious
same-user native processes. Never bind these ports publicly or add a
tunnel or permissive CORS rule.

The default 3 GB eligible Ollama model limit is not a guarantee of available
RAM. Each request checks actual available memory plus model footprint and
interrupts on unsafe pressure or timeout. A refusal is not a reason to
increase resource limits on a constrained computer.

## Verification and limits

Run `cd local-companion && python3 -m unittest -v test_local_companion`.
The browser harness `node e2e/r9-local-companion.mjs` exercises the actual
compiled browser and exact HTTP companion using a clearly synthetic model;
`INKPLOT_LOCAL_NATIVE=1` runs the actual macOS reader instead, and
`INKPLOT_LOCAL_DISABLED=1` checks the independent default-off gate. No
real classroom data, provider key, hosted API or model download is used.

The Ollama transport supports installed vision models, not a particular
mandatory model. No dedicated equation OCR accuracy guarantee, automatic
handwriting correction, model-authoring or hosted inference is implied.
Those require independent recognition benchmarks, appropriate model
license/runtime and an operator decision. The existing deterministic
math/graph/practice pipeline is not replaced.

### Optional word problems with already installed text models

The deployment must explicitly enable `ASSISTANCE_WORD_PROBLEM` with the
existing local-companion route. Start the same lightweight command (no extra
app/install). Models can be eligible for exact text completion without vision.
Pair and choose an installed model in InkPlot, allow "Word problem
interpretation" to ask each time, type or review a cropped question's text,
and approve only that text. The companion requests one bounded unconfirmed
reading with the local model's structured-output schema. It sends no image
for this operation, no tool definitions, no model pull, and no classroom
or account data. The proposed formula, domain and goal must be compared and
accepted for editing; only the separate exact maths checker certifies
mathematics. The companion cannot certify semantic intent. Small text
models may refuse often; do not disable the refusal/grounding checks.

### Discovery lease boundary

Model-list discovery can wait on the local runtime. The companion
revalidates the exact paired lease and approved origin after discovery,
immediately before returning any model metadata. A disconnect,
expiry or replacement during a pending lookup must not emit that
result. The same browser still discards results from a retired workspace.
Tests use only a disposable loopback listener and a synthetic model list;
they never start real model inference.
