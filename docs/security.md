# Security and Configuration Model

This document describes the controls implemented across Milestone 2, the
reasoning behind them, and what is deliberately still missing.

## 1. Identity and sessions

| Control | Implementation |
| --- | --- |
| Password storage | scrypt, per-user 16-byte salt, `n=2^14, r=8, p=1`, constant-time comparison |
| Access tokens | HS256 JWT with `sub`, `ver`, `iat`, `exp` — deliberately no role claim |
| Token lifetime | `JWT_EXPIRE_MINUTES` (default 480 = 8 hours); no refresh tokens |
| Revocation | `POST /auth/logout` increments `users.token_version`; every token carries the version it was issued with, so all outstanding tokens die immediately |
| Signing secret | **Required.** Startup fails if `JWT_SECRET_KEY` is missing, shorter than 32 characters, or equal to a previously published default |
| Unknown-account login | Always performs one scrypt derivation, so a missing account does not answer measurably faster |

### Accounts are role-neutral

There is no teacher account and no student account. Registration takes a name,
any syntactically valid email address and a password; it asks for no role and
imposes no domain restriction. Authority is never a property of the account — it
is resolved per room on every request, so a stale token cannot encode a privilege
that has since changed.

An account may be provisioned out of band when a deployment needs to set a
password without public registration:

```bash
cd backend
export JWT_SECRET_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')"
.venv/bin/python -m app.cli provision-account \
  --email someone@example.com --name "A. Person"
```

This creates the account, or resets an existing account's password and bumps its
token version so old sessions must re-authenticate. It confers no role, because
there is none to confer. `provision-teacher` remains accepted as an alias so
older scripts keep working; it behaves identically.

## 2. Session access policy

- Any authenticated account may create a **room**, and becomes its **host**. Host
  authority belongs to that room only: hosting one room grants nothing in
  anyone else's, and the same account can host one room while participating in
  another. `room_code` is a human-readable label (`MATH-1234`) and is **not** a
  credential.
- Entry requires an **invitation token** (M8.S2): a signed credential in the
  versioned format `invc1.<invitation-uuid>.<expires-epoch>.<hmac>`, signed with
  `HMAC-SHA256(settings.jwt_secret_key)` over the identifier and expiry. The
  server still stores only a SHA-256 hash of the full credential
  (`room_invitations.token_hash`); no raw secret is stored. Outstanding legacy
  opaque tokens (`secrets.token_urlsafe(32)`) remain joined by hash lookup, but
  cannot be re-derived for retrieval — the host regenerates to obtain a
  reproducible link.
- `POST /rooms/{id}/invitations` issues a new credential and revokes the previous
  one (optimistic `expected` guard remains).
