# Verified math assistance — M9 design and acceptance contract

**Status: S0 design accepted; S1 private contracts/lifecycle, S2 isolated
exact preparation and S3 bounded checked typed algebra implemented locally;
all flags off.** Local branch `ai-math-assistance`; M8 engineering
base `0d4f129537a2a1b1e84d91d148578306ead257fe`, exact hosted CI #125
(51462224978) all eight jobs passed, including actual Nginx/PostgreSQL proxy
and both ordinary browser gates. This resolves the historical #123 restart
and #124 image/watchdog holds. Owner deferred the newest physical installed
Safari/trackpad retest; not certified by managed WebKit. S0 commit b4720cfa
preserved by normal merge b36624e of the verified base. Main remains
unchanged by M9. See [S1 transport and privacy contract](assistance-v1.md).
See [S2 exact preparation](assistance-exact-s2.md) and [S3 checked algebra](assistance-checked-s3.md).
No live provider, ordinary UI activation, placement or release approval.

## 1. Authority, requirements and scope

Sources: the owner's December 22 expanded M9 request in *Review Project Roadmap
Progress*, *InkPlot-M9-Playbook.md* (standing instructions and S0–S13),
*InkPlot-M8-Audit.md* (notably A11), and the actual
[roadmap](../interactive-math-whiteboard-master-roadmap-v2.md), current
[feature inventory](current-feature-inventory.md), [classroom UI](classroom-ui.md),
[graphs](graphs.md), [3D views](graph3d-views.md), [lessons](lessons.md),
[WebSocket events](websocket-events.md) and [security](security.md). The
original M8 reports are historical evidence, not a mathematical oracle.

M9 corresponds to roadmap **Phase 7 (symbolic math)** and **Phase 8
(interpretation and reviewed answers)**, not the separate numbered Phase 9
(teaching workflow). Roadmap **ADR-006** governs safe math; roadmap **ADR-007**
governs AI as interpreter. The repository also has implementation ADR-007 for
2D rendering and ADR-008 for 3D rendering; neither is superseded. The durable
lesson ADR is numbered 009 in the roadmap. [ADR-010](adr/010-verified-math-assistance.md)
adds, rather than replaces, these decisions.

The purpose is not a free-form homework chatbot. In the actual collaborative
classroom, a host selects native text, an equation, an explicitly scoped image/crop,
or compatible selected ordinary pen ink and chooses **Math assist**. No selection
opens an empty private composer. The single existing contextual inspector is
reused. The source and an editable, typeset reading are shown before calculation;
a photo or uncertain reading always requires confirmation. The teacher may select
Solve, Create graph, or Solve & graph, and correct either before or after checking.
The same engine, editing handles, graph cards, sharing model, drag, keyboard,
themes, PDF and save system remain. There is no permanent chat sidebar, second
toolbar, separate graph engine, camera capture, automatic screenshot/scan of the
room, or automatic generation on opening a classroom. Keep Google Meet separate.
Keep Chalkfold and the four exact backdrop blobs from `711f538`: GradientASCII.css
6e42b55a573919ba3ac77cf3fca0b6010560494b; GradientASCII.tsx
1bfc9b3c338fd9482d38b98b3663859072ac0161; PageBackdrop.css
3a57e9bbbfe691ae8e595a1f3ddd4a06da5b753a; PageBackdrop.tsx
e1507ae1a7670defe16120822dba7190a2e38f98. Do not modify the board background or
approved product pages. Owner-approved prior work, admission, independent
write/highlight grants, cursors, collaboration, native and graph annotations,
lesson export and recovery are regression gates whether AI is enabled or not.

Extensions explicitly requested by the owner: (a) selected image/ink transcription
and correction; (b) local content-free smoothing distinct from recognition, with
original retained; (c) similar verified practice questions, 5 or 10 by difficulty,
separate student and teacher key PDFs. Original MVP deferred handwriting OCR;
extensions are independently gated and later work, not prerequisites of typed math.

## 2. Actual source seams (read at M8 base)

