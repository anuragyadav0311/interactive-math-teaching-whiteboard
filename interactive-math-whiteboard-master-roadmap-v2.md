# Interactive Mathematics Teaching Whiteboard

## Master Implementation Roadmap and Technical Reference

**Document status:** Living roadmap. The sequence and phase plan below are the
plan of record; **actual milestone status is tracked in the table immediately
after the milestone sequence**, and is updated only against code, tests and a CI
run.\
**Source baseline:** Uploaded implementation plan and
`interactive-math-teaching-whiteboard.zip`\
**Purpose:** A durable execution reference for auditing, fixing,
extending, testing, documenting, and delivering the project.

> This roadmap is a plan, not proof that tasks have been completed.
> Status must be updated only after code, tests, and evidence have been
> reviewed. Estimates are relative; set calendar dates after the team
> confirms its deadline and capacity.

------------------------------------------------------------------------

## 0. Executive direction

Build on the current React + TypeScript + FastAPI application. Do not
restart from scratch and do not replace working classroom functionality
without evidence that it is inadequate.

The product is a teacher-led collaborative mathematics classroom
combining: 1. A shared 2D whiteboard. 2. Classroom membership,
moderation, permissions, and named presence/cursors. 3. Mathematical
equation input and rendering. 4. Interactive, editable 2D and 3D graphs.
5. A controlled AI pipeline that interprets questions,
calculates/validates mathematics, and produces a graph specification and
explanation. 6. Durable lessons, classroom recovery, testing, and
deployment.

**Core principle:** separate the classroom/board state, mathematical
graph specification, mathematical computation, rendering, and AI
interpretation. They must connect through documented interfaces rather
than being one tightly coupled component.

### Product priorities

-   **P0 --- Trustworthy classroom:** authentication, access control,
    collaboration, lesson persistence, reproducible installation.
-   **P1 --- Mathematics workspace:** equations and editable 2D/3D
    graphing, synchronized with the classroom.
-   **P2 --- AI-assisted teaching:** question interpretation, safe
    structured output, validated calculations, step-by-step answer,
    teacher review.
-   **P3 --- Advanced teaching:** calculus overlays, presentation mode,
    export, accessibility, performance and deployment hardening.

------------------------------------------------------------------------

## Milestone sequence --- project-level view

This is the official high-level sequence. The detailed phases below are
the work breakdown; a milestone is complete only when its exit gate,
tests, and documentation are satisfied.

1.  **M1 --- Audit and stabilize:** verify every known issue against the
    current working tree, reproduce failures, and establish a clean
    test/build baseline.
2.  **M2 --- Fix foundations:** resolve security, authorization,
    dependency, configuration, protocol, and reliability defects before
    feature expansion.
3.  **M3 --- Simplify sessions and access:** teacher creates a board
    session; students join through a controlled invite link/code; remove
    meeting and mic features.
4.  **M4 --- Clean, accessible workspace UI:** reduce clutter, clarify
    roles and controls, improve responsive layout, keyboard navigation,
    focus, labels, and contrast.
5.  **M5 --- Collaborative whiteboard:** reliable shared
    drawing/editing, equations, named cursors, permissions, reconnect,
    and recovery.
6.  **M6 --- Save and share class work:** durable lessons,
    reopen/recovery, and teacher PDF export/download.
7.  **M7 --- Interactive 2D graphing:** create, edit, synchronize, save,
    and export supported 2D graphs.
8.  **M8 --- Interactive 3D graphing:** create and manipulate supported
    3D surfaces with explicit performance limits.
9.  **M9 --- Verified AI math assistance:** question interpretation,
    checked math results, graph suggestions, teacher review, and
    controlled board placement.
10. **M10 --- Teaching workflow and advanced math:** presentation/focus
    tools and staged calculus interactions.
11. **M11 --- Deployment and release:** managed hosting, backups,
    monitoring, performance/security verification, documentation, and
    handover.

**Ordering rule:** do not start a later milestone merely because its UI
can be prototyped. Fixes and prerequisites must pass their exit gates
first. Small research spikes may run in parallel, but production feature
work must respect the dependency chain.

## Milestone status

Last updated by the M8.P0 integration batch. "Complete" means the exit gate
ran and is recorded — a green suite plus a CI run on the pushed SHA — not that
the code exists.

| Milestone | State | Evidence |
| --- | --- | --- |
| M1 — Audit and stabilize | complete | Issue register (§4) resolved; baseline suites green. |
| M2 — Fix foundations | complete | `docs/security.md`; CSP with no `unsafe-eval`; pinned dependencies. |
| M3 — Simplify sessions and access | complete | `docs/milestone-3-media-removal-plan.md`; media events rejected with `UNSUPPORTED_EVENT`. |
| M4 — Clean, accessible workspace UI | complete | `docs/classroom-ui.md` (control model, keyboard map, measured contrast). |
| M5 — Collaborative whiteboard | complete | Board sync, equations, highlights, cursors, reconnect; `docs/websocket-events.md`. |
| M6 — Save and share class work | complete | `docs/lessons.md`; durable lessons, reopen, restart recovery, PDF export. |
| M7 — Interactive 2D graphing | complete | `docs/graphs.md`, `docs/adr/007-graph-renderer.md` (accepted). 2D `y = f(x)` only. |
| M8 — Interactive 3D graphing | **complete (M8.1–M8.8)** | ADR-008 (Three.js); `docs/graph3d-expressions.md`, `docs/graph3d-sync.md`, `docs/graph3d-views.md`. Rendering, editor, sync, camera sharing, cross-sections with a flat view beside the scene, screen/world annotation model, and PDF export at print resolution. 3D annotations are recorded through the same annotation model as 2D by the view's own drawing tool (M8.C3.2) and are composited into the exported PDF at print resolution (`compositeScenes3D` in `frontend/src/services/exportLesson.ts`, asserted by `e2e/pdf-fidelity.spec.mjs`). |
| M8.P0 — Main integration and local baseline | complete locally; push pending credentials | `main` fast-forwarded over both reconciled histories; `docs/audits/closure/m8-p0-main-integration.md`. Development baseline is SQLite; the TIMESTAMP-declared `lessons.updated_at` start-up refusal is fixed with a SQLite-scoped type comparison and a regression test. |
| M9 — Verified AI math assistance | not started | — |
| M10 — Teaching workflow and advanced math | not started | — |
| M11 — Deployment and release | not started | Docker Compose and a local stack exist; managed hosting, backups and load testing do not. |

