# M9 S5 — provider-neutral offline foundation only (not full S5)

The product's hosted provider/model, real credentials, actual paid inference, budgets, data terms and optional local endpoint remain **unselected/unapproved**. ADR-010 says no current model choice/live keys/paid inference approval; S0 describes proposed candidates, not a selected service. This patch implements only the independently separable fixture-first portion of the original S5 prompt. It neither creates a real hosted/local adapter nor makes an external request, reads credentials, configures an SDK, or incurs actual cost. Do not deploy/enable hosted flags based on these results. S4's fresh Linux seccomp/Landlock runtime check remains OPEN from the prior local acceptance. S6 teacher workspace, image/ink/real classroom data, provider choice/approval and real hosted/endpoint work still require separate steps.

## Trust and routing

* Existing authenticated room-owner/body-only/no-store/private-tab draft boundary. `interpret` for `word_problem` needs both existing CORE/HOSTED flags, a synthetic typed source, empty unresolved intent fields (no silently discarded confirmed variables/domain/units), and **explicit test injection** of an in-process `FixtureLanguageExecutor`. Production lifespan initializes the injection to `None`; no environment variable installs an adapter; merely turning HOSTED on returns unavailable. Real teacher/student/unknown origins and images/ink are rejected for this foundation. Explicit supported typed operations always use S2 directly; an already explicit formula submitted as prose is rejected with guidance to choose an explicit operation/domain instead of spending a fixture job guessing them. No provider SDK or extra frontend board action. No provider access to room IDs, identities, tool lists, secrets, board, links or external fetching. The neutral `LanguageInput` contains only selected synthetic problem and explicitly approved assumptions; even these are untrusted content.
* `ProviderProposal` is strict bounded JSON with proposed intent, candidate operation/variables/domain/units/expressions, exact original source spans, uncertainty with multiple distinct alternatives, missing details and suggested native visual *kind* only. Unknown fields (verified, tool calls, IDs, raw HTML), duplicate JSON keys, malformed/partial/non-finite or oversized bytes, invalid offsets in Unicode code points, duplicate readings, unsupported graph/math expressions and ungrounded numeric lexemes fail closed. Whole numeric tokens and exact signs are read from immutable original or explicit approved assumptions, not selected substrings or inferred numbers. Conservative spelling/notation supports bounded simple numbers/tens+ones; unsupported transformations/compound words can require teacher correction. Negative-only explicit quantities cannot silently become positive. Unit claims need source anchors; dimensional interpretation and assumptions remain subject to teacher confirmation. Same numeric source value and shape do NOT establish interpretation correctness; user must review, and S2/S3 later validate only an explicitly confirmed NEW typed question. No provider can authorize checked algebra, native/board placement, metadata/claims, or ordinary room writes.
* Output is distinct typed `language_review` on a synthetic fixture word-problem draft only: original stamped by server; proposed/clarification/unsupported/refusal/timeout/provider_failure/budget_exhausted, no claims/plot/verification, always `confirmation_required=true`, `manual_correction=true`. Ambiguity remains visible, not forced. Unsupported original prose preserved. S0 fixtures W01–W05 and ambiguous fraction grouping demonstrate proposed interpretations, missing quantities or units, explicit negative contradiction, and both readings of `1/2x`; no mathematical solution is asserted. S3 existing exact calculations stand separately. Python and generated TS strict wire plus cross-field validators exercise actual codepoint spans, including astral Unicode, status/candidate/usage consistency and no unsupported fields.

## Fixture scheduling and accounting

* In-process synthetic adapter protocol only, pinned fixture/test revision allowlist; no transport/client/API-specific or hosted configuration. At most two active jobs per instance; one pending owner+room in the existing draft store and executor; rolling ten admitted new requests per owner per 60 seconds across rooms with bounded 128-owner counters; no unbounded hidden queue. Idempotent same owner/tab request ID returns existing snapshot without another adapter call or quota hit; same ID changed content conflicts; wrong tab not found. Pending/cancel/retire and fresh owner/admission/lifecycle authorization at completion reuse the S1 store. Board actions, normal cursor/lesson state and independent exact typed work do not depend on fixture/provider availability. A teacher cancels their own pending language job before issuing another same-room assistance job, consistent with one active job.
* The in-process adapter provides a pure bounded artificial input estimate (includes approved assumptions); reject over-cap or invalid estimate before an adapter attempt, rate charge or budget reservation. Each adapter attempt reserves conservative worst-case input+output+image token cost in **artificial integer fixture units**, with typed source image cap zero and daily cap zero by default. Refuse before work if budget/capacity/rate/circuit is exhausted; actual separate adapter bookkeeping (not model proposal JSON) settles valid bounded synthetic usage, unknown/invalid/timeout charged full reserved units; actual paid cost exactly zero. Retried attempts reserve separately; explicit per-result attempts/retries/input/output/image tokens/unmetered attempt count/charged units. No real token estimator or price is asserted. UTC rollover never resets backward, outstanding reservations remain counted across midnight. This is isolated process-local fixture accounting, not a durable/global hard spending system for multiple deployed workers. A real provider transport must meter defensively, enforce streamed input/output caps and reconcile an authoritative global daily ledger under separately approved cost/pricing/data policy before enabling any paid inference.
* Maximum interactive request/deadline 20 seconds after admission (tests use narrower injectable policies). Cancel/retirement checked while awaiting; one retry only for explicitly transient synthetic failure and only before deadline/budget/circuit, honoring Retry-After or refusing if too long. Schema mismatch/refusal/invalid usage never retried. Circuit opens after bounded failures, cooldown and exactly one half-open probe; old-generation late success cannot close an opened breaker. A noncooperative test double can be timed out/retired immediately, while its actual slot remains accounted until it exits; no late result, no hidden extra call. Validation of bounded proposal bytes runs off the event loop; keep the task accounted until completion. Startup never creates fixture; shutdown closes an explicitly injected fixture, no shared or live service changes. Real hosted/local adapter cancellation/transport including network/resource limits remains separately unverified.