| Existing owner of responsibility | Evidence at the base | Planned integration, not present today |
|---|---|---|
| Safe parsing | `backend/app/graphs/grammar.py`, `parser.py::parse_expression` saves source and numeral lexemes; the current AST stores floating numerals. `frontend/src/graph/expr.ts::parseExpression` likewise uses Number and saves numeralLexemes. `frontend/src/graph/orientation.ts` chooses independent variable. `graphs/router.py::validate_graph_expression` parses and rate limits. | Lossless original token spans and exact rational construction shared semantics in S2, not reconstruction from floats. Separate equality sides. Preserve original and original domain before transformation. Existing graph floats remain appropriate for drawing, not symbolic certification. Reject unsupported conversion visibly. |
| Display equations | `backend/app/equations/router.py::validate_latex_expression` normalizes, checks length/brackets/forbidden commands; `frontend/src/components/Equation/{EquationEditor,EquationRenderer,EquationBoardLayer}.tsx` use MathLive/KaTeX; `services/equations.ts` is the existing call. | **LaTeX validation is not mathematical validation.** A well-formed or rendered equation can be false or outside grammar. Use supported typed notation adapter and round-trip reading then validate exact AST. Use equation editor/renderer for ordinary approved objects only. |
| 2D plot | `frontend/src/graph/spec.ts::createCurve/createGraphSpec/validateGraphSpec/toWireSpec`, `backend/app/graphs/validate.py::validate_graph_spec/validate_graph_collection/validate_any_graph`, GraphEditor, existing render/card/annotation infrastructure. | Trusted app factories assign IDs, orientation, bounds, color, scale, placement. Both validators must agree. No generated HTML, SVG, bitmap, runtime code or unsupported fields presented as an editable graph. S4 compares independent values and domains; use current marker/construction capability or disclose private-only marker. |
| 3D plot | `frontend/src/graph3d/spec.ts::createDefaultScene3D/validateScene`, `graph3d/buildScene.ts::buildScene`, `backend/app/graph3d/validate.py::validate_scene_spec`, camera/geometry/annotation validators. | Standard explicit z=f(x,y) with a finite rectangular domain only. Reuse existing resource limits, camera, shared teacher view and follow/rejoin; lazy renderer and cleanup. No separate renderer or surface solver. |
| Selection/workspace | `components/Whiteboard/ExcalidrawWrapper.tsx` reads selectedElementIds and getAppState; `BoardMathToolbar.tsx`, `BoardWorkspaceDialog.tsx`; `pages/ClassroomPage.tsx` owns selectedGraphId, editingEquation, scene/equation handlers; `components/Inspector/inspectorContext.tsx::InspectorProvider/useInspector/InspectorDock` existing kinds graph-2d, graph-3d, equation, annotation; InspectorFrame focus. | Add one host-only contextual Math assist action/kind later (S6). Stable ordered selection and visible include/remove/reorder, source object ID, content/version and digest. Native text, custom equation, private composer initially. Don't infer native element authorship from display; if origin uncertain refuse default hosted submission, invite teacher-authored manual input. Image/ink S9 explicitly selected crop/redaction, not screenshots. Restore focus and keep mobile bottom sheet, desktop leading dock. |
| Ownership | `backend/app/permissions/service.py::require_room_host` checks admitted membership and exact Room.owner_id; can_member_write/highlight are separate grants, not ownership; `lessons/router.py::_require_owner` hides nonmember existence (404), nonowner admission (403); lifecycle checks ACTIVE/ENDING/ENDED; WebSocket router _check_member_in_fresh_session rechecks live authority. | S1 owner only for every private action, after async work and on placement; deny even writer. Authorize source image file with room scoping (lessons/files.py) separately from AI policy. Never trust client role/room/source, cached model authorization, or a capability URL. Separate saved-lesson owner-only read workflow for practice; cannot reopen room. |
| Insertion/live convergence | ClassroomPage `handleSaveEquation` creates EquationObject and sendEquationCreated; `handleSaveGraph/handleSaveScene3D/sendTrackedGraphCreated` use tracked graph operation IDs/revisions; `services/websocket.ts`, backend WebSocket router and manager operation ledgers. Native scene uses existing board path. | S8 must preflight cumulative limits and ensure authoritative commit, idempotence and revision checks for **all** selected object kinds; current ordinary equation-create call does not prove equivalent tracked semantics. Do not pretend combined atomicity exists. Prefer separately confirmed placements until an authorized atomic grouped receipt is verified. No rollback deleting another participant's edit. |
| Durable identity/recovery | `store/lessonIdentity.ts::createLessonIdentity/canonicalData/graphIdentity`, `useLessonSync.ts`, `lessonPersistence.ts::buildLessonPayload`, `lessonWire.ts::lessonWireBody`, `recoveryDrafts.ts` scope owner+room, `backend/app/lessons/service.py::validate_payload/save_lesson/_stage_lesson/LessonWriteReceipt`, files commit and migration history. | Private results absent from LessonScene and recovery storage. After explicit accepted ordinary placement only, existing autosave plus exact content/write receipt confirms durable state. R1–R5 regressions mandatory: lost/reordered ACK, conflicting revision, stale local draft, Clear, End, restart and another student move. No second save channel. |
| Export | ClassroomPage `handleExportLesson`, `services/exportLesson.ts::snapshotLessonExport/exportLessonToPdf`, exportInk/graphRaster/scene3dRaster/equationRaster, current board/view/pages. Uses committed/visible scene, graphs & native elements; dark and light appearance and actual logo/title. | No private source/results in normal snapshot/export. S12 student and answer-key are two separate allowlisted projections, not a hidden teacher layer in one PDF. Preserve theme, print options, native ink and existing composition, no private text in metadata, accessible labels, URLs, filenames or shared board. |

Existing caps in `backend/app/core/limits.py` are configurable and enforceable,
not targets to increase: defaults 5,000 native elements, 1,000,000 B board update,
4,000,000 B room snapshot; 20 graphs/lesson, 6 curves, 512 expression chars,
256 AST nodes/depth 32, 8 parameters, |domain|≤1e6, width≥1e-6, labels≤80,
12 constructions; 3D 8 objects/3 surfaces, resolution 8–192, 100k vertices,
200k triangles, 64k event bytes; graph event 16k and per-room annotations 2,000/
40,000 total points. Reuse existing tighter runtime policy, equation 500 normalized
characters, payload/file/admission quotas, rate limits and per-scene limits.
No relaxing graph constraints to support a model. No new dependencies in S0.

## 3. Exact initial operation matrix

