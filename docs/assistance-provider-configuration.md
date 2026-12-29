# M9 follow-up: operator-owned provider declarations (not a live connection)

This isolated follow-up adds a strict provider-neutral backend declaration and **still does not connect an AI**. The server can declare both hosted and local modes, pin each exact transport/model/revision plus endpoint/address/credential-reference boundary, and record an operator-approved preferred mode. Status in the admitted owner's existing AI tools capabilities is redacted to declared/approved mode names and `not_connected`. Neither a JSON declaration, setting `ASSISTANCE_HOSTED=1`, nor choosing a preferred mode installs a real adapter. The older S5 synthetic fixture remains runnable only through explicitly trusted in-process testing. The separately approved visual/semantic server adapters below are not vendor-native connections and now require the shared durable accounting gate described in [provider accounting](assistance-provider-accounting.md). The ordinary frontend and every production assistance flag remain default-off.

## Configuration ownership and shape

The deployment operator may set the optional `ASSISTANCE_PROVIDER_CONFIG_JSON` to a bounded JSON document (default empty). No changes can be made by a classroom participant or teacher using the room. The operator may register one hosted and one local declaration; `mode` is `disabled`, `hosted`, or `local`, default `disabled`. A non-disabled mode must name an explicitly approved declaration. This is a server-owned preference, not runtime activation. Change approval and transport deployment later require separate review; switching modes does not cause fallback or automatic inference. No host key editor, endpoint editor, model chooser connected to real providers, or API key in emitted assets.

Example **inert local declaration** (illustrative model/transport/path only, not a selected model or service):

```json
{
  "mode": "disabled",
  "declarations": [{
    "mode": "local",
    "identity": {
      "transport_id": "example-local-transport",
      "model_id": "example-unselected-model",
      "revision": "example-artifact-1"
    },
    "endpoint": "http://127.0.0.1:11434/v1/interpret",
    "pinned_addresses": ["127.0.0.1"],
    "secret_ref": null,
    "operator_approved": false
  }]
}
```

Hosted declarations require a canonical HTTPS public DNS host and approved exact routable address pins, fixed path and server credential **reference name**. Local HTTP is permitted only on explicit canonical loopback `127.0.0.1` or `::1` with explicit port and exact address pin. A real separate machine or container-host private endpoint requires HTTPS, explicit port, exact approved private IPv4/ULA IPv6 addresses, and server credential reference. No link-local metadata, shared address space, multicast/unspecified, IPv4-mapped, IPv6 embedded translation destinations, public local paths, arbitrary user endpoint URL, URL userinfo/query/fragment/backslashes/encoded traversal, wildcard host, DNS discovery or implicit fallback. DNS/IP observations must match the validated pin subset and operator approval before future connection. A real transport must use those exact addresses, verify TLS name and certificate against the declared host, refuse redirects, and enforce outbound network policy; this foundation does not perform DNS or any actual connection and cannot prove live vendor revision or network pinning.

`secret_ref` is an identifier such as `MY_PROVIDER_SECRET_REF`, never a key/value. No credential is retrieved or resolved in this stage. Before a real transport, select the actual provider API or a local compatible endpoint with its exact published model/artifact and privacy terms, authenticate by server-owned secret manager, and integrate durable bounded metering and spending/resource policy across workers. The real transport must match the strict existing `LanguageInput`/`ProviderProposal` contract, timeouts, retries, cancellation, use only explicitly minimized reviewed sources, and return proposals for teacher review and independent math checking. No automatic OCR, handwriting recognition, natural language interpretation or actual provider responses are claimed. The AI hub's deterministic math, graph, visual/manual and smoothing/copy, practice and PDF workflows are separate. Practice supports linear/quadratic equations and bounded derivative families, not the whole calculus curriculum.

## Test boundaries

