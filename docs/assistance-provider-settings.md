# Private AI tools and provider settings

The optional admitted-owner AI inspector now has **Tools** and **AI settings**
tabs. Tools group the existing Solve & graph and Practice actions together,
with image/ink under Read & refine. Switching tabs preserves the current
private mathematical draft and its lifetime; it does not start a job, change a
classroom object, or grant a permission.

The settings view intentionally separates authority and preference:

* Only the server deployment operator can install an approved real adapter
  and configure `ASSISTANCE_PROVIDER_CONFIG_JSON`. Existing strict parsing,
  fixed endpoint and address pins, approval state and redacted capability
  decoding are unchanged. Hosted API and local private inference are supported
  declarations, not active transports. No arbitrary URL, model name,
  credential, API key, or secret-reference editor is offered to teachers.
* Teacher preference can be disabled, use operator preference, local, or hosted.
  A teacher's preference never overrides the operator-selected approved mode.
  Both declarations still mean **not connected**; no DNS, API, local inference,
  paid usage, or fallback occurs.
* Per-feature preference (word problems, private image reading, handwriting
  recognition and practice authoring) is “do not offer” or “ask each time (when
  connected).” Neither is consent to send anything. Every eventual model
  operation still needs explicit consent for exact data and destination, current
  authorization, a real transport, and independent verification. The current
  preference domain has no sending capability and cannot enable one.
* Preferences are non-secret React state in the open workspace. They are never
  transmitted, placed on the board, persisted to account or browser storage,
  or retained after the workspace closes. Closing, signing out, and room
  retirement retain existing protections. This avoids a false durable account
  setting before live-provider consent and storage are designed.

To complete a real connection, select an actual provider protocol and
verified model revision; approve its service/endpoint and secret reference
server-side; implement bounded and verified adapter transport, isolated
resource use, metering and privacy/cancellation rules; compare accuracy and
latency on authorized synthetic fixtures before a separate activation review.
No provider is selected, connected or billed here.

Verification: frontend provider preference tests and existing client, intent
and toolbar tests (35/35); actual compiled Chrome teacher/participant test
with inert approved hosted and local declarations (17/17), including
redacted status, teacher inability to override operator mode, no request
or storage side-effect, close/reopen reset, keyboard/role preservation and
390px controls. Local, synthetic, not deployment or real provider acceptance.

## Decision needed for real recognition connection (not enabled)

The teacher-facing interface must stay provider-neutral. The deployment
operator selects and pins an actual model/protocol after comparing its
authorized capabilities, costs, privacy and benchmark results. Candidate
choices based on official documentation (reviewed 2026-12-27):

1. **Local image-formula recognition first.** Pilot the smallest published
   [UniMERNet variant](https://github.com/opendatalab/UniMERNet), with
   [tiny model card](https://huggingface.co/wanderkid/unimernet_tiny)
   and exact artifact digest/license/revision reviewed before any download.
   It is a candidate for formula-image recognition, not a proven raw-stroke
   reader or language problem solver. The 8 GB Mac needs isolated measured
   RAM, latency, CPU, cancellation and concurrency limits; no default model
   installation or assumption that the model fits. Root may approve a
   bounded local synthetic benchmark after the artifact/license/storage
   decision. No classroom data leaves the deployment. A loopback provider
   can attach only when API and inference share the same host/network
   namespace (container loopback is not macOS host loopback); different
   nodes require explicitly pinned private authenticated TLS, not an
   arbitrary teacher URL.
2. **Hosted math OCR first.** Compare
   [Mathpix stroke](https://docs.mathpix.com/reference/post-v3-strokes)
   and [image](https://docs.mathpix.com/reference/post-v3-text) recognition,
   or [MyScript math digital ink](https://developer.myscript.com/docs/cloud/4.2/recognition-capabilities/recognizers/).
   A deployment owner selects a provider/account and verifies current
   retention/processing terms, region, quota/cost/budget and exact API
   protocol/version. Keep API credentials in approved server-side secret
   storage with a configured reference; never paste them into a teacher
   screen, chat or transcript. An adapter is bound to the exact approved
   public HTTPS hostname/path, approved DNS/address pins and original
   TLS identity, with no redirects or fallback. Initial tests use only
   synthetic inputs after owner approval, not classroom handwriting.
3. **Recommended comparison: local + one hosted specialist, activate neither
   until shown to pass.** Compare identical minimized formula-image fixtures
   on local and hosted candidates; separately benchmark actual raw stroke
   recognition on the hosted stroke route and the local image-conversion
   tradeoff. Same curated synthetic ground truth, accuracy/ambiguity,
   abstention, parser/readability, downstream checked mathematics,
   p50/p95 latency, peak RAM and actual authorized cost. Confirm the most
   accurate/appropriate mode per feature. The existing single approved
   operator mode is deliberate; if multiple specialist capabilities
   are later approved, extend the registry using per-feature pinned
   declarations and explicit consent rather than implicitly switching model.
   Owner must authorize the exact model acquisition or hosted calls and
   budget before this work can begin.

A formula OCR specialist does **not** automatically author sound practice
questions, solve arbitrary language problems or fix arbitrary handwriting.
Typed exact maths and the reviewed source-guided question families keep
working without any model. A future general text/math language provider
needs its own explicitly selected version/capability declaration, independent
verification of mathematical proposals, opt-in per feature, data minimization
and the same no-public-write boundary. The safe first handwriting improvement
is recognition → visible candidate typeset notation → teacher-confirmed
ordinary equation COPY; native non-destructive smoothing remains available.

Actual provider endpoint/model/credentials have not been configured,
inference has not been run, and paid or free quota/price is not assumed.

## Later M9 provider chooser implementation

The original declaration-only settings above were extended with three distinct
explicit visual reader choices (all default off):

- **Local on this device** (primary for a remotely hosted InkPlot): the
  existing lightweight command/process pairs to the teacher's own local
  Ollama models or optional macOS literal text extraction. No separate
  installable application.
- **Self-host · local server**: optional existing Ollama on the backend's
  own approved fixed loopback, only in the same network namespace. Explicit
  model check/readiness; never probes a remote teacher's localhost or
  automatically starts/downloads a model.
- **Hosted API**: server-approved profile, fixed HTTPS destination and
  immutable revision; separate explicit crop transfer. Generic adapter
  contract verified with synthetic fixtures only, no real provider
  credential, entitlement, or vendor-native live inference approved.

The selector, essential readiness, primary action and privacy consent are
visible; connection details, future features, model revision, setup and
advanced privacy remain accessible via keyboard-expandable summaries.
Selecting a profile or enabling “ask each time” does not send anything.
The source-specific crop is separately confirmed before any reader call,
and the teacher compares the unconfirmed transcription with the original
before mathematical checking. No automatic stroke replacement or public
sharing. See [configuration and actual protocol](assistance-provider-configuration.md).

## P11 shared accounting gate

The later provider-selection UI keeps the existing layout and exact model
choice separate from authority. A hosted profile without qualified metering
and operator-approved shared spending policy appears unselectable, not
connected; an otherwise qualified profile with unavailable shared accounting
is also unselectable. Configured still does not mean a real vendor is ready.
Any failed crop-reader attempt clears its source-specific consent; another
attempt needs a fresh explicit selection/confirmation, never automatic retry.
A stale profile after restart says reopen AI settings and select again, without
recovering private results or switching readers. Built-in exact mathematics,
manual reading and existing verified practice workflows remain available.
See [shared accounting and operating limits](assistance-provider-accounting.md).
No real provider, credential, model, invoice or currency choice was made.