Inputs are typed semantic trees, not code; explicit real domain and variable.
Default angle units **radians** only for clear grammar expressions; if prose or
notation implies degrees, require explicit units/conversion, not silent guessing.
Numbers rational where possible (retain all decimal digits); integer exponent
associativity right, unary minus after exponent (`-2^2=-4`), no `0^0`. Parameters
must be explicitly bound; ambiguous letter roles require correction. A display
LaTeX superscript/fraction can only be converted by a tested allowlist, no parser
fallback swallowing content. No implicit complex-domain default.

| Family / supported intent | Verified method and boundary | Proposed plot/default and refusal |
|---|---|---|
| Plot explicit y=f(x); x=f(y) | Current grammar sin/cos/tan/asin/acos/atan, sqrt, abs, ln/log(base10), exp, floor/ceil; pi,e; + − × ÷ ^, bounded finite domain. Expression semantics and domain checked independently; renderer samples approximate geometry, not a proof. Require variable/orientation, finite bounds and any exclusions; explicit functions only. | Existing curve orientation. For explicit functions without domain propose [-5,5] as **view**, require teacher confirmation; finite declared domain never replaced. Split discontinuities/holes, do not draw a false bridge. Two relevant curves or labelled residual for f=g. Constant/coincident curves have correct semantics. Implicit circle or general relation rejected. |
| Plot standard z=f(x,y) | Same supported graph vocabulary with explicitly x,y; finite rectangle, defined real samples, strict scene validation. | Propose [-5,5]×[-5,5] only as clearly labelled preview if domain not supplied and get approval. Standard surface only, no implicit surfaces, general multivariable algebra, arbitrary parametric solver or proof. |
| Solve real linear/quadratic | Two exact polynomial sides with bounded rational coefficients, reduce degree exactly; independent rational coefficient/discriminant/root count/multiplicity analysis plus substitution into original equation. Represent finite sets including irrational exact roots, empty, or all allowed values. Identity and inconsistent 0x handled explicitly. | Plot residual left−right on finite domain, disclose axes/interpretation; optional two curves via explicit choice. Fit relevant roots if possible respecting caps; if graph not meaningful answer-only remains valid. No rational-equation general solver, degree>2, unbound parameters or radical equation; clarify/refuse rather than generalized solution. |
| Simplify/evaluate bounded rational & polynomial | Exact rational coefficient identity and polynomial common denominator, preserve all original denominator exclusions (including removable hole), evaluate original expression at requested allowed point. Reject undefined division, unbound variables and outside bounded symbolic family. | For explicit univariate function allow ordinary graph where meaningful; no numeric samples used to certify symbolic identity. Unsupported transcendental simplification or unbounded expansion: no claim. |
| Differentiate supported one-variable polynomials and smooth compositions | Termwise coefficient rule independent of symbolic engine; selected sin(g), cos(g), exp(g), ln(g), sqrt(g) where g a supported polynomial with established real interior domain; product/sum and chain rules for these using bounded tree. ln needs g>0; sqrt derivative only where g>0; endpoint not certified by one-sided sampling. Derivative exact identities checked by independent restricted rule; samples can disprove. | Offer derivative and original curves with distinct labels and known finite view, same variable. `abs`, nondifferentiable/cusp or unrestricted compositions: ask/unsupported/unresolved, never guess. Degrees assumption explicit. |
| Find/classify critical points of real polynomials degree≤3 | Solve derivative exactly, test derivative signs on adjacent intervals, evaluate coordinates; completeness via degree/root-count, classify stationary inflection (e.g. x³ at 0) vs min/max. Constant: all stationary, no isolated classification. Linear nonzero: none. On bounded domain endpoints separately as boundary extrema, not interior critical points. | Use validated current construction/marker if supported; otherwise private overlay with disclosure and no unsupported wire fields. Reject quartic/parameter ambiguity. |
| Limited word problems | Map explicitly named variables and units into one of the prior families (linear rate/price/count, quadratic area with specified dimensions, bounded polynomial position/velocity). Check dimensions, nonnegative/finite restrictions, feasibility against original; do not derive hidden numerical assumptions. | Standard problem template wording, confirmed reading and variable-unit labels. Missing rate/unit, relationship, domain, multiple plausible meanings, incompatible quantities or unsupported proof/integral -> ask or abstain. |

Integrals (even elementary), general proof, arbitrary systems, implicit surfaces,
general natural-language reasoning and advanced calculus are outside new **AI
verification** coverage. Existing M8 manual constructions, integrals, graph
tools and equations remain available unchanged. A valid graph can be plot-only;
never label it a verified solution of an ambiguous question. The symbolic
service cannot derive verified output for every LaTeX expression; known supported
families only. Independent oracle for each family, retained exclusions, exact set,
units/assumptions, optional bounded numerical approximations with explicit error;
never round before exact checking. No claimed universal accuracy.

## 4. Pipeline, contracts and trust boundaries (S1–S8)

```
host explicitly selects source or types private question
 → bound, ordered immutable source snapshot + input revision
 → local supported typed parser OR model proposes a schema-constrained reading
 → validate syntax/intent/variables/domain/assumptions and surface uncertainties
 → teacher corrects/explicitly confirms if photo/ink/ambiguity/assumption
 → killable symbolic worker with exact tokens
 → independent family verification + trusted graph conversion/validation
 → private preview: reading, claims/steps, separate editable graph
 → explicit reviewed projection (exact objects about to share)
 → fresh owner/room/draft/source checks + bounded idempotent placement receipt
 → accepted ordinary objects to collaborators
 → existing save path → exact durable content/lesson receipt
 → subsequent normal edit; stale verification attribution removed
```