- Strict parser: duplicate/unknown/nonfinite/oversized config, immutable model revision, duplicate mode, operator approval, canonical endpoint/host/port/path, nonpublic or embedded address denial, local loopback/private TLS, invalid address pin subset, no config field/secret/endpoint leak.
- Offline mock binding: exact complete declaration fingerprint, both configurable modes, no alternate/fallback, wrong endpoint/model/approval rejection, forged object rejection, immutable trusted registry snapshot; unchanged S5 executor budget admission, bounded synthetic proposal, teacher confirmation and independent checked boundaries. Production startup never invokes this binding or installs any transport.
- Real owner-only capability status route: authenticated admitted teacher only; writer/viewer/outsider denied, private no-store response, no raw identifiers/address/ref, `language:false`; real word-problem route still fails closed even when old `ASSISTANCE_HOSTED` flag and declaration set. UI decoder rejects extra or falsely connected fields. No internet or model credentials used by tests.
- After operator chooses real provider/model/protocol, explicitly review live adapter transport, DNS-rebinding/redirect/certificate/egress proof, usage and privacy policy, signed/pinned model artifact/availability, synthetic accuracy and latency; only then separate approval to enable. This is not a provider integration acceptance.

## Safe deterministic local preview profile

For an explicitly requested isolated local preview, set frontend `VITE_INKPLOT_ASSISTANCE_UI=1` and backend `ASSISTANCE_CORE/EXACT/CHECKED/PLOT/RECHECK/PLACE/IMAGE/INK/TIDY/PRACTICE=1`, `ASSISTANCE_HOSTED=0`, no provider JSON, use a disposable synthetic SQLite database and new loopback-only ports. No production/main default changes, no Tailscale/public exposure, credentials or actual model call; terminate exact owned processes on expiry/stop. The separate preview launcher must remain dormant until the reviewed hub runtime and asset gates pass and the owner requests its bounded session.

## Explicit visual reader modes (later M9 implementation)

The original operator declarations above are still inert for prose/word
problems, model-assisted authoring and unsupported language features. Three
separate visual reading routes now exist, all default off and all requiring
explicit source-specific crop consent and teacher review.

1. **Local on this device (primary for remote InkPlot deployment).** Use
   the lightweight Python command from [local-companion/README.md](../local-companion/README.md)
   on the teacher's own machine, then pair in AI settings. No separate app,
   tray UI, installer, public bind or tunnel. Ollama remains private and its
   existing installed models are discovered locally. Optional macOS literal
   text extraction can work without an Ollama model. The classroom server
   cannot access a remote teacher's localhost. This route is the way to use
   the teacher's model when InkPlot is hosted somewhere else.
2. **Local on InkPlot server (developer/self-host only).** Optional when
   the operator has an already-running local-only Ollama reachable at the
   backend's own `127.0.0.1:11434` in the *same network namespace*. It never
   guesses a Docker mapping, starts a daemon, pulls a model, uses a cloud tag,
   probes private addresses, or changes any global Ollama config. An explicit
   readiness check in settings reports configured, ready, offline, not
   installed or ineligible. The teacher selects an approved ready model.
   The exact approved manifest digest and vision capability are rechecked
   through the trusted existing daemon before and after a reading. The
   daemon must itself be configured local-only by its owner. Unknown cloud
   state is not a proof of privacy; do not enable this mode on an untrusted
   daemon. No existing different loaded model is deliberately evicted.
3. **Hosted API (separately approved adapter).** Choose among the profiles
   approved by the server operator. No browser URL or credential input.
   The generic `inkplot-visual-v1` adapter contract is implemented and
   exercised with synthetic transports, but no specific commercial provider
   account, paid entitlement, API credential or vendor-native adapter has
   been selected/tested live. Selecting a configured profile does not imply
   connection success or authorize a transfer.

### Optional server-local Ollama configuration

Enable the existing AI UI, CORE/EXACT and IMAGE and/or INK, then set
`ASSISTANCE_SAME_HOST_OLLAMA=1` and provide a JSON document through
`ASSISTANCE_SAME_HOST_OLLAMA_CONFIG_JSON`. Example structure
(**replace placeholder digest with the exact reviewed locally installed manifest
digest**; this template is intentionally not runnable as-is):

```json
{
  "endpoint": "http://127.0.0.1:11434",
  "same_network_namespace_confirmed": true,
  "local_only_runtime_confirmed": true,
  "max_model_bytes": 3000000000,
  "profiles": [
    {
      "id": "approved_local_reader",
      "label": "Approved local model",
      "model_name": "your-installed-model:fixed-tag",
      "manifest_digest": "REPLACE_WITH_EXACT_64_HEX_DIGEST",
      "sources": ["image", "ink"]
    }
  ]
}
```