**Owner-approved infrastructure deferral (M8.P0).** Neon (managed PostgreSQL),
Brevo (managed SMTP) and externally hosted deployment are deferred to M11 and are
*not* M8 acceptance criteria. Development runs on a persistent local SQLite
database; automated tests may use disposable or correctly configured SQLite.
PostgreSQL support and migrations, SMTP adapters, production TLS enforcement,
email-verification security and the SQLite/PostgreSQL/Docker CI jobs stay in
place and are not weakened by this deferral
(`docs/audits/closure/m8-p0-main-integration.md`).

Three integration batches landed between M7 and M8 and are **not** part of the
original sequence. They are recorded here so the sequence is not read as "M7 then
straight to 3D":

| Batch | What it settled | Evidence |
| --- | --- | --- |
| PRE-M8.2 | Role-neutral accounts; hosting authority moved from an account role into `rooms.owner_id`. Any account can host a room, and the same account can be an ordinary participant in someone else's. | `docs/pre-m8.2-role-neutral-accounts.md` |
| PRE-M8.3 | Verified email ownership, and an optional per-room `EMAIL_DOMAIN` restriction decided in exactly one function. | `docs/pre-m8.3-email-verification-and-domain-policy.md` |
| PRE-M8.3.5 | Continuous graph navigation, click-to-pin coordinate inspection, and durable graph annotations stored in graph data coordinates. | `docs/graphs.md` §1a, §6a |

**Vocabulary note.** The phase descriptions below were written when an account
carried a teacher/student role, so they say "teacher" where the implemented
product says **host** and "student" where it says **participant**. The wording is
left as written because it is the plan that was agreed; the authority model it
describes is superseded by PRE-M8.2, and no role value grants authority today.

## Simplification strategy --- deliver the same learning goals with less infrastructure

-   **Do not build a video-meeting product.** Remove microphone, call,
    and meeting controls, audio signaling, and related tests/routes that
    have no other use. The class uses Google Meet separately.
-   **Use "board sessions," not a full virtual-classroom platform.** A
    teacher creates a session, shares an expiring invite link or short
    code, admits/blocks participants, and ends the session. Keep only
    the membership and moderation needed for a shared board.
-   **Avoid building infrastructure from scratch.** Keep the current
    React/TypeScript + FastAPI application; deploy the API on a managed
    host that supports persistent WebSockets, use a managed relational
    database, and use managed object storage only if exported
    files/assets require it. Do not add Redis, a queue, Kubernetes, or
    multi-region architecture until measured scale requires them.
-   **Keep lesson data compact and canonical.** Store board scene,
    equations, graph specifications, access metadata, and versioned
    snapshots in the database. Store large exports/assets in object
    storage if needed. Do not persist cursor movement or transient
    presence.
-   **Make PDF export a teacher action.** Export a lesson snapshot, not
    a live meeting recording. Provide a clear "Download board as PDF"
    action and indicate any unsupported content; ensure equations and
    graphs render legibly across pages.
-   **Reduce UI clutter by progressive disclosure.** Keep primary board
    tools visible; place session/access controls, export, advanced graph
    settings, and AI options in clearly labeled secondary panels or
    menus. Make teacher-only controls visibly distinct and avoid
    duplicating Google Meet controls.
-   **Keep the MVP bounded.** Start with a single teacher-owned session,
    controlled joins, one shared board, save/reopen, PDF export, and
    common graph types. Add complex class scheduling, institutional
    directory sync, large-scale analytics, and multi-instance scaling
    only if required.

------------------------------------------------------------------------

------------------------------------------------------------------------

## 1. Baseline and evidence

The uploaded archive contains a React/TypeScript/Vite frontend and a
FastAPI backend. The source inventory includes classroom pages and
components, Excalidraw integration, MathLive/KaTeX equation components,
WebSocket synchronization, room and permission routes, SQLAlchemy
models, audio signaling, and backend tests.

The existing plan is an implementation blueprint. Its proposed
components and tasks are not evidence that those tasks are implemented.
Likewise, README claims must be verified against code and tests.

### Baseline evidence to record in the repository

Before changing architecture, create a baseline report containing: -
Commit hash and branch. - Clean/dirty working-tree status. - OS,
Node/npm, Python, database and browser versions used for verification. -
Exact clean-install commands and their results. - Frontend typecheck,
lint, build, and test results. - Backend test result and database
used. - Existing known defects, with reproducible steps. - Screenshots
or short recordings of the current core flows. - A feature matrix:
implemented and verified / implemented but unverified / partial /
missing / intentionally deferred.

Do not report a feature as "done" because a component or database field
exists.

------------------------------------------------------------------------

## 2. Old roadmap comparison and disposition