Proposal v1 tagged request: client request ID/idempotency key, source kind
(typed/native text/equation/image crop/ink), source revision and bounded digest,
selected source/proposed interpretation, one intention, variables, domain,
assumptions, units, requested graph form. Include canonical source string and
spans losslessly. Separate server-derived user, room, tab/session authority and
job ID; reject unknown fields, cross-room references, reused request ID with
different content, and malformed input before expensive work. S1 plans private
authenticated room endpoints under `/rooms/{room_id}/assistance`, not created here.
Future saved-lesson practice uses separate owner-scoped read workflow.

Response fields: immutable draft revision, source snapshot/revision, expiry,
server status, proposed reading with alternative spans, assumptions/units,
claims with claim IDs and check type, exact value/set/exclusions/multiplicity,
optional approximate value/error, checked transforms/step list, validated plot
proposal, validation receipts and engine/schema/model version. Provider can
propose intent, variables, expression, missing detail, uncertainty and visuals
only; it cannot author a verified flag, credentials, room/board identity, object
IDs, insertion instructions, arbitrary external URL/tool use, code, or evidence.
Use strict union of clarification_needed, unsupported, timeout, provider_failure,
conflicting_checks, exact_checked, numerical_estimate and plot_only, plus job
lifecycle/cancellation. Every emitted claim separately checked; unchecked step
omitted, checked computation does not certify OCR. Display e.g. “Checked for
this equation over the reals”, “Numerical estimate ±…”, “Graph only” and
“Needs clarification”. No hidden model reasoning.

S2 engineering contract: preserve original numeral lexemes (A11: 0.10000000000000001
does not equal 0.1). Map allowlisted typed nodes directly to pinned SymPy
constructors, never eval, exec, parse_expr or sympify of raw text. Dedicated
bounded killable worker separate from FastAPI event loop, no provider secrets,
network, DB or room identity. Proposed caps 2,000 chars (plots stricter graph
512), 128 nodes/depth16, ≤32 digits per literal, exponent |n|≤32 initially with
checked exponent tower cost and ≤128 expanded monomials/≤2,048-bit
intermediate coefficient; exact thresholds to be measured/tuned S2, not loosened
after failure. 2 s CPU, 4 s wall, 512 MiB worker, 32 KiB serialized output,
bounded queue, deadlines, kill+reap child, next request remains healthy. Use
explicit process/resource limits on platform and production container. Exact
dependency version/license chosen and locked only in S2. Reject oversize or
unsupported with a typed status, don't truncate math or claim convergence.
Stress board responsiveness: no expensive parsing/model/worker on render/event
loop, preview graph lazy and bounded. Use pinned existing stack; read-only lock inspection at this base: React/ReactDOM
19.3.1, TypeScript 7.0.2, Excalidraw 0.18.1, MathLive 0.111.4, KaTeX 0.19.1,
Three.js 0.187.0, Vite 8.4.0, Vitest 5.1.2, FastAPI 0.165.0, SQLAlchemy
2.1.9, Alembic 1.20.1, Psycopg 3.3.9, Pydantic 2.14.4, SQLite/PG; no new
stack or lock edits in S0.

Provider-independent interface (S5 later): deterministic fixture adapter always;
hosted adapter only with explicit server config AND approval; optional isolated
open-weight endpoint sharing schema. Supported explicit typed math bypasses
provider entirely. Natural language sends only approved problem/assumptions,
untrusted instructions stay content. No credentials/client SDK, tools, fetching
external URLs, entire board, or policy authority. Require confirmation and show
alternatives for fractions, units, sign/parenthesis or ambiguous variables.
Proposed one active job per teacher/room, max 2 model calls per instance, ten
new requests/teacher/minute, configurable hard daily cost cap default zero until
approved, overall interactive deadline 20 s, at most one safe transient retry
within deadline honoring Retry-After; meter actual tokens/images/retries, reserve
budget before work, settle usage, circuit-breaker, dedupe request IDs. Propose
queue of ≤4 waiting symbolic jobs per instance and memory-bounded concurrency
validated under actual load; when full respond busy, no hidden queue or pressure
on board. Proposed caps freeze as defaults unless measured verification changes
them; main board remains functional on failure.

### Privacy and feature flags

Server flags and UI availability are distinct. Proposed default configuration
(all disabled, provider budget zero):

| Flag | Enables | Dependency / failure isolation |
|---|---|---|
| ASSISTANCE_CORE | owner-private typed math/contracts | Off: no action or provider traffic; all board routes/objects unchanged |
| ASSISTANCE_HOSTED | authorized natural-language provider | Core + private policy + caps + credential config; off: typed supported math still works via local worker, manual entry |
| ASSISTANCE_IMAGE | selected image/crop recognition | Core + validated decoder + separately approved provider and data policy; off no photo prompts; typed fallback |
| ASSISTANCE_INK | selected ordinary ink smoothing/transcription | Core for inspector action; local smoothing independent of hosted; recognition additionally needs image/approved inference; no unsupported layers |
| ASSISTANCE_PRACTICE | owner-only similar problem generation/review/export | Core + verified families/keys; deterministic templates without provider; disabled independent of End session |