## Required next work (not completed here)

Original S5 requires one real hosted adapter behind explicit server-side configuration, optional local/open-weight endpoint adapter sharing schema and offline contracts, candidate comparison with identical synthetic inputs, separate honest unrun live evaluation reporting. Neither adapter is implemented/configured/selected here. No current provider availability, costs, licensing, privacy, retention or SDK claims. Provider/model, credentials, budget, actual API calls and real data policy require owner's explicit selection/authorization before work; no client SDK or hidden inference in board paths. Do not mark entire S5 accepted/S6 started from this offline foundation. The existing S4 Linux-native acceptance obligation stays open independently.

Synthetic verification uses `backend/tests/test_assistance_s5_fixture.py`, strict shared `backend/tests/fixtures/assistance-s5-language-fixtures.json` and `frontend/src/assistance/languageFixture.test.ts`. Test-only in-process injection allows real TestClient HTTP, actual ticket-based WebSocket peer/cursor, durable disposable lesson, logs, pending cancellation, expired/retired authority and normal typed route bypass checks without external inference or provider credentials.

## Owner decision: defer actual model/provider; neutral selection contract

Following the offline fixture foundation and provider comparison, the owner
explicitly asked to keep model/provider selection API-based and decide the
actual provider and model later. The revised local S5 engineering scope
therefore supplies a **provider-neutral server-only selection/transport
boundary**, not a hosted or local model implementation. Actual providers,
model download/benchmark, credentials, real prices/global durable spending
ledger, production configuration/availability, endpoint transport and
student/classroom data policy are owner-deferred. Do not silently substitute
one provider, trigger a fallback or claim original S5 real-adapter/live
benchmark acceptance. Native Linux S4 runtime remains OPEN independently.

* `language_models.LanguageModelIdentity` is the immutable exact triple
  `transport_id, model_id, revision`; bounded opaque labels (no URL, wildcard,
  traversals, or known moving revision aliases). A label asserts configuration
  identity only; future real adapter must establish actual immutable vendor
  revision or artifact digest. A server-owned `LanguageModelSelection` defaults
  disabled, selected=None, allowlist empty; explicit selected triple must match
  a frozen exact allowlist entry, not merely the model name or transport.
  Bounded strict `parse_language_selection` rejects unknown fields (including
  URL/credentials), duplicate keys, oversized/invalid JSON and unsafe values
  with a neutral message, never prints the supplied document. It does not
  read environment or files. There are no real provider/model defaults,
  client selectors, API-key fields, dynamic imports or generic endpoint.
* `SyntheticLanguageTransport` receives only approved immutable selection
  and detached existing `LanguageInput` (selected problem and explicitly
  approved assumptions). Bounded registry injected by trusted server-side
  test code; `bind_synthetic_transport` requires exact authorization and
  known transport, snapshots the chosen instance, cannot instantiate by
  unapproved identity alone, never discovers endpoints or auto-switches.
  Two arbitrary synthetic transport/model IDs prove the contract is
  configurable, not hardwired to a vendor; even a retry uses the same
  selected binding. No transport implementation has any external network,
  credentials, tool authority or model access. Existing fixed demo fixtures
  remain reproducible and may use only their explicitly pinned fixture
  revisions; arbitrary labels pass through the selected registry.
* `FixtureLanguageExecutor.for_synthetic_selection` binds once at explicit
  test initialization; existing admission, token-estimation, bounded
  budget, two-instance slots, one teacher-room active, per-minute limit,
  deadline/cancel/breaker and semantic validators remain identical. Selected
  identity appears only as a labelled deterministic synthetic fingerprint
  in teacher-private provenance, not a real model receipt and not raw
  server configuration. No selected ID emitted in ordinary logs or board/
  lesson/WS. Synthetic pending request is retired when explicit test
  runtime is replaced; prior result/call is never transferred to another
  model. No production live reconfiguration path exists. A future approved
  real deployment must quiesce old executor/reservations before switching
  any immutable binding and use globally enforced budget. No hot swap API.
* Startup still installs no language runtime. Even flags and arbitrary
  provider/model environment variables alone cannot enable synthetic or
  real evaluation. Only explicit test injection + both flags + synthetic
  typed origin + actual authorized owner/tab can reach the route; body
  model/provider/URL fields rejected by existing strict contract, actual
  teacher-authored/student/unknown and image/ink remain denied here.
  Ordinary board/lesson operations and exact supported typed math remain
  independent of any model config. No SDK, client code, migrations, shared
  service, endpoint, model download or actual inference added.
* Future comparison preparation is separate evidence, not model execution:
  43 frozen synthetic inputs/rubrics, 36 language reference shapes
  independently authored and validated by the canonical source/schema
  validators, six direct typed bypass and one oversized preflight never sent.
  Identical prompt/schema and blind review plan record interpretation/units/
  ambiguity/coverage/teacher confirmation separately from verified math,
  latency and memory/board responsiveness and real settled cost. No S13
  holdout reuse, no real model evaluation (owner explicitly deferred).