The previous plan is useful for product scope and contains a broad
sequence from environment setup to deployment. Keep its core concepts,
but revise execution order and implementation choices.

  ---------------------------------------------------------------------
  Previous plan element              Decision in this roadmap
  ---------------------------------- ----------------------------------
  Build a new React/Vite frontend    **Replace:** audit and stabilize
  and embed Excalidraw               the existing frontend; rebuild
                                     only if the current implementation
                                     cannot be repaired.

  Build auth, rooms, membership,     **Replace:** test the current
  permissions and WebSocket sync     implementation, fix security and
  from scratch                       correctness issues, then extend
                                     it.

  Use generic "WebSocket /           **Clarify:** retain the current
  Socket.IO"                         native WebSocket protocol
                                     initially. Do not migrate to
                                     Socket.IO unless a documented need
                                     and migration plan justify it.

  Use Three.js as the default        **Revise:** evaluate JSXGraph for
  graphing solution                  2D and Plotly.js for common 3D
                                     plots. Use Three.js only where
                                     custom 3D geometry/interaction is
                                     required.

  Add persistence late               **Move earlier:** durable lesson
                                     state and recovery are
                                     prerequisites for dependable
                                     graph/AI work.

  Treat equations, graphing,         **Replace:** define shared
  calculus and AI as loosely         versioned mathematical object and
  connected features                 graph-spec contracts before
                                     implementation.

  Build a broad calculus workspace   **Defer:** first support a small,
  early                              tested set of common functions and
                                     graph types. Advanced calculus
                                     follows only after MVP stability.

  Add security testing near the end  **Change:** security checks are
                                     phase gates; never defer
                                     authorization checks until final
                                     testing.

  Seven large development sessions   **Replace:** use small issue-sized
                                     work packages, acceptance
                                     criteria, review, and evidence.

  Later calculus: point selection,   **Keep as staged expansion:** each
  tangent plane, partial             feature gets prerequisites, tests,
  derivatives, gradient, double      and an explicit release decision.
  integrals, vector fields           

  Performance testing at 5/10/25     **Keep, qualify:** define target
  participants                       devices, graph complexity, message
                                     rate, and acceptable latency
                                     before making performance claims.

  Deployment and Docker              **Keep:** add environment
                                     separation, migrations, secrets
                                     handling, backups, WebSocket
                                     hosting checks, and
                                     release/rollback procedures.
  ---------------------------------------------------------------------

### Specific corrections to the old plan

1.  The old document proposes both raw WebSocket and Socket.IO without
    selecting one. This roadmap selects the current native WebSocket
    protocol unless a measured requirement justifies a migration.
2.  The old plan's Three.js-first graphing path risks building a custom
    plotting engine unnecessarily. Start with an educational 2D plotting
    library and a 3D plotting library; keep Three.js as an extension
    option.
3.  The old event list mixes presence, board updates, graph creation,
    and object movement without defining authorization, payload limits,
    ordering, versioning, or recovery. Formalize the event protocol
    before expanding it.
4.  The old graph state mixes mathematical expression, display
    transform, and renderer concerns. Separate the mathematical
    definition from camera/view state and from rendered mesh data.
5.  The old plan has no explicit email allowlist/invitation flow or
    named remote cursor requirement, although these are central product
    requirements.
6.  The old plan does not define an AI contract, prompt-injection
    boundary, symbolic validation, numerical limits, or teacher
    confirmation step.
7.  The old plan's persistence section is too late for a system whose
    board, equations, graph definitions, and lesson history must survive
    reloads.
8.  The old plan has no explicit dependency/license review, clean-clone
    verification, database migration policy, observability,
    backup/restore test, or release checklist.

------------------------------------------------------------------------

## 3. Architecture decision record

These are the recommended decisions for implementation. Any change
should be recorded as an Architecture Decision Record (ADR) in
`docs/adr/`.

### ADR-001 --- Preserve the current application

**Decision:** Keep React + TypeScript + Vite, FastAPI, SQLAlchemy, and
the current classroom modules.\
**Reason:** The archive already contains these systems. A rewrite would
add risk and duplicate work.\
**Reconsider if:** the baseline audit proves a subsystem is
unmaintainable or insecure beyond reasonable repair.

### ADR-002 --- Excalidraw remains the 2D board engine

Use Excalidraw for freehand drawing, shapes, arrows, text, and canvas
navigation. Keep classroom logic, permission checks, equation/graph
objects, and persistence outside the Excalidraw internals. Avoid a heavy
fork. Verify the exact installed version and supported public APIs.

### ADR-003 --- Native WebSocket remains the initial transport

Keep the existing FastAPI WebSocket endpoint and documented event
protocol. Do not introduce Socket.IO or Yjs as an automatic "upgrade."
First test the current protocol for reconnection, snapshot recovery,
ordering, concurrent edits, authorization, and load. Consider Redis
Pub/Sub only when multiple backend instances or shared fan-out are
actually required. Consider Yjs/CRDT only if measured concurrent-edit
conflicts cannot be handled adequately with the current model.

### ADR-004 --- Separate mathematical state from renderer state

A graph's canonical state is a validated graph specification: graph
kind, expression(s), variables, domains, parameters, units/options, and
schema version. Camera position, zoom, visibility, and selected point
are view/interaction state. Rendered vertices/meshes are derived data
and should not be the canonical saved representation.

### ADR-005 --- Graphing library selection

-   Prototype **JSXGraph** for 2D educational plots and interactive
    constructions.
-   Prototype **Plotly.js** for standard 3D surfaces and scientific
    plots.
-   Use **Three.js** only for visualizations that require custom
    geometry, shader-level behavior, or interaction unsupported by
    selected plotting libraries.
-   Record the selected library/version and its license, bundle size,
    accessibility, export, and synchronization behavior in an ADR after
    a working spike.

### ADR-006 --- Safe math pipeline

Use a constrained expression grammar and SymPy for supported symbolic
operations. Never execute model-generated code or arbitrary
user-provided Python/JavaScript. Parse, validate, bound computation, and
return typed structured results. Define allowed functions, variables,
operators, domain behavior, and limits.

### ADR-007 --- AI is an interpreter, not the source of mathematical truth

The LLM proposes a structured interpretation and explanation. The
backend validates expressions and uses the math engine for supported
calculations. Return uncertainty or request clarification when the
question is ambiguous. The teacher reviews and chooses whether to place
the result on the shared board.

### ADR-008 --- Email invitation and access policy

Support classroom admission by explicit membership/invitation and
optional educator-managed email allowlists. Normalize email addresses
consistently, enforce checks server-side, and define invite
expiry/revocation. Do not rely on an unguessable-looking room code as
the sole access control.

### ADR-009 --- Durable lesson model

Persist board state, equations, graph specs, lesson notes, and required
classroom metadata through a versioned lesson schema. Define autosave
and recovery semantics. Use database migrations; do not rely on implicit
table creation as a production migration strategy.

------------------------------------------------------------------------

## 4. Current issue register