Kill switch denies new work, cancels outstanding jobs, discards late results, does
not delete approved ordinary board content. Server checks effective flags at
start, read/status, completion and placement. S1–S8 stages separately gate
availability: no successful placeholder endpoint/button; sharing not offered
until S8. No public UI claims about a disabled capability.

Private draft default in-memory, server state bound to user+room+tab session+
request, 15-minute TTL, bounded cleanup; private job/status requests authenticated
and not shared with same-account *other tabs* unless explicitly designed and
authorized (default deny); tab ID is not auth. No private data in WS snapshots,
room notes, normal lesson, recovery/localStorage/sessionStorage, URL/referrer,
normal export, telemetry, logs, crash reports or peer UI. Do not store raw input
or image bytes in long-term storage; erase temporary immediately after processing
and in failure/cancel cleanup. Minimal expiring server provenance: random job ID
and version, engine/model/grammar versions, selected intent/family, check status,
timing/usage/deletion status, reviewed revision and authority; no original
problem/digest usable for content recovery in retained metrics. Optional explicit
retention not included until separate policy/access/deletion review. Original
prompt/interpreted source/teacher edits available only while ephemeral draft lives
(or separately approved retention); document retention and never equate
training exclusion with zero abuse retention. Restrict logging and error returns
to sanitized codes; scan synthetic canaries across URLs, bodies, logs, recovery,
DB, WS, exports and peer UI incl same-account tab.

Teacher-only UI is not permission to process student personal data. Existing
objects can lack provable creator attribution. Default to synthetic or
teacher-authored selected material with explicit confirmation; fail closed on
unknown/student origin for hosted use; typed manual rewrite/redaction alternative.
Preview exact source/crop destination; no board screenshot, roster, names,
surrounding content, camera access, background scanning or student work by
default. School/age/region/provider rights and data retention including abuse
monitoring must be reviewed before real student material. Review under-18
guidance and applicable consent age; special safeguards and zero data retention
where required; `store=false` alone is not zero retention. No live provider keys,
paid call, deployment, real classroom image, data migration or benchmark without
separate owner authorization. CI synthetic fixtures only.

## 5. Explicit state/interaction and rendering plan

See [responsive design fixture](ai-design/s0-state-sheets.html) for graph-only,
answer-only, recheck, stale, failure and cancellation in light/dark at 390, 768,
1440. It is a static **design sheet**, not a product component, endpoint or
acceptance result. Uses incumbent colors, source card, one compact dock and
original toolbar context. At desktop leading inspector; at ≤760 (incumbent breakpoint) proposed mobile
sheet (height capped, internal scroll); board and existing centered toolbar stay
available, no competing sidebar, choose only one inspector at a time. Focus
returns to opener after Cancel/Close; accessible labels, 44px controls on touch,
status text not just color, Tab/Escape, keyboard and virtual keyboard layering,
reduced motion, no hover-only controls. Test actual product at S6+ separately.

| State | Entry / allowed next | Public effects and failure semantics |
|---|---|---|
| Input / source selection | Open Math assist, capture exact stable ordered list, original + digest + room/session epoch. Typed private composer outside Board text tool. Back/Cancel. | Nothing shared or autosaved. If current selection deleted/changed/room changed -> stale or discard. |
| Reading | Request deterministic parser or approved interpretation; uncertain spans/alternatives plus editable original/typeset. Photo/ink/ambiguous always require confirm. | No hidden uploads or output. Failed parser/provider offers typed correction; no invented inputs. |
| Correction / new draft | Edit reading, show changed tokens, explicit real domain/radians/assumptions. Increment revision, cancel old work. | Older checked result stale, cannot insert; previously shared objects unchanged. |
| Verifying | Send confirmed structured intent; exact worker/check+graph; status progress and Cancel. | No mutation, no guessed placeholder. If timeout, conflict, unsupported, quota, failure: precise classification/usable manual next action. |
| Private preview | Checked answer and/or valid graph, collapsible checked steps, source/domain/claim badge, independent Recheck reading/calculation/graph. | Add graph, Add answer, Add selected steps separate, each with exact projected objects; defaults no steps or answers preselected. Keep private/Discard and Edit. Graph naturally can visually reveal roots but no private root annotation/metadata. |
| Stale / recheck | Re-read original, change tokens; independent math check or reconstruct plot compare points/domain/orientation; immutable revision+optional private comment, last new request wins. | Older result not insertable; if no independent check, say unconfirmed. Explicit reviewed replacement against current object revision only, never auto overwrite. |
| Failed / cancelled / expired | Sanitize reason, retry as new revision within limits or manual correction; cancel/close can retire source; stale/cancel late completion ignored. | No public objects or side effects, no resurrection or optional provider retry after explicit cancel. End session independent. |
| Insertion awaiting ACK | Show exactly what will be public, require current owner/active room/source revision/unexpired checked scope/both validators/limits. Stable operation ID and receipt, disable duplicate; cancel only before authoritative acceptance. | No optimistic “shared/saved” claim. Lost ACK: reconcile same operation and accepted current revision, not second create. On rejected/stale, keep private and explain. Partial placement if separate actions -> explicit per-item status, no destructive rollback. |
| Acknowledged live / saving | Accepted ordinary object IDs and data delivered by existing collaboration path. | Show “Added to board · saving…” until exact content revision durable receipt, including reconnect. Distinguish unsaved/local/ack/durable, never same revision alone when content differs. Clear/End/revoke invalidates pending authority. |
| Saved / later edits | Show durable confirmation scoped to accepted objects; ordinary move/resize/edit/delete/undo/redo/export works. | Geometry layout change may preserve claim as defined by tested content identity; mathematical edit invalidates verification attribution. No hidden private metadata, removal or silent replacement. |