The existing runtime must genuinely be local-only and accessible from the
backend process, not merely from the user's laptop. When using Docker,
its loopback is normally the container namespace; use the primary
teacher-device companion for remote hosting rather than making Ollama
public or granting broad host access. The model's pin, resource availability
and currently loaded models must pass; an unavailable reader remains
offline and no startup/pull or automatic fallback occurs. Browser closure
cancels the request/result; already-submitted inference may run until the
existing daemon notices a disconnected client. InkPlot will never kill the
operator's daemon.

### Optional hosted profile configuration

Set `ASSISTANCE_HOSTED=1`, `ASSISTANCE_HOSTED_VISUAL=1`, CORE/EXACT and
IMAGE/INK, and configure `ASSISTANCE_HOSTED_VISUAL_CONFIG_JSON` on the
backend only. The following is a schema example with an intentionally
invalid placeholder IP; the exact approved HTTPS origin, fixed path, public
DNS answers and immutable provider model revision must be verified by the
operator before actual use.

```json
{
  "allowed_origins": ["https://your-approved-adapter.com"],
  "profiles": [{
    "id": "approved_hosted_reader",
    "label": "Approved hosted model",
    "protocol": "inkplot-visual-v1",
    "declaration": {
      "mode": "hosted",
      "operator_approved": true,
      "identity": {
        "transport_id": "approved_adapter",
        "model_id": "reviewed-model",
        "revision": "immutable-revision"
      },
      "endpoint": "https://your-approved-adapter.com/v1/read",
      "pinned_addresses": ["REPLACE_WITH_APPROVED_PUBLIC_IP"],
      "secret_ref": "OPERATOR_HOSTED_READER_KEY"
    },
    "sources": ["image", "ink"]
  }]
}
```

An approved profile with no exact `metering` contract and approved shared
accounting policy remains **unqualified**: no credential resolution or provider
request. Default hosted spend is zero and disabled. Existing visual and semantic
protocol envelopes gain only the exact versioned gateway accounting member
when an operator has separately reviewed the adapter; the gateway must enforce
maximum units and support exact bounded usage receipts. See
[provider accounting](assistance-provider-accounting.md) for the shared policy,
receipt and activation requirements. No real gateway, provider, model or currency
is selected by this work.

The secret reference identifies an operator-provisioned environment value
available only to the backend (never commit it, put it in frontend build
variables, send it in chat, include it in a profile label, or paste it into
teacher settings). The adapter is provider-neutral but not a magic wrapper
around arbitrary proprietary APIs; a chosen vendor must support the exact
contract or the operator must approve a compatible adapter. No actual
provider has been authorized by this implementation. The following describes
the exact network contract for that future adapter, not a live vendor call.

* POST only to the exact approved HTTPS origin and fixed path, public
  resolved addresses must all match explicit pins; connect directly to an
  approved numeric address, verify TLS SNI/hostname and CA, no redirects,
  no ambient proxy or alternate address retry. No model or credential
  fallback. A changed pin/DNS destination refuses.
* Server sends only JSON
  `{schema_version:1,model_id,revision,source,image_base64,task:"transcribe_one_mathematical_reading_no_solve"}`
  with the approved adapter bearer credential in the HTTPS header. Never
  forward a room ID, account details, source URL, board state, browser
  JWT, teacher text prompt or other metadata. The image is always
  metadata-free bounded static PNG (1 MiB, 1024×1024).
* Expected exact JSON response, no tools or extra fields:
  `{schema_version:1,model_id,revision,disposition:"review_required",notation:"2*x+3=7"}`
  or `{schema_version:1,model_id,revision,disposition:"manual_required",notation:""}`.
  Reply model/revision must match the approved declaration; no confidence
  field, generated answer, code or other output establishes mathematical
  truth. The teacher verifies the reading against the visible crop and
  the independent checker validates the mathematical operation separately.
* The backend retains the bounded process-local admission, body-stream and
  DNS/daemon guards as additional defenses. Real server-hosted and server-local
  reads now share a durable transactional owner-across-rooms/global rate and
  concurrency ledger, exact model/price binding, worst-case monetary reservation
  and no automatic retry. Unknown billing remains reserved across restarts.
  The process-local S5 fixture is test-only; provider account/gateway hard caps,
  exact unit tariffs and independent approval still must be verified before any
  actual vendor activation. Bounded response/deadlines remain; neither raw
  source/credential nor the private draft or provider usage packet enters the
  shared board or teacher browser as accounting data.