- `GET /rooms/{id}/invitations/current` (host only) returns the current active
  credential again, derived from the stored invitation row (id + expiry + HMAC),
  so reopening the Invite dialog, reloading the browser or opening another host
  tab yields the same link without rotating it. Responses carry
  `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. Participants get
  `403`; no active credential returns `409`. Copying never rotates; only
  regeneration rotates.
- `DELETE /rooms/{id}/invitations` revokes all active invitations.
- Invitations expire after `INVITATION_TTL_HOURS` (default 24) and stop working
  when the session ends.
- A valid invitation only places the person in the **waiting room**. Board
  content requires the host to admit them.
- Waiting entries are pruned after `WAITING_ENTRY_TTL_MINUTES` (default 30) and
  notified with `ADMISSION_DECISION` (`EXPIRED`) then socket close `4001`; a
  stale waiting row is never admissible. The queue is capped at
  `WAITING_ROOM_CAPACITY` (default 50). Admitted members are capped at
  `ROOM_MAX_ADMITTED_MEMBERS` (default 100, env-overridable), enforced under the
  room lock in admit-one (`409`) and admit-all (skips over-capacity entries);
  existing admitted members are grandfathered. Concurrent sockets are bounded by
  `ROOM_MAX_SOCKETS_PER_ACCOUNT` (default 4) and `ROOM_MAX_ROOM_SOCKETS`
  (default 200); new connections above the cap get `ERROR CONNECTION_CAPACITY`
  and close `1013`.
- **Denial is persistent.** A denial is written to `room_join_denials` before the
  member row is deleted, and `POST /rooms/join` consults it. Without that record
  the next join with a still-valid invitation re-created a WAITING entry, so the
  host had to deny the same person repeatedly. Denial is scoped to the room and
  lasts for its lifetime; a host who changes their mind starts a new room.
  Rejoining after *removal* (rather than denial) still works, and returns the
  person to the waiting room.
- Host actions (admit, deny, remove, end, permissions, invitations) require
  `Room.owner_id == user.id` via `require_room_host()`. Nothing else is trusted
  for this — not the account, and not the legacy `room_members.role` column,
  which the migration in `0004_role_neutral_accounts` rewrites to `MEMBER` and
  which no code may read. A test writes the old `EDUCATOR` label onto a
  non-owner's row and asserts the API still refuses them.

Unknown, expired, revoked, and session-ended invitations all return the same
generic `404`. Absent rooms and rooms the caller cannot see also return the same
`404`, so responses cannot be used to enumerate sessions.

### Board permissions

Two flags, both owned by the server row (`room_members`), never by the client:

| Flag | Default on join | Meaning |
| --- | --- | --- |
| `can_write` | `false` | May replace the shared board. Enforced on `BOARD_UPDATE`, `OBJECT_MOVED`, `OBJECT_DELETED` and `EQUATION_CREATED`; the durable lesson stays owner-only. |
| `can_highlight` | **`true`** | May **point with the laser** and draw on the highlight layer. Enforced on `HIGHLIGHT_UPDATE`. |

`can_highlight` is the laser/highlighting permission: there is no separate
`can_laser` field. The laser is the one Excalidraw tool that draws a transient
trail instead of an element, so it is the only interaction a non-writer gets, and
one flag covering "pointer + highlight" keeps the model to a single concept.

**Admission default.** `POST /rooms/join` seeds `can_highlight = true`; admitting
a member only flips `admission_status` and never touches the flags, so an
admitted participant can point immediately and still cannot edit. The host can
turn the laser off per participant (`PATCH …/permissions {can_highlight:false}`);
the value survives re-admission and is not changed by granting or revoking
writing. Raising a hand only publishes the request queue and never changes either
flag.

The host always keeps both flags in their own room. Because nothing short-circuits
on a role label any more, ownership itself guarantees this: `can_member_write()`
and `can_member_highlight()` take the room and return true for the host
unconditionally, and `PATCH …/permissions` refuses to revoke either flag from the
host (400). A blanket revoke skips the host explicitly.

**The client never infers a permission.** Every `BOARD_SNAPSHOT` carries a
`viewer` block — the server's own answer about the connection that is receiving
it, computed by the same `can_member_write()` / `can_member_highlight()` that
authorise the events. The client adopts it verbatim; it is not merged with
anything local. Two reasons:

- **Recovery.** A participant's board appears as soon as the REST response says
  they were admitted, which can be a moment before their new socket is
  registered. A `PERMISSION_CHANGED` broadcast inside that gap reaches nobody.
  The snapshot is what puts that client back on the truth.
- **Ordering.** The snapshot is sent *before* the socket joins the broadcast set,
  so any frame that arrives afterwards is strictly newer and wins. Registering
  first would let a `PERMISSION_CHANGED` overtake the snapshot and be overwritten
  by stale data.

`test_websocket.py::test_reconnect_snapshot_recovers_a_permission_granted_while_offline`
pins this: it grants writing with no participant socket open, then connects and
asserts both the snapshot and a real accepted `BOARD_UPDATE`.

### M5 traceability

Every row below is backed by a test that would fail if the behaviour regressed;
"browser" means the two-profile Chrome suite, not a source assertion.

| Requirement | Implementation | Test | Browser evidence |
| --- | --- | --- | --- |
| Host-only three-dot menu, no permanent buttons on every row | `StudentRowMenu.tsx`, `StudentList.tsx` | `frontend/src/permissionMenu.test.ts` | "row menu states both permissions and is keyboard operable" |
| Menu dismissible by keyboard and outside click, focus returned | same | `permissionMenu.test.ts` | same check (Escape + outside click) |
| Raise-hand queue, host-only resolution | `PermissionPanel.tsx`, `RESOLVE_HAND` | `handRequestPanel.test.ts`, `test_permission_authority.py::test_raising_a_hand_grants_nothing` | "a hand raise grants nothing and the two views stay in sync" |
| Admission enables the laser by default | `POST /rooms/join` seeds `can_highlight` | `test_admission_turns_on_the_laser_but_not_writing` | "the waiting room states the laser default, and admission grants it" |
| Admission does **not** enable writing | same | same test | same check ("Participant · View only") |
| The host can disable the laser explicitly, and it stays off | `PATCH …/permissions {can_highlight:false}` | `test_disabling_the_laser_survives_re_admission_and_write_changes` | "the host can turn the laser off, and it stops immediately" |
| Writing permission independent of the laser | separate `can_write` | `test_revoking_writing_keeps_the_default_laser` | "writing is granted and revoked without touching the laser" |
| Revoked writing returns to a non-writing state | `viewModeEnabled`/pointer mode | `test_grant_affects_one_student_and_revoke_restores_read_only` | same browser check |
| Participants cannot grant themselves or a peer | `require_room_host` on the PATCH | `test_only_the_owner_may_change_permissions` | participant UI has no controls (M6 suite "the student UI offers no save or export controls") |
| Signed-out invite signs in and returns to the invite | `Home.tsx`, `Login.tsx` | `permissionMenu.test.ts` | "a signed-out invite visitor signs in and returns to the invite" |
| No demo/local stub fallback | join requires authentication | same | same check (waiting room, not a stub room) |
| Laser tool really draws, and leaves nothing behind | pointer mode, `canUseLaser` | `productPolish.test.ts`, `lessonWorkflow.test.ts` | "the admitted student actually sees a laser trail" (fades to 0.000 %), "laser use creates no elements and triggers no save" |

**Client rendering.** A writer gets the normal board. A non-writer with the laser
runs in *pointer mode*: Excalidraw's `viewModeEnabled` pans on every drag (so the
laser tool could be selected but never draw in 0.18.1), therefore pointer mode
keeps view mode off, hides the editing UI, forces the laser tool, and the page
reverts any local scene change it did not receive from the server. A non-writer
whose laser was revoked gets plain `viewModeEnabled` — pan and zoom only.

### Lesson files

Image bytes are stored in `lesson_files`, one row per `(lesson, file_id)`, and
served by `GET /rooms/{id}/lesson/files/{file_id}` with the same owner-only rule
as the lesson: an admitted participant who is not the host gets 403, a stranger 404. Uploads accept only
PNG/JPEG/GIF/WEBP, verify the magic bytes against the declared type, cap a file
at 2 MB and a lesson at 10 MB, and restrict the file id to `[A-Za-z0-9_-]{1,64}`
so it can never be a path. SVG is refused because it is a document that can carry
script. Responses carry `Cache-Control: private, no-store` and `nosniff`.

## 2a. Verified email and domain-restricted rooms

This is the one place in the product where an account is judged by something
other than a password, so the boundaries are stated before the mechanism.

**What a verified address proves.** That whoever holds the account can read mail
sent to that address. Nothing else. It is not proof of enrolment, employment,
identity or affiliation, and no surface in the product or the documentation
describes it as such. An alumnus with a still-live address, a shared departmental
inbox, or a compromised mailbox all satisfy it equally. A host who needs to know
*who* someone is still has to look at them.

**Registration stays unrestricted.** Any syntactically valid address registers,
signs in, hosts rooms and joins unrestricted rooms without ever confirming
anything. Verification is not a gate on the product; it is a condition one room
can choose to impose on itself.

### Verification flow

| Property | Implementation |
| --- | --- |
| Token | 32 bytes from `secrets.token_urlsafe` |
| Storage | SHA-256 hex only (`email_verification_tokens.token_hash`, unique index). A database leak yields no working links. |
| Single use | Claimed with a conditional `UPDATE … WHERE consumed_at IS NULL` and `rowcount == 1`, so two tabs cannot both succeed |
| Expiry | `EMAIL_VERIFICATION_TTL_HOURS` (default 24), checked on read |
| Re-issue | Issuing a new token deletes the previous row, so "the newest link wins" is a property of the data |
| Address binding | The row records the address the mail went to; if the account's email changed since, the link is refused rather than confirming an address it never reached |
| Rate limits | 5 requests / 15 min per account; 20 confirmations / 15 min per client address |
| Responses | `sent` / `already_verified` on request; `verified` / `invalid` / `expired` / `already_verified` on redeem. `invalid` covers unknown, malformed and already-consumed alike. |
| Never returned | The token is not in any HTTP response and not in the audit log. |

`POST /auth/email/verification` requires authentication: it sends mail to the
caller's own address and nothing else. `POST /auth/email/verify` does **not**,
because the link may be opened on a device that was never signed in — the token
is the credential. It returns the account only when the caller is already
authenticated as that account, so a link opened on someone else's machine does
not print a name and an address.

### Delivery

`EMAIL_DELIVERY_MODE` is explicit rather than an implicit fallback, because "we
tried to send an email" and "we printed a link to a console" must never be
confused:

| Mode | Behaviour |
| --- | --- |
| `smtp` | A real relay via stdlib `smtplib`. The only mode allowed in production. Requires `SMTP_HOST` and `SMTP_FROM`; `SMTP_USE_TLS` (implicit, usually 465) and `SMTP_USE_STARTTLS` (upgrade, usually 587) are mutually exclusive. |
| `console` | Development and tests: the link is written to stdout. Refused outright when `APP_ENV=production`, because a link in a log proves nothing about mailbox ownership. |
| `disabled` | No delivery. Unrestricted rooms keep working; hosts cannot switch on a restriction, because it could not be enforced. |

The default is `console` outside production and `disabled` inside it, so an
unconfigured deployment degrades to "no verification possible" rather than
failing to boot.

`console` writes to stdout, not through `logger`. The logging pipeline redacts
anything shaped like a credential — correctly — so a logged `token=` arrives as
`[REDACTED]`. Weakening that rule to make a development convenience work would be
the wrong trade, so the mode that is *defined* as writing to the console writes to
the console.

No commercial provider and no SDK: `smtplib` covers the requirement and works
with whatever relay an operator already runs. Nothing here needs a paid service.

### Room policy

`rooms.join_domain_policy` is `OPEN` (default) or `EMAIL_DOMAIN`, and
`room_allowed_domains` holds the allowlist as rows with a
`UNIQUE(room_id, domain)` constraint rather than a comma-separated string.

- A restricted room requires a **verified** address whose domain is **exactly**
  one of the allowlist entries.
- Comparison is whole-domain equality on a canonical form: lowercase ASCII, no
  trailing dot, punycode required for internationalized names.
  `email.endswith(allowed)` is the bug this design exists to avoid — it accepts
  `mathclass.edu.attacker.com`, a domain an attacker can register and read. Even
  the boundary-correct suffix form would admit subdomains, which nobody asked for.
- An unverified address is a **different** refusal from a wrong-domain one,
  because the remedy differs: verify, versus this room is not for you.
- The host is exempt. A room whose owner cannot enter it is a support incident,
  not a security win.
- A restricted room with an empty allowlist fails **closed**.
- The policy is enforced at every entry point: `POST /rooms/join`, admission
  (`POST …/admit`), admit-all (which skips non-matching people and leaves them
  waiting), and WebSocket connection. The reconnect check applies only to someone
  who is not already admitted.
- **Forward-only.** Tightening the policy never ejects anyone already admitted;
  the response reports `admitted_outside_policy` so the host can decide. Ending
  someone's lesson because a setting changed is a worse failure than the mismatch
  it would fix.
- Enabling a restriction when `email_delivery_available()` is false returns
  `409`: a rule that cannot be checked must not be storable, or the host would
  believe the room is limited to an institution while it is limited to nothing.

The host-only roster fields `email_verified` and `domain_matches_policy` are
omitted for every other viewer: a participant has no admission decision to make
and no business knowing whether a classmate confirmed their address.

### What is still not claimed

- A verified address does not identify a person. Two people can share one inbox.
- There is no re-verification schedule: once confirmed, an address stays
  confirmed. If a host needs stronger assurance, that is a different feature.
- An account's email cannot be changed in the product, so the "address changed
  after the link was sent" path is defended in code and tested, but is not
  reachable through the UI today.

## 3. Real-time channel

- The WebSocket URL carries **no credential**. The client exchanges its bearer
  token for a single-use ticket (`POST /auth/ws-ticket`), then sends
  `{"type":"AUTH","ticket":"…"}` as the first frame within 10 seconds.
- Tickets are opaque, expire after 60 seconds, are redeemed atomically, and are
  bound to the user's `token_version`, so logout invalidates unused tickets.
- Authorization is re-read from the database for **every** inbound message.
- Waiting-room sockets only accept `PING`; anything else returns
  `WAITING_ADMISSION`, so an unadmitted participant cannot read board state.
- Malformed frames produce an `ERROR` and keep the socket open; teardown runs in
  a cancellation-shielded `finally`, so presence cannot be left stale.
- Client-supplied numbers (`x`, `y`, `scale`, `rotation` on equations and object
  moves) must be finite. `NaN`/`Infinity` and non-numeric values are rejected
  with `INVALID_PAYLOAD` rather than coerced, because `float("abc")` used to
  raise out of the receive loop and drop the sender's connection silently.
- A fault inside a connection handler is logged as `ws_connection_fault` /
  `ws_waiting_fault` with the exception type and identifiers - never the frame.
- Ending a session notifies and closes every admitted and waiting socket, then
  releases the room's board, equations, and highlights.

## 4. Payload budgets

| Limit | Default | Variable |
| --- | --- | --- |
| Frame size | 2,000,000 B | `WS_MAX_MESSAGE_BYTES` |
| Board update | 1,000,000 B | `BOARD_UPDATE_MAX_BYTES` |
| Board elements | 5,000 | `BOARD_MAX_ELEMENTS` |
| Aggregate room state | 4,000,000 B | `ROOM_SNAPSHOT_MAX_BYTES` |
| Graph event | 16,000 B | `GRAPH_EVENT_MAX_BYTES` |
| Graph annotation event | 32,000 B | `GRAPH_ANNOTATION_EVENT_MAX_BYTES` |
| Annotations per room | 2,000 | `GRAPH_ANNOTATION_MAX_PER_ROOM` |
| Points per stroke | 500 | `GRAPH_ANNOTATION_MAX_POINTS_PER_STROKE` |
| Points per room | 40,000 | `GRAPH_ANNOTATION_MAX_TOTAL_POINTS` |
| Annotation label | 200 chars | `GRAPH_ANNOTATION_MAX_TEXT_CHARS` |
| Annotation coordinate | ±1e6 | `GRAPH_ANNOTATION_MAX_COORDINATE` |
| Graph updates | 10/s, burst 20 | `GRAPH_UPDATE_RATE_PER_SECOND`, `GRAPH_UPDATE_BURST` |
| Message rate | 30/s, burst 60 | `WS_MESSAGE_RATE_PER_SECOND`, `WS_MESSAGE_BURST` |

Budgets are checked **before** shared state is touched, so a rejected message is
discarded whole. Board budgets were derived from measured payloads: a typical
100-element board is ~57 KB, a heavy 606-element board (with freehand strokes)
~363 KB, and an extreme 1,510-element board ~890 KB.

## 4a. Graph expressions

A graph expression is **untrusted text that is never executed**. The controls, in
order of importance:

| Control | Detail |
| --- | --- |
| No evaluator on the server | The parser produces a tuple tree. There is no `eval`, `exec`, `compile`, `import`, attribute access or generated source anywhere in the path. |
| Whitelist, not blacklist | Only `x`, declared parameters, `pi`, `e`, thirteen functions and `+ - * / ^ ( )` exist. Everything else is an unknown identifier or an unexpected character. |
| Bounded before it is walked | 512 characters, 256 AST nodes, 32 levels of nesting. Depth is enforced *during* parsing, so `((((…))))` and `-----x` are refused at the limit rather than building a deep tree first. |
| Two independent validators | The client parses for feedback; the server re-parses every expression before accepting or broadcasting it. Client validation is never trusted. |
| Nothing rendered is stored | No AST, no sample array, no SVG, no screenshot. A stored graph cannot carry executable or unbounded data. |
| Labels and colours are inert | Labels are plain text (≤ 80 chars, rendered as text, no markup). Colours must match `^#[0-9a-fA-F]{6}$`, so a value like `#fff;}body{…` is simply an invalid colour. |
| Two buckets for two workloads | Graph events are throttled separately from general frames, so a slider drag cannot exhaust the board's budget on the same connection. |
| The CSP is a second layer | The frontend ships `script-src 'self' blob: 'wasm-unsafe-eval'` with no `unsafe-eval`, so an `eval`-based expression engine could not run even if one were introduced. This is also why `function-plot` was rejected as a renderer (ADR-007). |