Concrete classroom example: source `x²−5x+6=0`. Confirm x real. Factor
(x−2)(x−3); both candidates substitute to zero, degree and discriminant
(25−24=1) prove exactly two, not merely one valid root. Root set {2,3}.
Preview parabola residual y=x²−5x+6 from ordinary GraphSpec. Graph-only projection
includes only curve/domain/style/ordinary placement (no solution labels, steps,
claim ID, prompt, answer key, hidden layer or private markers). Answer-only
projects bounded equation text `x=2\text{ or }x=3`, no graph. Checked step
selection explicit and bounded, split only valid step boundaries or privately
offer PDF rather than truncate. Photo says +8 instead: correction makes old
draft stale, degree2 discriminant 25−32=−7 => no real zeros. Keep old graph or
answer already shared until explicit reviewed replacement; graph and answer
sources do not silently change. Recheck calculation uses independent rational
polynomial path; recheck graph independent evaluations and source/axis/domain.

## 6. Extensions, deliberately separate later gates

**Image/ink S9:** one teacher-selected existing room image, local private image
upload or selected ordinary strokes. Confirm visible crop preview, rotation,
redaction and destination; no remote URL, camera or full board. No staging
private images as room attachments. Decode PNG/JPEG/WebP still only, 5 MiB
encoded/8 MP decoded/2,048 px longest inference edge (stricter existing limits
win), orientation normalize, metadata strip/re-encode, reject corrupt,
animated/oversize; bounded memory and cancellation cleanup. Selected ink raster
only selected strokes, no underneath objects/graph. Show original crop and
editable uncertain reading side-by-side (stack mobile); teacher confirms all
image/ink; unclear entries can type manually. Test x/×, 1/l, 0/O, decimal dot,
minus/fraction line, exponents, roots, parentheses, subscripts, multiline system,
skew, low contrast, cross-outs, multiple problems, diagram/irrelevant text.
Recognition measures semantic accuracy separately from math and correction time.

**Tidy writing S10:** local deterministic Smooth strokes vs separately confirmed
Convert to text/math. Explicit selected compatible unlocked ordinary pen only;
bounded curvature-aware path resample, strength slider, preserve count,
endpoints/corners/bounds/pressure/dots/disconnected marks/minus and decimal,
coordinate frame, original immutable preview. No laser/highlight/graph marks,
locked/missing/shapes/mixed unsupported selections or participant work without
proper authority. Local smoothing cannot repair illegible symbols; no model
identity inference or handwriting mimicry. Convert selected ink via confirmed
S9 reading to editable MathLive/native text, place beside original by default.
Replace only if explicit and atomic undoable transaction safe; otherwise
copy-only. Check source version and host authority at apply. Test stylus/mouse,
zoom/group/rotation, theme, long strokes, concurrent edit/undo/reconnect/PDF.

**Practice S11–S12:** existing owner board menu wrap-up and saved lesson action
for read-only authorized copy, never reactive room. Select/confirm structured
examples, topic if absent, remove personal details. A contextual Generate
similar questions entry, if enabled after S11, opens the same reviewed
practice workflow for this confirmed source; no second tool or automatic generation. 5 or 10, Easy/Standard/
Challenge, topic mix, optional seed, preview, edit, lock, regenerate one, stable
IDs/order. Construct seeded verified problem families, not arbitrary model
answers; optional wording must parse back to same structured problem or use
trusted template. Difficulty by math (linear one-step integers → both sides →
rational; quadratic integer factors → nonmonic/repeated → bounded discriminant
reasoning incl parameter *constraints* only if separately supported and checked;
derivatives power → sums/products → allowed chain), not prose length. Unsupported
parameter constraints defer or choose tested within-tier instances, not new
symbolic family silently. Verify every key independent of source generation;
reject normalized duplicates, rescalings, copied source, drift, bad units/hidden
domain. E.g. 8 attempts/item with whole-job deadline; 8 of 10 visibly partial,
never fill with unchecked. Editing item invalidates key; locked items survive
regen. Separate student worksheet numbered questions and space, optional question
graphs without held-back answer, and explicit private teacher answer-key PDF
matching numbers, checked assumptions/steps. No automatic email/delivery or
shared URL. Inspect extracted PDF text/metadata/accessibility/raster canaries,
long formulas fractions fonts DPI print headers/page breaks and stable order after
regen. Ending class never waits for generation. Instructor difficulty/similarity
review pending, honest conditional gate.

## 7. Evaluation, requirement crosswalk and exit