Use `docs/issue-register.md` to track each item with ID, severity,
evidence, owner, status, reproduction, fix, test, and closure commit.
The following are initial audit findings to verify during Phase 0; do
not mark fixed until the acceptance evidence exists.

  ---------------------------------------------------------------------------------------
  ID            Severity      Finding / risk                Required action
  ------------- ------------- ----------------------------- -----------------------------
  AUD-001       Critical      Registration UI permits       Make public registration
                              choosing Educator/Student;    student-only; create
                              backend role assignment must  educators through controlled
                              be verified as untrusted      bootstrap/invitation/admin
                              input.                        flow; add API-level
                                                            privilege-escalation tests.

  AUD-002       Critical      Classroom join policy appears Define room
                              to allow a registered user    visibility/invitation policy
                              with a room identifier to     and enforce it on join and
                              become a waiting member; this WebSocket handshake.
                              is not an email allowlist.    

  AUD-003       High          Excalidraw dependency in the  Verify package
                              supplied project was          manifest/lockfile; replace
                              previously identified as a    local-only dependency with
                              local archive reference.      reproducible versioned
                                                            source; prove clean clone
                                                            install.

  AUD-004       High          Room connection, snapshots,   Define persistence/recovery
                              highlights, equations, and    behavior; document
                              audio state are held in       single-instance limitation;
                              process memory.               add shared fan-out only when
                                                            deployment requires it.

  AUD-005       High          Lesson model has JSON fields, Implement and test a complete
                              but complete                  durable lesson lifecycle.
                              save/load/autosave/recovery   
                              behavior must be verified.    

  AUD-006       High          No remote named cursor        Add throttled cursor events
                              feature was identified in the and client rendering with
                              baseline review.              name/color; do not persist
                                                            high-frequency cursor
                                                            samples.

  AUD-007       High          Graph fields/type             Implement canonical graph
                              placeholders are not          schema, expression
                              equivalent to graphing.       validation, renderer,
                                                            editing, synchronization, and
                                                            persistence.

  AUD-008       High          AI question-to-solution/graph Build only after graph and
                              pipeline is not present in    math contracts are stable;
                              the baseline.                 add validation, bounded
                                                            execution, uncertainty, and
                                                            teacher approval.

  AUD-009       High          Development defaults may be   Separate dev/prod
                              unsafe if reused in           configuration; require strong
                              production (database          secrets in production;
                              credentials/JWT secret/CORS). document secret management.

  AUD-010       Medium        Event protocol needs explicit Update
                              schemas, versioning, payload  `docs/websocket-events.md`,
                              limits, and                   add typed schemas and
                              reconnect/recovery rules.     contract tests.

  AUD-011       Medium        Backend test coverage exists, Add CI checks and
                              but frontend build,           browser-based end-to-end
                              end-to-end flows,             tests.
                              multi-client behavior, and    
                              load are not proven by        
                              backend tests.                

  AUD-012       Medium        Archive includes macOS        Add release packaging rules;
                              metadata and `.git`;          exclude `.DS_Store`,
                              generated ZIPs should be      `__MACOSX`, local env files,
                              clean and reproducible.       and unnecessary Git
                                                            internals.
  ---------------------------------------------------------------------------------------

**Audit limitation:** this register is an initial plan based on the
uploaded archive and prior source review. Phase 0 must re-run each check
against the current working tree, record exact file/line evidence, and
discover additional defects. Do not assume the list is exhaustive.

------------------------------------------------------------------------

## 5. Product requirements and scope

### Must-have MVP

-   Teacher can sign in and create a classroom.
-   Teacher can invite/approve participants by email or controlled
    invitation.
-   Students can join; unauthorized users cannot enter or subscribe to
    classroom state.
-   Teacher can remove participants and grant/revoke write permission.
-   Board updates are visible to all admitted participants.
-   Remote cursors show a participant name and stable color.
-   Equations can be entered, rendered, moved, edited, and saved.
-   Teacher can create/edit common 2D and 3D graphs from expressions.
-   Graph definition and supported interaction state synchronize with
    the room.
-   AI can interpret a limited set of supported question types and
    produce a validated solution/graph specification.
-   Teacher can review the result before sharing it.
-   Lessons can be saved, reopened, and recovered after
    refresh/reconnection.
-   Teachers can download/share a board snapshot as a readable PDF.
-   The UI is uncluttered, role-aware, keyboard-accessible, and usable
    on supported screen sizes.
-   Core flows have automated tests and documented setup.

### Explicitly not required for MVP

Video/audio conferencing, microphone/camera controls, meeting scheduling
or recording, OCR handwriting recognition, autonomous AI teaching,
theorem proving, arbitrary code execution, native mobile apps, payments,
advanced analytics, support for every calculus topic, multi-region
scaling, and a custom-built 3D engine. Live teaching and audio/video
remain in Google Meet.

### Non-functional requirements to agree before implementation

-   Supported browsers and minimum device capabilities.
-   Target class size and maximum graph complexity.
-   Acceptable board update and cursor latency.
-   Maximum request/message/graph payload size.
-   Recovery behavior after network loss.
-   Data retention and who can access saved lessons.
-   Accessibility baseline and keyboard support.
-   Deployment budget and acceptable service downtime.

------------------------------------------------------------------------

## 6. Detailed phase plan

Each phase produces code **and** documentation. Phase completion
requires passing the listed gate; "works on my machine" is not
sufficient.

### Phase 0 --- Baseline audit, requirements, and project controls

**Goal:** establish the true state of the repository and prevent
avoidable rework.

**Work packages** 1. Confirm repository/branch/commit and create a clean
working branch. 2. Run clean install, frontend typecheck/lint/build,
backend tests, and local startup from written instructions. 3. Exercise
teacher registration/login, student registration/login, room
create/join, waiting-room admission, board update, write revoke,
highlight, equation add/edit/delete, meeting end, audio signaling, and
reload. 4. Verify each AUD issue and add source evidence and
reproduction steps. 5. Create a requirements traceability matrix mapping
user requirements → implementation modules → tests → documentation. 6.
Record dependency inventory, license review needs, environment
variables, and current deployment assumptions. 7. Define product MVP,
non-goals, target class size, browser support, and success criteria with
faculty/team.