Selecting a reader or an "ask each time" preference never sends an image.
Each actual reading demands a new exact crop/redaction decision, then
mandatory editable transcription review. Only reviewed text goes to the
independent mathematical checker; the result stays private until separate
ordinary board placement is confirmed. Geometric stroke smoothing remains
lightweight/local, independent of all readers. A specialist handwriting
recognition package requires licensing, footprint and accuracy verification
before use; no automatic rewrite based on a general-model response.

Developer tests: `backend/.venv/bin/python -m pytest` in the backend for
hosted and server-local synthetic contract tests; `node e2e/r9-hosted-visual.mjs`
and `INKPLOT_SERVER_READER=same_host node e2e/r9-hosted-visual.mjs` exercise
the actual compiled teacher/student UI and isolated fixture backend.
No external provider network traffic or credentials are used by these tests.

### Explicit word-problem interpretation (single-expression scope)

`ASSISTANCE_WORD_PROBLEM=1` is a separate default-off feature, requiring CORE
and EXACT; it does **not** turn on the old offline S5 fixture route or make an
AI response a checked result. Enable the existing appropriate reader route
and, for hosted or server-local, an explicitly approved profile listing
`word_problem` among its sources. The existing visual-only protocol remains
unchanged. A hosted profile that supports word reading must explicitly declare
`"protocol":"inkplot-reading-v1"`; its same pinned HTTPS endpoint receives
only `schema_version, model_id, revision, source, text, task` where source is
`word_problem` and task is `extract_single_math_problem_no_solve`. The selected
operator-owned adapter must implement this contract, not an arbitrary vendor
API. It returns the exact pinned identity and a `proposal` object conforming
to the shared `backend/app/assistance/semantic_protocol.py` schema. The secret,
network, replay, rate, timeout, and capacity policy is the existing visual
runtime's shared policy (not a second independent rate bucket). No hosted
vendor, paid connection or real credential is selected by this implementation.

For a same-host profile, `word_problem` requires the existing local
completion capability on the configured exact installed model, not vision;
if a profile lists both, both capabilities must be available. For remotely
deployed InkPlot the preferred device route remains the explicitly paired
lightweight companion: its installed text-completion models are eligible
for word extraction, and image/ink still require vision or the separate
literal system OCR. The companion may not pull/start a remote model, use
the model's tools, or send its own data to the InkPlot service. This mode
uses a reviewed text-only request to fixed paired loopback and the result
stays in the tab until the teacher independently confirms the exact inputs.

The shared schema accepts at most one expression/equality (single-variable
solver, evaluator, simplifier, derivative, critical-point, or explicitly
requested native 2D graph) and a bounded explicit real domain/interval or
half-line/evaluation point. It refuses missing or ambiguous details,
unrepresented numeric quantities, fabricated or clipped source evidence,
answer-shaped isolated-variable proposals, and unrepresented discrete or
complex domains. It is deliberately conservative: implicit quantities,
many constraints and natural-language topics may need manual correction.
The evidence is verbatim source text, never proof of the interpretation.
A proposal does not include an answer, any graph points, a receipt or tool
calls. The teacher reviews the complete original, chooses the proposed
editable formula and parameters, then explicitly confirms a separate existing
exact interpretation/check. Domain and real-world assumptions, including
units, are not certified by the algebra checker. Only its independently
checked answer/native graph can be previewed and subsequently added to the
board through the ordinary separately confirmed placement path; graph and
answer are two transactions, never claimed atomic. Manually transcribed
image prose can be routed after explicit crop comparison and disposal;
this is not automatic word-problem OCR. No board/student contents, source
metadata, token or room IDs are part of the external model request.

The teacher can select "Ask each time" for word problems in AI settings.
Mode/model selection alone sends nothing. Editing the question resets
consent and any in-flight/private reading; changing provider, closing the
workspace, session changes or stale captured source retire the proposal. An unconfirmed reading also expires after five minutes.
No provider is automatically selected or called. A refusal, time limit or
unavailable model keeps the separate built-in formula path usable.