The [case manifest](ai-design/s0-synthetic-cases.json) is frozen planning evidence
and **not executed product tests**. Each case has independent oracle, expected
safe result/privacy, and accountable batch. Validation here checks manifest
syntax, unique IDs, required fields and layout design fixture only. At S1+ add
failing tests against production seams before repairs/implementation, run
targeted + integration gates, report actual counts/skips and proof. S13 holdout
of 200+ licensed/consented/synthetic examples separate from fixtures/tuning:
50 typed, 40 natural-language, 30 printed crops, 40 handwritten, 20
ambiguous/unsupported, 20 domain/graph traps; source labels and independently
reviewed answer manifests held apart, no model access or few-shot use. Current
manifest includes synthetic holdout **plan**, not a claim of 200 actual labelled
reviewed examples. Teacher/faculty review and current provider measurements
pending. For evaluation record denominators for attempted, supported, accepted,
clarified, refused, timed out, unrun/excluded.

| Measure / accountable rule | Independent oracle / threshold proposal |
|---|---|
| Interpretation accuracy | Semantic equality of reading incl exact digits, variables, domain, units, intended operation vs frozen human/checkable source; correct / evaluated. Record typo/uncertainty flags, incorrect accepted readings and correction counts/time. Mandatory ambiguity traps ask or abstain, zero incorrect accepted material ambiguity; all image/ink require human confirm regardless score. |
| Conditional math correctness | Valid engine result vs independently proven original-problem answer among correct readings; all emitted exact checked claims and practice keys independently verified (100%, zero known false verified). Also end-to-end correct / total supported source, and coverage successful / supported; refusing everything fails. 95%+ successful supported clean typed holdout. No unsupported family called exact. |
| Graph fidelity | Correct axis/orientation/source, exclusions/no bridged holes, finite bounds, independent sample points/signs/intercepts/extrema plus both validators. Confirm curve vs residual and marker fidelity; compare native card/PDF and resource cleanup. Numeric display tolerance explicitly scaled and documented per fixture; exact mathematical claims cannot rely on plot tolerance. |
| Accidental sharing | Count any private canary/answer/step/metadata leaking outside approved projection / all attempts/surfaces. Must be zero for every sharing combination/cancellation/revocation, including same-account second tab, normal PDF, lesson/recovery/logs/provider payload and student key. Also zero unreviewed board writes and duplicate objects. |
| Reliability and accessibility | Deterministic mandatory cases pass; actual 390/768/1440 both themes, keyboard/trackpad/Safari/native gates and real 3-party room with explicit grants. P50/P95 wall/CPU/RSS, board latency concurrent generation vs disabled baseline, provider tokens/actual cost per accepted result and time to correction. Do not fabricate active teacher touch, faculty review, performance or cost. Proposed optional modality coverage threshold owner-approved before enablement. |

| Requirement | Batch(s) / measurable exit evidence |
|---|---|
| ADR-006, Phase7 work 1–8 and exit | S0 matrix → S2 lossless grammar/resources → S3 exact independent checked families/steps/version; timeout/cancel next request and drawing responsiveness, independent faculty-golden review remains release gate. |
| ADR-007, Phase8 pipeline points1–5 | S1 contracts/host/privacy, S2 syntax, S5 bounded provider, S6 source/read/clarify/confirm; malformed JSON, injection, wrong units/digits/domain, quotas. No provider when typed direct or disabled. |
| Phase8 points6–10; five initial intents | S3 verified math S4 ordinary explicit 2D/3D/derivative/root/critical graph; S6 private preview, S7 independent recheck, S8 explicit durable placement, minimal expiring provenance. Conditional correctness + graph fidelity + source correction. |
| AI checklist: supported scope | S0 matrix + manifest; S3 exact supported/unsupported outcomes; S13 coverage. |
| AI checklist: structured validated output | S1 strict reject unknown fields, S2 allowlist, S5 fixtures/refusals; S13 malformed/injection/limits. |
| AI checklist: math service checked | S2 isolation S3 independent original-domain checks and claims S4 graph oracle S7 disagreement cannot share. |
| AI checklist: review before sharing | S6 private review/S7 immutable revision/S8 each projected confirmation, authority/receipt; zero canaries or unreviewed placements. |
| AI checklist: fail safely | S1–S9 expiry, ambiguity/unsupported/status, worker timeout, provider failure, stale rev/cancel; all mandatory traps handled. |
| AI checklist: keys/prompts/limits/privacy documented | S1 privacy/retention flags S2 resource caps S5 approved provider budget S9 explicit crops; no keys/real data in client or tests; S13 rollback/disable/license/privacy. |
| Owner image/text→answer and editable graph / selective sharing | S4/S6/S8/S9 typed, confirmed crop, correct graph/answer/selected steps, +6→+8, keep private, normal peer/save/PDF. |
| Owner recheck | S7 reading, calculation, graph independent pathway, stale/late/corrected/disagreement. |
| Owner handwriting improvement | S9 recognition S10 local separate smoothing and confirmed copy/replace; preserve marks/dot/source/authority/undo. |
| Owner practice | S11 verified family counts/tier/seed/regenerate one and End independent; S12 separate projections/raster/metadata. |
| M8 dependencies and visual/board preservation | R8 exact gate/hosted checks, existing `backend/tests/test_{graph_expressions,graph_specs,equations,rooms_permissions,websocket,lesson_concurrency,lesson_write_receipts,lesson_restart,lesson_files}.py`, frontend graph/scene/lesson/recovery/export tests, full development Chromium/WebKit/compiled/proxy and exact-CI. Repeat against final candidate. All flags off test ordinary paths, actual four backdrop blobs and logo. |
| Owner full verification / release | S12 complete cross-feature flow+failure paths local, exact-SHA and published branch only when authorized; S13 independent holdout, instructor review, installed Safari/trackpad, migrations/rollback/kill/privacy/budget, per-feature GO/HOLD, merge and public launch distinct. |