Graph edits require `can_write`; `GRAPH_VIEW_PUSH` additionally requires room
ownership. Permission is re-read from the database on every frame, so a revocation
applies immediately. A laser is a client-side pointer overlay with no graph code
path, and a test asserts that cursor activity leaves the collection byte-identical.

**Graph annotations are board content, so a durable mark requires `can_write`.**
The one exception is deliberate and does not widen that permission: the
highlighter a `can_highlight` participant may use travels on `HIGHLIGHT_UPDATE`
with a `graphId`, is never persisted, and is dropped on reconnect. Authorship is
server-assigned (`authorId`, `authorName`, `createdAt` are overwritten from the
session, never trusted from the payload), coordinates must be finite and inside
±1e6, points must be `[x, y]` pairs, and the per-room ceilings above are checked
before anything is stored. A refused mark is echoed back with its `annotationId`
so the sender removes exactly the mark that was rejected rather than keeping one
the room never accepted.

## 5. Snapshot authority and state loss

The server holds board state in memory only. Snapshots therefore carry explicit
authority metadata:

```json
{ "authority": "server", "epoch": "<process id>", "version": 7, "stateLost": false }
```

- `epoch` changes when the server process restarts.
- `stateLost` is true when the database says the room once held content but this
  process has none — i.e. the board was lost with the previous process.
