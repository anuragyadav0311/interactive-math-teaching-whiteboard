# Private math assistance v1 — S1 contract and lifecycle

**Local engineering implementation, disabled by default.** S2 adds only
explicit typed exact preparation behind both CORE and EXACT. S3 adds
independently checked bounded typed algebra behind CHECKED as well. No
external provider, image decoder, practice generator or placement is connected. Do not expose Math assist in the ordinary board yet. Do not run
provider calls or enable these flags in a live classroom. S4–S13 remain separate
reviewed stages. See [S3 checked algebra and limitations](assistance-checked-s3.md). See [S2 exact preparation and process boundary](assistance-exact-s2.md). See [pipeline/S0](ai-pipeline.md) and [ADR-010](adr/010-verified-math-assistance.md).

## Private transport

All actions are authenticated POSTs to
`/rooms/{room_id}/assistance/v1/{action}`, using the existing bearer
session and canonical room ID or code. No source, result, tab scope, job or
client request ID in paths, query, correlation headers or web storage.
The current owner must also hold admitted membership; writer/highlighter
grants are insufficient. Anonymous/expired session 401, absent/outsider/
removed 404, admitted nonowner 403, ending/ended 409. Saved-lesson practice
is a separate later owner-only read workflow, never opening a closed room.

| Action | S1–S3 behavior when core is enabled |
| --- | --- |
| interpret | With EXACT off (default), 503 as S1. With CORE+EXACT enabled, only a supported explicitly typed synthetic/teacher-authored request admits an actual worker job. Poll status for `reading_ready`, clarification, unsupported, error or timeout; no checked result. |
| verify | Default 503; only CORE+EXACT+CHECKED admit a distinct, explicit typed verification of the actual confirmed same-tab reading and exact input revision. Graph construction and word interpretation remain later. |
| recheck | Strict target, original input revision and reason (reading/calculation/graph); 503. |
| status | Returns a real, currently authorized and unexpired private record, or indistinguishable 404. S2 exact admission only; no arbitrary job creation. |
| cancel | Retires the **actual** record's private result; idempotent cancelled state within its original TTL. Missing/wrong scope 404. |
| place | Only explicit graph, answer, or selected-step claim projection contract; 503. No board IDs/published objects or optimistic receipt. |

All six actions are unavailable to an authenticated host when core is off;
the initial normal authorization runs **before** that gate and the body is
not parsed. Enabled requests require JSON, no compressed body, no query,
maximum 32 KiB streamed (including chunked), five-second body delivery
deadline, strict UTF-8 and tagged schema (unknown fields, duplicate JSON
keys, nonfinite values and mismatched action rejected). Errors are fixed
codes/messages, never raw input, exception detail or attacker field names.
413 oversize, 415 content type/encoding, 408 read deadline, 422 malformed.
After the await for the request body, a fresh DB session revalidates bearer,
room, owner/admission and active lifecycle before lookup or any action.
All matched responses, including auth/errors, are private/no-store. Request
validation is deliberately explicit rather than automatic FastAPI body
loading; the private route is not exposed via interactive OpenAPI docs.

Illustrative synthetic input (not an enabled solve action):

```json
{
  "schema_version": 1,
  "kind": "interpret",
  "request_id": "synthetic_request_01",
  "tab_scope": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "input_revision": 1,
  "source": {
    "kind": "typed", "origin": "synthetic", "source_version": 1,
    "text": "x^2-5x+6=0"
  },
  "operation": "solve",
  "variables": ["x"],
  "domain": {"kind": "reals"},
  "assumptions": [],
  "units": []
}
```

The fixed scope above is a test example only. Actual workspace scope must
be generated with 256 bits of browser CSPRNG randomness, in memory per tab,
discarded on workspace/account/session/room transition; normal owner auth
remains required. A lookup sends the initiating request ID, server-generated
job ID, exact input revision and same tab scope **in its body**. A second tab
with the same bearer and known draft IDs cannot read/cancel without the
originating scope. This is isolation against incidental cross-tab exposure,
not a defense against a compromised browser or a deliberately shared secret.
Reload does not restore private drafts.