**Deliverables** - `docs/audit/baseline-report.md` -
`docs/requirements.md` - `docs/requirements-traceability.md` -
`docs/issue-register.md` - `docs/adr/` initialized - Updated root README
setup instructions

**Exit gate:** a teammate can reproduce the baseline and the team agrees
on the issue list and MVP.

### Phase 1 --- Security and reproducible development foundation

**Goal:** eliminate foundational risks before feature work.

**Work packages** 1. Fix dependency reproducibility; verify lockfile and
clean-clone install. 2. Restrict educator creation; implement trusted
educator bootstrap or invitation. 3. Review JWT issuance, expiry,
logout/revocation expectations, password hashing, and secret
configuration. 4. Review authorization for every room, member, lesson,
WebSocket, equation, highlight, and audio action. 5. Enforce room
admission policy on HTTP and WebSocket paths. 6. Add input validation,
payload limits, safe errors, rate limits where appropriate, and CORS
allowlist. 7. Separate development and production settings; fail closed
for missing production secrets. 8. Add migration tooling and a
documented database migration workflow. 9. Add CI for frontend
typecheck/lint/build and backend tests. 10. Clean `.gitignore`, release
packaging, and `.env.example`.

**Tests** - Student cannot create educator privileges. - Non-member
cannot read room/member state or connect to its WebSocket. -
Waiting/removed user cannot receive board events. - Revoked writer
cannot continue sending board updates. - Invalid/expired tokens are
rejected. - Production configuration rejects unsafe defaults. - Clean
install succeeds on a second machine.

**Exit gate:** security tests pass; dependency installation and CI are
reproducible.

### Phase 2 --- Simple board sessions and access control

**Goal:** deliver the smallest safe session workflow needed for a Google
Meet companion board, not a full meeting/class-management system.

**Work packages** 1. Define room privacy modes: invite-only by default;
optional approved email domain/allowlist if faculty requires it. 2.
Implement invite by email or controlled invite link, including expiry,
revocation, and resend behavior. 3. Normalize and validate emails;
prevent duplicate membership and invitation abuse. 4. Implement pending,
admitted, removed, and banned/blocked states with documented
transitions. 5. Make participant list update in real time. 6. Implement
teacher removal, rejoin policy, admit-all, and end-classroom behavior.
7. Ensure permission updates take effect immediately and server-side. 8.
Add clear UI states for waiting, denied, removed, disconnected, and
ended sessions.

**Exit gate:** an educator can control access from invitation through
removal; unauthorized accounts cannot bypass policy.

### Phase 3 --- Real-time board reliability and named cursors

**Goal:** prove collaborative drawing and presence are reliable.

**Work packages** 1. Document the current event protocol and establish
schema validation. 2. Define board ownership/edit policy and event
authority; do not trust client-supplied sender identity or role. 3. Add
reconnect/backoff, heartbeat, stale connection cleanup, and snapshot
recovery. 4. Add event version/sequence handling and
duplicate/out-of-order behavior. 5. Add named cursors with user ID,
display name, color, normalized board coordinates, and timestamp. 6.
Throttle cursor updates; cursor events are ephemeral and not persisted.
7. Verify cursor transforms remain correct under zoom/pan and different
viewport sizes. 8. Verify student highlight overlay remains separate
from shared board state. 9. Add multi-client tests and browser E2E test
for teacher/student synchronization. 10. Record current single-process
scaling limitations and acceptable MVP load.

**Exit gate:** two or more clients can draw, reconnect, see correct
presence/cursors, and recover the latest authorized board state without
corrupting it.

### Phase 4 --- Lesson persistence and recovery

**Goal:** make the classroom durable before graph/AI work depends on it.

**Work packages** 1. Define versioned lesson schema: board scene,
equations, graph specs, notes, lesson metadata, and owner/access policy.
2. Implement create, save, load, rename, duplicate, and delete/archive
semantics. 3. Implement autosave with debouncing, visible save status,
and conflict/error handling. 4. Define recovery after refresh,
reconnect, backend restart, and interrupted save. 5. Keep transient
cursor/presence state out of durable lesson data. 6. Add migrations and
schema-version compatibility handling. 7. Implement export/import or
PDF/image export only after saved state is reliable. 8. Add retention
and access policy documentation.

**Exit gate:** a lesson round-trips through save/load with board and
equation fidelity; graph schema is ready to be added without redesigning
persistence.

### Phase 5 --- Mathematical object and graph contracts

**Goal:** define stable data contracts before renderer integration.

**Work packages** 1. Define a versioned `MathObject`/`GraphSpec` schema.
2. Separate expression, variables, domain, parameters, display style,
and view state. 3. Define supported expression grammar and function
whitelist. 4. Define graph kinds: 2D Cartesian function,
implicit/parametric if selected, 3D surface `z=f(x,y)`, and later
vector/field types. 5. Define numeric sampling limits, singularity/NaN
handling, clipping, and error states. 6. Define object IDs, ownership,
version, created/updated timestamps, and update semantics. 7. Define
graph event types and permissions. 8. Add JSON schema/type generation or
shared typed contracts where practical. 9. Document
compatibility/versioning rules.

**Exit gate:** graph specs validate and round-trip through API,
database, and WebSocket contract tests independently of a renderer.

### Phase 6 --- 2D and 3D graphing MVP

**Goal:** create, edit, share, and save standard graphs.

**Work packages** 1. Build small prototypes for JSXGraph and Plotly.js;
evaluate 2D/3D support, bundle size, performance, licensing, export, and
accessibility. 2. Record final library choice in ADR; keep Three.js as a
justified extension, not an assumed requirement. 3. Implement
expression-to-graph flow for supported 2D functions. 4. Implement 3D
surface generation from validated `z=f(x,y)` expressions. 5. Add domain
controls, parameter controls, axis/grid/labels, reset view, zoom, pan,
and rotation. 6. Add editable parameters without requiring AI
regeneration. 7. Add graph placement in lesson/workspace and graph
object selection/edit/delete. 8. Synchronize graph specification changes
and agreed view actions. 9. Persist graph specs and restore them on
lesson load. 10. Test invalid expressions, discontinuities,
out-of-domain values, large domains, and slow plots.