- `version` is only comparable **within one epoch**. A restart resets the counter,
  so the client compares versions only inside an epoch; across epochs it treats
  the incoming snapshot as authoritative: empty means loss, different content
  means a conflict for the user to resolve, identical content applies silently.
  (Comparing across epochs marked every post-restart snapshot "stale" and froze
  clients on outdated content.)
- Ordering uses **this server counter**, never Excalidraw's `getSceneVersion`.
  The scene version is a hash of element versions and drops when elements are
  deleted, so ordering on it mis-classified legitimate snapshots as stale. The
  scene version is still used for the one question it answers correctly: "are
  these two boards the same content?" during conflict resolution.

The client never silently ignores an empty authoritative snapshot. When the
server is empty and the local board has content it raises a visible banner with
three explicit choices: **Upload my board**, **Reload from server**, **Retry
sync**. Nothing is erased or overwritten without the user choosing.

**Durable lesson storage is not implemented.** A restart loses the board, and the
UI says so rather than implying recovery. The `Room.board_had_content` marker and
the `lessons` table are the integration points for Milestone 6.

## 6. Logging and redaction

- `mathclass.request` logs method, path (never the query string), status,
  duration, and a request id.
- `mathclass.audit` records security-relevant actions: `session_created`,
  `join_requested`, `member_admitted`, `member_denied`, `member_removed`,
  `permissions_changed`, `write_revoked_all`, `meeting_ended`,
  `invitation_created`, `invitations_revoked`, `login_succeeded`,
  `login_failed`, `logout`, `account_registered`, `account_provisioned`.