### Provider choice and decisions deferred for review

No custom foundation model from scratch. Proposed candidate comparison, not
evaluated or current availability/pricing claim: dated GPT-5.4 mini snapshot
gpt-5.4-mini-2026-03-17 (if still offered) vs Qwen3-VL-8B-Instruct and 4B
(open-weight candidate). Benchmark identical approved inputs and schema with
fixture-based run first, then separate explicit approval for actual inference.
Historical playbook illustration: 2,000 input and 500 output at cited rates
$0.75/M & $4.50/M → $0.00375; not current measured billing. Recheck price,
regional availability, model revision, provider privacy terms and data controls
at decision. Review actual model cards, pinned processor/weight and quantized
derivative license, notices and redistributed attribution; open-weight is not
automatically private. Isolate self-host inference, compare memory GPU uptime,
concurrency latency, queue cost/maintenance, recognition error/corrections.
8 GB M2 development machine is not production GPU sizing. No model trained or
benchmarked here. Source references in playbook: [SymPy parser warnings](https://docs.sympy.org/latest/modules/parsing.html),
[real sets](https://docs.sympy.org/latest/modules/solvers/solveset.html),
[GPT model](https://developers.openai.com/api/docs/models/gpt-5.4-mini),
[data controls](https://developers.openai.com/api/docs/guides/your-data),
[under-18 guidance](https://developers.openai.com/api/docs/guides/safety-checks/under-18-api-guidance),
[Qwen8B](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct),
[Qwen4B](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct),
[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) — original audit references,
not fresh checks; S5/S13 must verify primary sources before implementation or enablement.
Only consider narrowly scoped recognizer tuning after measured persistent errors,
consented/licensed disjoint train/eval sets; no automatic classroom training.

**Open choices, recommended defaults for owner design review:**

1. Bounded S0 families above; block ambiguous implied units/variable assumptions,
   no unsupported operations; teacher confirmation on proposed default plot bounds.
2. One leading contextual inspector, mobile sheet, no chat or separate toolbar;
   open capture only on deliberate host action. Graph/answer/steps independently
   confirmed, graph-only never private answer metadata. No automatic replacement.
3. All flags off by default, deterministic first, zero daily hosted budget until
   approved, typed proxy-free worker. Privacy default teacher-authored/synthetic,
   uncertain source origin disallowed for hosted, ephemeral 15-minute drafts.
   Owner approval required for any retention, processing student records, or
   provider/credential/budget choice. No live test at S0.
4. Preserve precision and domain, bounded worker (hard cancel); proposed
   conservative limits measured in S2. If atomic mixed insertion unavailable,
   separate confirmed actions and accurate status, never a pseudo-transaction.
5. Smooth writing local and original keep; recognition placement beside original.
   Practice private, seed-based and separate answer key default; no auto sharing.
6. S13 optional image/ink/practice coverage threshold and faculty cohort need
   owner/instructor review before enablement. Proposed initial supported clean
   typed ≥95%, exact claims zero known false, all mandatory traps safe; do not
   trade safety for coverage. Operational costs and model selection undecided.

### S0 artifact review result (not product acceptance)

- Open the HTML file directly in any modern browser, no dev server, Docker,
  model API, or credentials. Choose one of the six states and a theme in the
  labelled **design review** control; use viewport widths 390, 768 or 1440.
  The fixture example actions are intentionally illustrative only, never wired
  to a classroom; the actual state selectors work. The Graph-only view at
  390 scrolls within the dock to fit the whole preview while preserving the
  sticky reviewed-action region. These sheets are not a new page or route.
- 106 unique complete synthetic case descriptions across 13 families; parsed
  JSON, independent smoke arithmetic for exact digits, roots/discriminants,
  exponent precedence, rational fractions and critical points, separate
  200-target holdout cohort arithmetic. No product fixtures executed.
- Actual isolated headless Chrome (Mac M2), SVG logo decoded locally: 36/36
  state × theme × viewport layout checks. No horizontal overflow, dock/board
  source/toolbar overlap, unreachable illustrated scrolling controls, or
  footer touch targets smaller than 44 px; full graph reachable in both
  phone themes when scrolled. Zero page exceptions/external requests.
  Visually inspected representative phone, tablet and desktop images; not
  testing the real product or actual Safari/trackpad. Captures and repeatable
  script are retained with the local execution evidence/transcript.
- All four backdrop blobs match the original 711f538 hash exactly.
  Only these planning documents and static design artifacts change in S0.

S0 stop at design review. No code endpoints, new dependencies, migrations,
AI calls, deployment, actual classroom data, branch publication or M9 product
behavior introduced. One descriptive local docs commit. Next S1 single prompt
only after S0 acceptance and M8 hosted-base closure. Continue original branch
isolation until deliberate review/merge; owner's latest local-commit-until-final
rule overrides the historical prompt's intermediate publication request.