**Exit gate:** teacher creates and edits a 2D and 3D graph; students see
the same graph state; saved lessons restore it; limits and errors are
safe and understandable.

### Phase 7 --- Symbolic mathematics service

**Goal:** provide dependable calculations for the supported math scope.

**Work packages** 1. Define supported operations: simplify, solve
selected equation classes, differentiate, and evaluate; add integration
only when tested. 2. Integrate SymPy in a dedicated service/module with
strict input and output schemas. 3. Parse expressions into an
allowlisted representation; never execute arbitrary code. 4. Apply time,
memory, expression-size, recursion, and result-size limits. 5. Define
behavior for unsupported operations, multiple solutions, domain
restrictions, and numerical approximations. 6. Add golden tests with
faculty-reviewed examples and edge cases. 7. Return derivation/steps
only when reliable; clearly mark unsupported or uncertain cases. 8.
Record math-engine version and reproducibility notes.

**Exit gate:** supported operations pass a faculty-reviewed correctness
suite and resource-limit tests.

### Phase 8 --- AI question interpretation and answer pipeline

**Goal:** convert a natural-language question into a validated,
teacher-reviewable answer and graph.

**Pipeline** 1. Receive question and optional context/image only if
image input is explicitly scoped. 2. Classify intent and identify
variables, assumptions, requested graph type, and operation. 3. Ask for
clarification when essential information is missing. 4. Generate a
constrained structured response: interpretation, graph spec, operation
request, solution plan, explanation, and uncertainty. 5. Validate schema
and expression grammar. 6. Call symbolic/numeric math service for
supported calculations. 7. Validate returned calculations and graph
domain. 8. Generate a concise step-by-step explanation grounded in
verified results. 9. Present preview to teacher; require teacher action
before sharing/placing on shared board. 10. Store provenance: original
prompt, interpreted specification, engine/model versions, validation
result, and teacher edits according to privacy policy.

**Safety and reliability** - Do not execute model-generated code. - Do
not accept arbitrary package imports, shell commands, Python, or
JavaScript. - Apply rate limits, token/cost budgets, timeout, and
output-size limits. - Keep API keys server-side. - Treat question text
as untrusted input; it cannot override system policies or tools. - Mark
ambiguous/unsupported answers and allow teacher correction. - Add
prompt-injection, malformed JSON, hallucinated formula, wrong-domain,
and resource-exhaustion tests.

**Initial supported intents:** plot a function; plot a standard 3D
surface; differentiate a single-variable function and plot it; solve
selected elementary equations; find and plot critical points for
supported functions.

**Exit gate:** supported sample questions produce a valid graph spec and
mathematically checked result; unsupported/ambiguous questions fail
safely or request clarification.

### Phase 9 --- Teacher presentation and learning workflow

**Goal:** make the board useful for teaching alongside Google Meet,
without recreating meeting features.

**Work packages** 1. Add presentation/focus mode and teacher-controlled
viewport behavior. 2. Add step-by-step solution reveal and teacher
annotations. 3. Add "place on board" and "keep private" controls for AI
results. 4. Add student request-to-write/question flow if time allows.
5. Add undo/redo behavior for mathematical objects and clarify shared vs
personal actions. 6. Add accessible keyboard operation, focus states,
readable labels, and color contrast. 7. Add export/shareable lesson
artifact after persistence is stable. 8. Collect faculty/student
feedback and prioritize usability fixes.

**Exit gate:** a teacher can present a supported question from prompt
through explanation and shared graph without switching to external
tools.

### Phase 10 --- Advanced calculus and graph interactions

**Goal:** expand beyond the MVP in a controlled, testable sequence.

Recommended order: 1. Select point on a surface and display
coordinates/value. 2. Tangent plane at a selected point. 3. Partial
derivatives and derivative surfaces/curves. 4. Gradient vector and
directional derivative visualization. 5. Contour/level curves and
cross-sections. 6. Double-integral region and volume visualization. 7.
Vector fields and flow/streamline visualization. 8. Additional
parametric/implicit surfaces and supported domain handling.

Each feature requires a mathematical definition, supported-domain
statement, faculty-reviewed examples, renderer interaction design,
persistence/sync behavior, and tests. Do not bundle all advanced
calculus into one release.

### Phase 11 --- Reliability, performance, and managed deployment

**Goal:** demonstrate measured readiness, not assumed scalability.

**Work packages** 1. Define target class size and test matrix (e.g. 1
teacher + 5, 10, and 25 students if those are realistic). 2. Measure
board update latency, cursor latency, message rate, CPU/memory, database
load, graph render time, and frame rate. 3. Test reconnect storms,
server restart, duplicate events, large board scenes, and slow clients.
4. Add observability: structured logs, request/event IDs, health checks,
and non-sensitive error reporting. 5. Verify database backup and
restore. 6. Prefer managed hosting for the FastAPI service, managed
relational database, and managed object storage if needed; configure
production CORS, HTTPS/WSS, secrets, migrations, and backups. Select a
host that explicitly supports persistent WebSocket connections. 7. Test
deployment from a clean environment and document rollback. 8. Run
dependency/license/security checks and remove development credentials.
9. Prepare demo data and a faculty demo script.

**Exit gate:** deployment works from documented steps, backup restore is
proven, and performance claims are supported by recorded measurements.

### Phase 12 --- Release, handover, and maintenance

**Goal:** make the project maintainable after the initial team delivery.

**Work packages** 1. Freeze scope and define release version. 2. Run
full regression and security suite. 3. Confirm documentation matches
actual commands and UI. 4. Publish known limitations and supported math
scope. 5. Assign maintainers for frontend, backend, math/AI, deployment,
and documentation. 6. Tag release and prepare final demo/report. 7.
Create backlog for deferred features and bugs.

**Exit gate:** tagged release, reproducible install/deploy, tested core
flows, complete handover, and known limitations documented.

------------------------------------------------------------------------

## 7. Dependency graph and critical path

The recommended dependency chain is:

`Phase 0 baseline → Phase 1 security/reproducibility → Phase 2 simple board sessions/access → Phase 3 collaboration → Phase 4 persistence + PDF export → Phase 5 graph contracts → Phase 6 2D/3D graph MVP → Phase 7 math service → Phase 8 AI pipeline → Phase 9 teaching workflow → Phase 10 advanced calculus → Phase 11 deployment hardening → Phase 12 release`

Some work can run in parallel: - Documentation, CI, accessibility, and
test harness work can proceed alongside feature development. -
Graph-library spikes can begin during Phase 1, but production graph code
should wait for Phase 5 contracts. - AI prompt/schema experiments can
begin during Phase 5, but must not become a production dependency until
the math and graph contracts are stable. - Advanced calculus must not
block the MVP.

------------------------------------------------------------------------

## 8. Testing strategy

### Test layers

1.  **Unit:** permission policy, email normalization, event validation,
    expression parser/limits, graph-spec validation, math operations,
    serialization.
2.  **API integration:** authentication, invitations, membership,
    lessons, equations, graph endpoints, authorization errors.
3.  **WebSocket contract:** valid/invalid event, sender identity,
    role/permission, room membership, sequence/version,
    reconnect/snapshot, payload bounds.
4.  **Frontend component:** cursor display, graph controls, equation
    editing, save status, waiting-room states.
5.  **End-to-end:** teacher creates room → invites student → admits →
    draws → student sees board/cursor → teacher grants/revokes write →
    creates graph → saves/reloads lesson.
6.  **Math correctness:** faculty-reviewed golden set and edge cases,
    including unsupported expressions.
7.  **Security:** privilege escalation, room ID guessing, revoked
    membership, malformed payloads, injection attempts, rate limits,
    secret configuration.
8.  **Performance:** realistic participant counts and board/graph
    complexity; report measurements rather than unsupported claims.
9.  **Recovery:** browser refresh, network interruption, backend
    restart, database restore.

### Required CI gate

-   Frontend install, typecheck, lint, build, and tests.
-   Backend lint/type checks if configured, unit/integration tests.
-   Schema/contract tests.
-   Dependency and secret scanning.
-   No merge to the release branch when required checks fail.

------------------------------------------------------------------------

## 9. Documentation system

Keep documentation close to the code and update it in the same pull
request as behavior changes.

  ------------------------------------------------------------------------
  File                                  Must contain
  ------------------------------------- ----------------------------------
  `README.md`                           Product summary, features/status,
                                        supported scope, prerequisites,
                                        clean install, local run, tests,
                                        env setup, demo accounts policy,
                                        limitations

  `docs/requirements.md`                User stories, priority,
                                        constraints, non-goals, acceptance
                                        criteria

  `docs/requirements-traceability.md`   Requirement → issue/PR → module →
                                        test → evidence

  `docs/architecture.md`                Component boundaries, deployment
                                        diagram, data flow, trust
                                        boundaries, decisions

  `docs/adr/NNN-*.md`                   Context, decision, alternatives,
                                        consequences, status

  `docs/issue-register.md`              ID, severity, evidence,
                                        reproduction, owner, status, fix,
                                        test, closure

  `docs/api.md`                         REST endpoints, schemas, auth,
                                        errors, pagination/limits

  `docs/websocket-events.md`            Event schema/version,
                                        authorization, payload limits,
                                        ordering, reconnect/recovery

  `docs/math-spec.md`                   Allowed grammar, functions,
                                        domains, numerical limits,
                                        unsupported cases

  `docs/graph-spec.md`                  Versioned graph schema, graph
                                        kinds, parameters, view state,
                                        examples

  `docs/ai-pipeline.md`                 Pipeline, model boundary,
                                        validation, failure states,
                                        privacy, cost/rate limits

  `docs/testing.md`                     Test commands, fixtures, browser
                                        matrix, load scenarios, expected
                                        results

  `docs/deployment.md`                  Environment variables, migrations,
                                        secrets, hosting, backups,
                                        restore, rollback

  `docs/release-checklist.md`           Final verification and sign-off
  ------------------------------------------------------------------------

### Documentation rule

Every feature PR must update: - relevant requirements/status, - API or
event contracts if changed, - tests and run instructions, - issue
register/traceability, - README only when user-facing setup or feature
status changes.

Never write "complete" without a test or verification reference.

------------------------------------------------------------------------

## 10. Team execution and Git workflow

The team-member division is intentionally left open until the team
confirms member count and strengths. Work should be divided by bounded
deliverables, not by broad titles like "do frontend."

Recommended work streams: - **Platform/security:** auth, invitations,
room policy, database migrations, deployment configuration. -
**Collaboration:** event protocol, sync/recovery, presence, named
cursors, multi-client tests. - **Math workspace:** equation/graph
schema, graph libraries, graph controls, persistence. - **Math/AI:**
expression grammar, SymPy service, AI structured output,
validation/correctness set. - **Integration/QA/docs:** E2E tests,
traceability, issue register, demo, documentation and release.

One person should own integration and ensure contracts are agreed before
parallel work begins.

### Git policy

-   Protect `main`; use short-lived feature branches and pull requests.
-   Every issue has acceptance criteria and an owner.
-   PR includes tests, screenshots/video for UI changes, docs update,
    and risk notes.
-   Avoid simultaneous edits to shared contracts without coordination.
-   Use conventional commit prefixes if the team agrees (`feat`, `fix`,
    `docs`, `test`, `refactor`, `chore`).
-   Do not commit secrets, `.env`, local dependency archives, generated
    build output, or personal machine files.

------------------------------------------------------------------------

## 11. Definition of done

A task is complete only when all applicable checks pass:

-   Behavior matches an agreed requirement and acceptance criteria.
-   Backend authorization and validation are enforced server-side.
-   Unit/integration/E2E tests are added or the reason for no automated
    test is documented.
-   Error, empty, loading, disconnected, and unauthorized states are
    handled.
-   Data contracts and migrations are updated when needed.
-   Documentation and traceability are updated.
-   Changes are reviewed and merged.
-   Reproduction/evidence is attached to the issue.
-   Known limitations are explicit.

A phase is complete only when its exit gate is met and the team records
the decision in the project log.

------------------------------------------------------------------------