- `mathclass.protocol` records rejected frames with the code, event type,
  measured size, and identifiers — never the payload.
- Redaction is attached to log **handlers**, not to loggers. Python applies a
  logger filter only to records emitted by that logger directly, so every named
  logger in this app bypassed a root-logger filter. Handlers (including uvicorn's,
  which are created before the app starts) now carry the filter.
- A `RedactingFormatter` scrubs the fully rendered record, so credentials inside
  exception tracebacks are removed as well — a filter alone only sees
  `record.getMessage()`, before the traceback is appended.
- Rules cover `Bearer …` headers, JWT-shaped strings, `token=`/`password=`/
  `secret=`/`ticket=`/`authorization=` pairs, JSON credential fields, and
  credential-bearing page paths such as `/join/<token>`, `/invite/<token>` and
  `/invitation/<token>` (M8.S2 C-10: FastAPI-served frontend page routes reach
  backend access logs; the path segment is replaced with `[REDACTED]`).
- Request logs contain the **path only**, never the query string.

## 7. HTTP headers and documentation exposure

Every response carries:

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: no-referrer`
- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Resource-Policy: same-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
- `Content-Security-Policy` — `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` for API routes
- `Strict-Transport-Security` only when `ENABLE_HSTS=true`

`/docs`, `/redoc`, and `/openapi.json` are **enabled in development and disabled
when `APP_ENV=production`**, unless `ENABLE_API_DOCS=true` explicitly opts back
in. Documentation routes use a separate CSP that allows the Swagger CDN and
inline styles, which those UIs require; the API CSP allows neither.

### Content-Security-Policy for the frontend

The SPA is served separately from the API, so its CSP belongs on the static host,
not on these responses. The policy is generated by
`frontend/src/security/csp.ts` and injected into the production HTML by a Vite
plugin when `VITE_CSP=1`:

```
default-src 'self';
script-src 'self' blob: 'wasm-unsafe-eval';
worker-src 'self' blob: data:;
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
font-src 'self' data: https://esm.sh;
connect-src 'self' <api-origin> <ws-origin>;
object-src 'none';
base-uri 'none';
form-action 'self'
```

Each allowance was measured against the production bundle, not assumed:

| Allowance | Evidence |
| --- | --- |
| `worker-src blob: data:` | `image-blob-reduce` builds workers from `data:text/javascript;base64,…` and blob URLs |
| `script-src blob:` | the main bundle calls `new Worker(e, {type:'module'})` |
| `script-src 'wasm-unsafe-eval'` | Excalidraw compiles a WASM codec while decoding a pasted image; without it the console logs `script-src blocked wasm-eval`. Permits WASM only — `eval`/`new Function` remain blocked |
| `style-src 'unsafe-inline'` | 5 × `createElement('style')` — Excalidraw injects styles at runtime |
| `font-src data:` | MathLive embeds `data:font/woff2;base64,…` faces |
| `font-src https://esm.sh` | Excalidraw 0.18 resolves its handwriting/UI fonts to `https://esm.sh/@excalidraw/excalidraw@<ver>/dist/prod/fonts/…` and always appends that CDN as a fallback. Blocking it made every font request fail (460 blocked requests, text in a fallback face). Self-hosting was tried first: `EXCALIDRAW_ASSET_PATH` is ignored for these URLs, so the CDN has to be allowed |
| `img-src blob: data:` | pasted images and canvas exports |
| no `'unsafe-eval'` | the bundle contains zero `eval(` / `new Function` |