The Pydantic union and generated TypeScript wire types share one checked
schema; runtime TS guards independently validate strict objects, Unicode
lengths, ranges, IDs, variants, cross-field invariants and total bytes.
`frontend/src/assistance/client.ts` supplies explicit typed interpret and
verify/status/cancel transport via the existing authenticated/session-aborting
request helper, checks matching response identity and does not write any
storage. Nothing calls it automatically. Regenerate/check from backend:

```sh
python -m app.assistance.export_contracts
python -m app.assistance.export_contracts --check
```

Source kind: typed/native text/equation text (2,000 Unicode code points)
and individually bounded source references (object ID/version/digest);
normalized selected image crop or at most 32 distinct ink refs, **no image
bytes or file fetch in S1**. No source room identity or external URI from
client/model. S2 exact grammar and explicit real-domain preparation preserve units without interpreting them; actual
selected-object provenance and content/version verification is S6/S9. Domain
is explicit reals, real interval, real half-line, rectangular pair or unspecified (must
clarify, not infer); no implicit complex solve or float reconstruction.
All uncertain spans are Unicode code-point offsets into the original source.
A strict prototype reading has expressions, proposed intent, variables,
domain/units/assumptions and uncertain alternatives. It cannot author
verification, room identity, authorization, board IDs, tools/code/markup
or placement instructions. Free text is still untrusted and never evaluated
or rendered as markup.

A private response includes source kind/version, input revision, requested
operation, created/expiry timestamps and distinct outcome tags:
pending, reading_ready, clarification_needed, unsupported, timeout,
provider_failure, conflicting_checks, unresolved, error, cancelled, stale, exact_checked,
numerical_estimate, plot_only. Checked claims have stable IDs, check types,
typed exact value/set/relation/critical-point or numerical estimate with
nonnegative bound, exclusions/units, linked check receipts, checked
step references and a separate bounded 2D/3D plot proposal. Failed/stale/
cancelled/proposed outcomes cannot carry a checked result; exact status
cannot use a numeric or plot-only receipt. Claim/step/receipt links and
set/range invariants are structural checks, **not evidence of correct
mathematics/OCR, independent completeness or a validated graph**. Those
checks belong to S2–S4. No client/model can submit a result/receipt record.
Only trusted future execution may attach measured engine/grammar/model
version, elapsed time and usage; unavailable fields remain null, not false
evidence. No model or cost measurement was performed in S1.

## In-memory authority and resource bounds

- All original five server flags plus S2 EXACT default false: ASSISTANCE_CORE, ASSISTANCE_HOSTED,
  ASSISTANCE_IMAGE, ASSISTANCE_INK, ASSISTANCE_PRACTICE, ASSISTANCE_EXACT. Subflags are inert
  without core. CORE and EXACT must both be enabled for typed preparation;
  verified computation and placement remain unavailable. No provider module/SDK/request/key.
  Deploy-time env values apply only to the API process, default off in production Compose.
  No real config or deployment toggles were made.
- Process-local bounded store: max 128 records per instance, max 8
  records per owner/room, one pending per owner/room (also across tabs).
  At most 32 KiB serialized result each; do not evict a live job to admit
  another. These are starting policy bounds, not a measured production
  capacity claim. Internal admission only after true auth/flag/selected
  scope. Hosted/image/ink admission also refuses unknown/student origin by
  default; actual provenance/consent before processing is later work.
- Absolute 15-minute TTL from admission, no refresh on poll, replay or
  cancel. Each operation prunes expired/deactivated records. At configured
  core-enabled process startup the idle sweep runs every 30 seconds, so
  expired idle memory is removed within at most a sweep window; expired
  reads are immediately refused at TTL. All-off startup creates no sweep
  task; process shutdown clears state. Disabling core drops all records;
  disabling a modality/hosted flag retires associated records.
- Canonical owner+room+token version+request+hashed tab scope and random
  server job ID bind all lookups. Private request IDs are idempotent only
  for the same request in the same scope (a process-local keyed digest;
  no raw prompt or reusable plain hash kept). Different content conflicts
  409; cross-tab/room/missing job is 404. Pending job and result are not a
  reusable capability. Same ID after expiry receives a new random job,
  and old target cannot complete it.