## 12. Risks and mitigations

  ---------------------------------------------------------------------
  Risk                               Mitigation
  ---------------------------------- ----------------------------------
  Scope expands into a full          Freeze MVP; limit initial graph
  GeoGebra/AI tutor clone            types and AI intents; defer
                                     advanced calculus.

  AI returns plausible but incorrect Use constrained output,
  mathematics                        SymPy/independent validation,
                                     golden tests, teacher review,
                                     uncertainty states.

  Concurrent edits corrupt board     Test current sync model, define
  state                              ownership/versioning, snapshot
                                     recovery; consider CRDT only if
                                     justified.

  Unauthorized classroom access      Server-side membership checks on
                                     HTTP and WebSocket; invitation
                                     policy; privilege escalation
                                     tests.

  Graph rendering freezes browser    Domain/sample limits,
                                     cancellation, throttling,
                                     worker/service isolation where
                                     needed, performance tests.

  Persistence schema becomes         Versioned schemas, migrations,
  incompatible                       round-trip tests, backup/restore.

  Library integration or license     Early spikes, license review,
  surprises                          pinned versions, ADR before broad
                                     adoption.

  Team members work against          Shared types/schema,
  different contracts                contract-first issues, integration
                                     owner, PR review.

  Deployment breaks WebSockets       Verify host support early, test
                                     WSS/reconnect, document
                                     single-instance limits.

  Project claims exceed demonstrated Maintain verified feature matrix
  capability                         and publish test
                                     evidence/limitations.
  ---------------------------------------------------------------------

------------------------------------------------------------------------

## PDF export acceptance requirements

PDF export is an MVP requirement for teachers, not a later optional
enhancement.

-   Export is initiated by the teacher from the saved board/session.
-   The PDF includes the board content visible in the selected export
    scope, with equations and supported graph objects rendered legibly.
-   The teacher can choose the whole board or a defined page/selection
    when the board is larger than a single page.
-   The export identifies the lesson/session and export date without
    exposing private participant data unnecessarily.
-   A failed or partial export shows a useful error and does not claim
    success; the teacher can retry.
-   Automated tests cover empty boards, multi-page content, equations,
    graph objects, long content, and unsupported embedded objects.
-   Export permissions are enforced server-side or through a trusted
    authorized export path; students cannot export teacher-only/private
    content.

------------------------------------------------------------------------

## 13. MVP release checklist

### Classroom

-   [ ] Teacher account creation is controlled and tested.
-   [ ] Student registration/login works.
-   [ ] Invite/admit/remove and email policy are enforced server-side.
-   [ ] Participant list and named cursors update correctly.
-   [ ] Unauthorized and revoked users cannot read/write room state.

### Board and math

-   [ ] Excalidraw works from a clean install.
-   [ ] Board synchronization, reconnect, and snapshot recovery pass.
-   [ ] Equation create/edit/move/delete is synchronized and persisted.
-   [ ] 2D and 3D graph specs validate, render, edit, sync, save, and
    reload.
-   [ ] Graph errors and resource limits are handled.

### AI

-   [ ] Supported question types are listed.
-   [ ] AI output is structured and validated.
-   [ ] Mathematical operations are computed/checked by the math
    service.
-   [ ] Teacher reviews before sharing.
-   [ ] Unsupported/ambiguous inputs fail safely.
-   [ ] API keys, prompts, limits, and privacy behavior are documented.

### Release

-   [ ] CI passes.
-   [ ] E2E/security/math tests pass.
-   [ ] Backup and restore are verified.
-   [ ] Production secrets/configuration are safe.
-   [ ] README, API, event, graph, math, AI, testing, and deployment
    docs are current.
-   [ ] Demo and known limitations are prepared.

------------------------------------------------------------------------

## 14. Immediate next actions

Do these before assigning feature work: 1. Freeze this document as the
proposed roadmap and review scope with the faculty/team. 2. Run Phase 0
against the current branch and add exact evidence to the issue register.
3. Decide the educator provisioning and email invitation policy. 4.
Verify the Excalidraw dependency and clean-clone install. 5. Agree on
the initial supported 2D/3D graph types and math operations. 6. Create
Phase 1 issues with owners and acceptance criteria. 7. Do not begin
production AI integration until graph/math contracts are approved.

**Final guiding rule:** deliver a secure, recoverable, synchronized
classroom first; then add dependable graphing; then add AI as a
validated assistant; then expand calculus and deployment scale.

## Pre-M9 release gate · independent M8.S9

**NO-GO** on immutable main `e440de4cfe01713fc8c08f2b6cf8cc40501c36f4`, despite [7/7 hosted CI jobs](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/50587049197). The [independent acceptance report](docs/audits/closure/m8-s9-final-acceptance.md) and [consolidated register](docs/audits/pre-m9-defect-register.md) record demonstrated discrepancies and the owner/native Safari and trackpad sign-off still needed. Repair confirmed defects separately, verify an immutable new SHA, and obtain explicit acceptance before M9. Neon, Brevo, external deployment, final branding and the future mathematics Library remain deferred.

The [second independent audit](docs/audits/closure/m8-s9-ultra-audit.md) on that same unchanged application confirms graph Undo can discard annotations even when the graph itself returns. It adds four scoped calculus/geometry findings (S9-U-01 through S9-U-04) to the register. The verdict remains **NO-GO** pending repair and actual owner acceptance.


## M8 repair candidate / M9 gate · 2026-12-22

R0–R7 were reviewed sequentially; the [R8 candidate and decision](docs/audits/closure/m8-r8-final-gate.md) separates offline M9 design from production work, private classroom trial and public launch. No M9 application code is authorized by earlier green snapshots. Integrate the exact repaired M8 base only after the remaining candidate checks and native owner sign-off.

**2026-12-22, M8 R8 phone save:** resolving a lesson save no longer shifts the board out from under a drawing finger on compact screens. The [R8 report](docs/audits/closure/m8-r8-final-gate.md#a-phone-save-must-not-move-the-board-under-a-drawing-finger) records real touch-path, peer-paint, responsive and keyboard checks. M9 production implementation remains on hold pending final acceptance.