`frame-ancestors` cannot be delivered by a `<meta>` tag, so it must come from the
HTTP response header at the edge (the API already sends it).

**Browser-verified, still opt-in.** The policy was exercised in headless Chrome
against a `VITE_CSP=1` production build with the real backend: load, host login,
room creation, invitation issue, board load, second-account registration,
invitation join, waiting room, admission, drawing with cross-client sync, LaTeX
rendering on both clients, and an image paste through the real system clipboard.
Result: **0 CSP violations, 0 page errors, 0 failed requests**. It stays opt-in
because `connect-src` is baked from `VITE_API_URL` at build time, so each
environment must build with its own API origin; enabling it by default would ship
a policy pointing at `localhost`. The policy itself is also covered by unit tests
(`src/security/csp.test.ts`).

## 8. Decisions on known limitations

Each item below is either fixed in Milestone 2 or explicitly deferred, with the
milestone it belongs to. None is silently marked as resolved.

| Issue | Decision | Where |
| --- | --- | --- |
| Malformed equation/object numbers dropped the sender's socket | **Fixed.** Finite-number validation with an `INVALID_PAYLOAD` error; the socket survives. | M2 |
| Connection faults were swallowed with no log | **Fixed.** `ws_connection_fault` / `ws_waiting_fault` records exception type and ids only. | M2 |
| Ending a session leaked its in-memory state and left sockets open | **Fixed.** `close_room` notifies, closes, and clears the room. | M2 |
| Denial was not sticky | **Fixed.** `room_join_denials` outlives the member row and blocks re-entry for the room's lifetime. | M2 |
| Snapshot ordering used the Excalidraw scene hash | **Fixed.** Ordering uses the server counter; the scene hash is used only for content equality. | M2 |
| "Reload from server" discarded local work on a single click | **Fixed (mitigated).** The action now needs a second, explicitly labelled confirmation click; the banner still explains both choices. Richer recovery UX (side-by-side preview, undo) is deferred. | M2 (guard) / M5 (UX) |
| CSP is opt-in | **Accepted, browser-verified.** A `VITE_CSP=1` production build was driven in headless Chrome through load, login, session creation, invitation join, waiting room, admission, drawing with cross-client sync, LaTeX rendering, and a real-clipboard image paste: 0 violations, 0 page errors. Two allowances were added as a result (`font-src https://esm.sh`, `script-src 'wasm-unsafe-eval'`); self-hosting the fonts was attempted and does not work because the library ignores `EXCALIDRAW_ASSET_PATH`. It stays opt-in because `connect-src` is baked from `VITE_API_URL` at build time, so each deployment must build with its own API origin. Enabling it per environment is a deployment step. | M11 |
| Single-process in-memory rooms, tickets, and rate-limit buckets | **Accepted, deferred.** Correct for the current single-process deployment; `uvicorn --workers N` would partition rooms and multiply limits by N. Moving to a shared store is a scaling decision that belongs with deployment. | M11 |
| Proxy address handling / trusted forwarded IPs | **Accepted, deferred.** Rate limiting keys on `request.client.host`. Behind a proxy, operators must run uvicorn with `--proxy-headers --forwarded-allow-ips=<proxy>`; the app deliberately does not trust `X-Forwarded-For` on its own, because trusting it without a known proxy lets any client forge its own bucket key. Requires a real proxy topology to verify. | M11 |
| No durable lessons | **Done (M6.1–M6.4).** Lessons are stored, versioned and owner-gated; the classroom autosaves them and restores them on open, and a backend restart is recovered instead of being reported as `stateLost`. See `docs/lessons.md`. Participants still have live-only access: every lesson endpoint answers 403 to an admitted member who is not the host and 404 to a stranger, so a participant cannot overwrite the host.s saved copy even with board write permission. Images are not persisted. | M6 (done) |
| PDF export authorization | **Client-side and owner-only.** Export runs in the host.s own browser from the scene that page already holds, so no endpoint is added and no server-side read is bypassed. The control is gated by `canPersist` (authenticated **and** the room host), the same rule the lesson endpoints enforce; participants have neither the control nor the lesson data. Nothing is sent to a third party: the only requests are for the app's own KaTeX font files. | M6 |
| No email delivery | **Accepted.** Invitations are links the host shares manually. | M3 |
| Room codes are labels | **Accepted.** They no longer grant access; old `/classroom/MATH-####` links cannot join. | M2 (by design) |
| Audio/WebRTC | **Removed in Milestone 3.** Calls are handled by Google Meet. The server no longer accepts `AUDIO_STATE`, `HOST_MUTE_USER`, `HOST_MUTE_ALL`, `RTC_OFFER`, `RTC_ANSWER`, or `RTC_ICE_CANDIDATE`; each is answered with `UNSUPPORTED_EVENT` and the socket stays open. Snapshot payloads no longer carry `audioStates`, no media state is retained in memory, and the client no longer renders microphone, speaker, or mute controls. | M3 (done) |