- The internal future executor admission/finish interface is not a public
  success path. Before attaching a result it checks exact pending job,
  fresh bearer/owner/membership/lifecycle using a fresh DB session and
  original request credential, then flags and identity again under store
  lock. Credential is not stored. Cancel/expiry/kill switch/retirement
  reject late delivery; invalid/oversize completion becomes bounded
  terminal error, not permanent busy. Recheck/verify with a new ID
  supersedes the original immutable current draft, stale original cannot
  finish; a changed source requires a newer input revision. Actual
  selection change/client room navigation and solver-process termination
  belong to later S2/S6/S7; no job is launched by S1.
- Minimal one-way retirement on existing committed Clear, End/freeze
  (even cancel-End/reopen), room eviction/delete, saved lesson deletion
  and session revocation/logout boundaries. Empty-store fast path, no
  I/O/network, no changes to authorized board writes/permissions, private
  bytes never passed to the collaboration manager. Existing ordinary
  board operations, live-room deletion protection and End still work.
- No new DB table, migration, raw teacher prompt retention, image bytes,
  cache file, browser storage, WebSocket room event, lesson/room note,
  normal export/recovery field, credentials, telemetry or private
  draft log. Result/reading and provenance in volatile process memory
  only; cancellation clears result/provenance, stale/terminal ID and
  keyed fingerprint retained only until original TTL for idempotence.
  Optional retention not implemented. No changes to saved ordinary
  objects, and no automatic deletion of already shared objects.
- Existing Nginx safe log format uses route categories/status/server
  request IDs, not query/body; unchanged. Private API generates its own
  HTTP correlation ID, ignores caller-provided ID, sanitizes accidental
  query even through real Uvicorn access formatter without breaking its
  argument tuple. A fresh DB exposed a pre-existing programmatic Alembic
  `fileConfig` defect dropping the application's redacting handlers
  and INFO logging: actual log oracle failed (not treated as privacy
  success); new regression required preservation. Only programmatic
  migration opts out of resetting the caller's logging. Standalone
  Alembic CLI keeps its normal configuration/schema unchanged.

## Evidence and crosswalk

Before implementation: backend and frontend targeted tests were red at
missing module. Subsequent real loopback HTTP/WS canary initially failed the
nonvacuous request-log oracle twice; actual isolated fresh schema startup
then proved redacting handler/level replacement. Scoped fix passed the same
startup test and the unchanged real log/privacy oracle.

| S1 / S0 requirement | Local acceptance |
| --- | --- |
| Private strict contracts and failure statuses, no successful placeholders | Backend + generated TS shared positive/negative fixtures, fixed errors and body caps; actual status/cancel only on test-internally admitted trusted synthetic result. No admission endpoint. |
| L01 owner/admission, anon/writer/viewer/removed, expired session, ended placement boundary | Real auth/room REST and genuine owner/peer WS. Both flags configurations tested; actual held body → End/fresh auth rejects 409. |
| L03 cancel/Clear/End/reopen/delete/logout | Actual committed Clear and ACK, End/freeze and cancel-End, room and saved lesson deletion, logout and late result discard; source revision replacement tests. S2 worker cancellation/S6 UI further tests later. |
| L04 same-account different tab, cross-room, expiry/cap/idempotency | Real HTTP status/cancel and fake monotonic clock exact cap+900s; random new job ID; no stale completion. |
| Claim/receipt/proposal boundary | Independent backend/TS shape+cross-field fixtures. No actual checked mathematical answer produced. |
| Accidental sharing / private canary | In-process real API/WS status of trusted synthetic result; canary absent from actual lesson, peer frames, ordinary cursor and logs. Separate real loopback `node e2e/r9-s1-private-transport.mjs` all flags off and core enabled, nonvacuous application request log and exact previous lesson comparison, no private ID/source echo, no provider. |
| Default-off ordinary experience | No frontend integration/backdrop/graph/PDF changes; full existing backend and frontend checks, local unsharded browser/maths as documented in execution record. |
| Source metrics and flags | Explicit expiry/typed optional measured provenance; no provider traffic or metrics invented. Programmatic log redaction preserved on fresh/upgrade; CLI untouched. |

Final exact test receipts and candidate SHA are recorded in the execution
transcript, not inferred from the earlier M8 main CI. No remote AI branch
publication, new live provider, mathematical implementation (S2), user
classroom, physical Safari claim, public release or production migration.