## 9. Verification commands

Run these from the repository root. They are the commands CI runs.

```bash
# Backend: locked install + full suite
cd backend
python3 -m venv .venv
.venv/bin/pip install --require-hashes -r requirements.lock
.venv/bin/python -m pytest -q

# Frontend: clean install, lint, tests, production build
cd ../frontend
npm ci
npm run lint
npm test
npm run build
```

```bash
# CSP injection (opt-in) and inspection of the built HTML
VITE_CSP=1 VITE_API_URL=https://api.example.edu npm run build
grep -o 'Content-Security-Policy[^>]*' dist/index.html | head -1
```

```bash
# Production-mode smoke test: headers present, docs closed
cd ../backend
APP_ENV=production \
JWT_SECRET_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')" \
  .venv/bin/uvicorn app.main:app --port 8000

curl -sI localhost:8000/health | grep -iE 'x-frame-options|content-security-policy|x-content-type-options'
curl -s -o /dev/null -w '%{http_code}\n' localhost:8000/docs      # expect 404
curl -s -o /dev/null -w '%{http_code}\n' localhost:8000/openapi.json  # expect 404
```

Expected: `pytest` reports 117 passed, `vitest` reports 44 passed, `/docs` and
`/openapi.json` return 404 under `APP_ENV=production` unless
`ENABLE_API_DOCS=true` is set explicitly.


## S8 production mount and local configuration

`backend/.env.local` is a development convenience only. FastAPI does not read it
when `APP_ENV` selects production, test or another nondevelopment mode. The file
cannot set `APP_ENV` or the `INKPLOT_SKIP_LOCAL_ENV` harness flag; exported
values win. An operator can optionally select a built frontend using
`INKPLOT_FRONTEND_DIST`. Only the actual frontend’s dynamic Join and Classroom
document routes use the HTML fallback. Unknown assets and API paths return
HTTP/JSON 404 rather than a successful HTML page.

The FastAPI production-browser gate asserts the header CSP on real app
responses and exercises trusted browser controls; no WASM/font/worker allowance
was added for that check. Test-only email is disabled in production-browser
mode. Place production behind configured HTTPS and use a real reachable public
origin; a successful local browser run is not a deployment TLS test.
