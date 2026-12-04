# PRE-M8.3 — Verified email ownership and optional room-level domain restrictions

This batch makes one narrow promise and keeps it: a host may limit a room to
people who have **proved they can read mail at an allowlisted domain**, and
nothing else about the product changes. Registration stays open, verification is
never required to use the app, and the restriction is per room, forward-only and
enforced on every entry path.

---

## 1. Preflight: what the previous design doc got right and wrong

The earlier design note (`docs/pre-m8.3-email-domain-policy-design.md`, now
removed) was checked against the code on `experimental` before anything was
built. It was accurate on the central finding and incomplete on two others.

| Claim in the design note | Verified against the code | Outcome |
| --- | --- | --- |
| No verification state exists: no `email_verified_at`, no token table, no mail dependency, no SMTP settings, `POST /auth/register` returns a token immediately | Confirmed in `app/database/models.py`, `app/auth/router.py`, `backend/requirements.txt` | The feature is genuinely new, not a repair |
| A domain check must not use `endswith()` | Confirmed: nothing in the codebase compared domains before this batch | Implemented as exact equality on a canonical form |
| Verification could be bolted onto the existing account model | Confirmed, but the note understated the migration risk | See §4 — an `ALTER TABLE … DROP COLUMN` here would have deleted every room |
| "The host should be able to enable a restriction whenever they like" | **Wrong** | A restriction with no way to verify is unenforceable; it is refused instead (§3) |
| "Registration should probably require a verified address before joining any room" | **Wrong, and out of scope** | That is a global gate nobody asked for. Unrestricted rooms keep working for unverified accounts (§2) |

Nothing was assumed from the note; every claim above was re-derived from the
files.

---

## 2. Registration is still unrestricted

- `POST /auth/register` takes a name, any syntactically valid address and a
  password. No role, no domain rule, no verification.
- `users.email_verified_at` is **NULL** for every existing account and for every
  new one. Issuing an access token proves control of a password, never of a
  mailbox, so registration does not set it.
- An unverified account signs in, creates rooms, hosts them, joins unrestricted
  rooms, writes on the board when granted, saves lessons and exports PDFs. There
  is no code path that refuses an account for being unverified, except the one
  room-level policy described in §3.
- `UserResponse` gained `email_verified`, `email_verified_at` and
  `email_verification_available`. The third is a fact about the deployment (can
  this server prove a mailbox at all), identical for every account; it is on the
  user payload because it is exactly what decides whether the UI may offer a
  restriction.

---

## 3. Email verification

### Mechanism

`app/email/verification.py`

| Property | Implementation |
| --- | --- |
| Token | 32 bytes, `secrets.token_urlsafe` |
| Storage | SHA-256 hex in `email_verification_tokens.token_hash`, unique index. The plaintext exists only in the message. |
| Single use | Conditional `UPDATE … WHERE consumed_at IS NULL`, accepted only when `rowcount == 1`. Two tabs cannot both win. |
| Expiry | `EMAIL_VERIFICATION_TTL_HOURS` (24), checked on read |
| Supersede | Issuing deletes the previous row for that account, so "the newest link is the only valid link" is a property of the data rather than a rule a reader must remember |
| Address binding | The row stores the address the mail went to. If the account's email changed since, the link is refused instead of confirming an address it never reached. |
| Enumeration | `invalid` covers unknown, malformed and already-consumed alike. `expired` is separate because the holder *did* have a real link and needs a different remedy. |

`app/email/delivery.py` — delivery mode is explicit, never an implicit fallback:

| Mode | Behaviour | Allowed in production |
| --- | --- | --- |
| `smtp` | stdlib `smtplib`; `SMTP_HOST` + `SMTP_FROM` required; `SMTP_USE_TLS` (implicit) and `SMTP_USE_STARTTLS` (upgrade) mutually exclusive | Yes — the only mode that is |
| `console` | Writes the link to **stdout** | No. Refused at configuration time when `APP_ENV=production` |
| `disabled` | No delivery; unrestricted rooms keep working | Yes — the production default |

**Why stdout and not the logger.** The first implementation logged the link at
`WARNING`, and the browser suite proved it arrived as `token=[REDACTED]`: the
application's own redaction pipeline scrubs anything shaped like a credential,
correctly. Weakening that rule to make a development convenience work would be
the wrong trade, so the mode that is *defined* as writing to the console writes to
the console. Production cannot use it, which is what keeps the affordance honest.

No paid provider, no SDK, no new dependency: `smtplib` is in the standard library
and works with whatever relay an operator already runs.

### Endpoints

| Endpoint | Auth | Behaviour |
| --- | --- | --- |
| `POST /auth/email/verification` | required | Sends to the caller's own address only. `sent` / `already_verified`; `503` when delivery is unavailable or the relay fails. Rate-limited 5 / 15 min per account. |
| `POST /auth/email/verify` | optional | The token is the credential, so a link may be opened on a device that was never signed in. Returns the account only when the caller is already authenticated as that account. Rate-limited 20 / 15 min per client address. |

Neither response contains the token. Neither audit entry contains the token
(`email_verification_requested` records the delivery mode and nothing else).

### Frontend states

- **Dashboard banner** — *Confirm your email address*, with **Send verification
  link**, **I have confirmed**, **Not now**. Rendered only when signed in, not
  verified, and the server can send mail. It is a card, not a blocker.
- **Sent** — "Check the inbox for …" for SMTP, or "this development server prints
  the link to its own console" for console mode. The two are never conflated.
- **`/verify-email?token=…`** — its own route. The token stays in the query string
  and never in the path, so it cannot land in a shared screenshot of the address
  bar, and it is kept out of `document.title` for the same reason. Four outcomes,
  each with its own heading and remedy: `verified`, `already_verified`, `expired`,
  `invalid`.
- **Redeeming is idempotent per page load.** The browser suite caught a real bug
  here: React runs the effect twice in development, and the second attempt
  consumed an already-consumed token and reported "invalid" over the success the
  person had just achieved. A token-keyed promise cache makes one redemption per
  page load, so a remount cannot overwrite a success.

---

## 4. Room-level domain restriction

### Model

- `rooms.join_domain_policy` — `OPEN` (default, and the value every existing room
  received) or `EMAIL_DOMAIN`.
- `room_allowed_domains` — a child table with `UNIQUE(room_id, domain)` instead of
  a comma-separated column: the constraint makes "the same domain twice"
  impossible, and a stored list would have to be re-parsed and re-validated on
  every read.
- `app/rooms/domains.py` owns the canonical form: lowercase ASCII, no trailing
  dot, punycode required for internationalized names, at least two labels, no
  wildcards, labels ≤ 63, total ≤ 253, no numeric TLD. `normalize_domain()` is
  idempotent and is the only way a domain enters the database.
- `app/rooms/policy.py` is the single place that answers "may this account enter
  this room". Every entry point calls it; a second implementation anywhere would
  be the bypass.

### Comparison is exact equality, never a suffix test

```python
email.endswith(allowed)            # the bug this design exists to avoid
```

accepts `mathclass.edu.attacker.com` for `mathclass.edu` — a domain an attacker
can register, point MX at, and read. Even the boundary-correct
`endswith("." + allowed)` would admit `cs.mathclass.edu`, which nobody asked for.
So the comparison is whole-domain equality on the canonical form, and both sides
go through the same normalizer: the host's allowlist entry *and* the domain half
of the account's address. An account that registered with a Unicode domain is
converted to its ACE form before comparing, so the two spellings of one domain
still match.

### Enforcement points

| Path | Behaviour |
| --- | --- |
| `POST /rooms/join` | Refused when the joiner is not already admitted. Already-admitted participants are not re-checked. |
| `POST …/members/{id}/admit` | Re-checked, so a waiting-room row created before the rule changed cannot become a way around it |
| `POST …/waiting/admit-all` | Matching people are admitted; the rest stay waiting, flagged on the roster with the reason |
| WebSocket connect | Non-admitted callers are re-checked and refused; admitted participants are deliberately not re-checked |
| Lesson duplicate (`app/lessons/service.py`) | Creates a new room owned by the caller; it starts `OPEN`, because who may enter a room is a decision for whoever hosts it |

The host is exempt everywhere: a room whose owner cannot enter it is a support
incident, not a security win. A restricted room whose allowlist is empty fails
**closed** rather than open.

### Forward-only by construction

Tightening the policy never ejects anyone already admitted. `PATCH
/rooms/{id}/policy` reports `admitted_outside_policy` — how many people in the
room the new rule would not have let in — and leaves the decision to remove them
with the host. Ending someone's lesson because a setting changed is a worse
failure than the mismatch the flag reports.

### Unenforceable restrictions are refused, not stored

`POST /rooms` and `PATCH /rooms/{id}/policy` return **409** when
`email_delivery_available()` is false. Storing the setting anyway would tell the
host the room is limited to an institution while it is, in practice, closed to
everyone — a security claim the code could not back. The create form and the
policy dialog both disable the option and say why.

---

## 5. Migration `0005_email_verification_and_join_policy`

Additive only: two `ADD COLUMN`s and two `CREATE TABLE`s. Nothing dropped,
nothing rewritten.

- `users.email_verified_at` — nullable, NULL for every existing account. A
  migration cannot invent proof of a mailbox.
- `rooms.join_domain_policy` — `NOT NULL DEFAULT 'OPEN'`, which is exactly what
  every existing room was.
- `room_allowed_domains`, `email_verification_tokens`.

**Why not a table rebuild.** On SQLite, `ALTER TABLE … DROP COLUMN` rebuilds the
table, and `rooms.owner_id` / `room_members.user_id` reference `users` with
`ON DELETE CASCADE`. Migration 0004 discovered this the hard way: a seeded
database came back with zero rooms. Adding a nullable column is in-place and
touches no existing row, so rooms, users, memberships, lessons, graphs, files and
invitations survive byte for byte. `downgrade()` drops only the two tables it
created and deliberately leaves the columns: removing them would require the
rebuild this migration exists to avoid.

`detect_revision()` now recognises the 0005 shape from three markers (the two
columns and the two tables) and refuses a partially migrated schema with the
missing pieces named. `DATA_ONLY_REVISIONS` is untouched, because 0005 has DDL of
its own and detection can tell it apart from 0004.

---

## 6. Files

**New backend modules**

- `app/rooms/domains.py` — canonical domain form and exact matching
- `app/rooms/policy.py` — the one join-policy decision
- `app/email/__init__.py`, `app/email/delivery.py`, `app/email/verification.py`

**Modified backend**

- `app/database/models.py` — `User.email_verified_at`, `Room.join_domain_policy`,
  `RoomAllowedDomain`, `EmailVerificationToken`
- `app/auth/router.py` — the two endpoints, verification state on every user payload
- `app/auth/schemas.py` — verification fields and the two request/response models
- `app/auth/dependencies.py` — `get_optional_user` for the redeem endpoint
- `app/rooms/router.py` — policy plumbing on `POST /rooms`, `GET/PATCH /rooms/{id}/policy`,
  enforcement on join / admit / admit-all, host-only roster flags
- `app/rooms/schemas.py` — policy fields, shared validation, `RoomPolicyResponse`
- `app/websocket/router.py` — the reconnect check
- `app/database/migrations.py` — 0005 detection
- `app/core/config.py` — `APP_PUBLIC_BASE_URL`
- `app/core/limits.py` — verification rate limits and TTL
- `app/lessons/service.py` — documents why a copy starts `OPEN`
- `alembic/versions/0005_email_verification_and_join_policy.py`

**New frontend**

- `components/Account/EmailVerificationBanner.tsx`
- `components/Classroom/RoomPolicyDialog.tsx`
- `pages/VerifyEmail.tsx`
- `store/joinPolicy.ts`, `store/verificationOutcome.ts` (+ tests)

**Modified frontend**

- `services/auth.ts`, `services/rooms.ts`, `types/classroom.ts`
- `store/ClassroomContext.ts`, `store/ClassroomProvider.tsx`, `store/classroomStore.ts`
- `pages/Home.tsx` (create form), `pages/Dashboard.tsx` (banner),
  `pages/ClassroomPage.tsx` + `components/Classroom/PermissionPanel.tsx` (host control)
- `router/routes.ts`, `App.tsx`, `App.css`

**Docs** — `docs/security.md` (§2a), `docs/classroom-ui.md`, `README.md`
(feature, access model, API, environment variables).

**Harness** — `e2e/policy.spec.mjs`, `e2e/lib/stack.mjs`
(`waitForVerificationLink`), `e2e/run.mjs`.

---

## 7. Tests

### Backend — 451 passed (from 390)

`tests/test_email_verification.py` (16)

1. registration creates an unverified account that can still sign in and host
2. requesting a link delivers a single-use token that verifies the account
3. a link cannot be redeemed twice
4. a new request supersedes the previous link
5. an expired link is reported as expired and does not verify
6. unknown and malformed tokens are reported generically
7. only a hash of the token is stored
8. the response never contains the token (and neither does the audit log)
9. verification is refused when delivery is disabled
10. an already-verified account is not sent another link
11. a link does not verify an address it was not issued for
12. requesting verification is rate-limited
13. console delivery is refused in production
14. SMTP configuration is required before it can be used
15. both TLS modes at once is a configuration error
16. production without a relay degrades to disabled

`tests/test_room_domain_policy.py` (17)

1. a room is open by default and admits an unverified account
2. a restricted room refuses an unverified account (and says to verify)
3. a verified account on an allowed domain is admitted
4. a verified account on another domain is refused
5. a lookalike domain does not match — `mathclass.edu.attacker.dev`, and a
   subdomain, are both refused
6. the host is never locked out of their own room
7. a restriction cannot be enabled when delivery is disabled (create and patch)
8. tightening the policy does not eject an admitted participant
9. admission rechecks a policy that changed while waiting
10. admit-all admits the matching and leaves the rest waiting, flagged
11. only the host can change the policy
12. domains are normalized and invalid ones rejected
13. a restriction needs at least one domain
14. switching back to open clears the allowlist
15. a waiting participant outside the policy cannot open a socket
16. a restriction in one room does not follow the account
17. the policy endpoint is hidden from non-members

`tests/test_domain_normalization.py` (28 parametrized cases) — canonical form,
idempotence, 14 refusals with their reasons, list normalization, the address
half, and the exact-vs-suffix table.

`tests/test_migrations.py` (+2) — 0005 is additive and preserves users, rooms,
memberships, lessons and invitations, defaults every room to `OPEN` and every
account to unverified; a half-applied schema is refused with the missing pieces
named.

### Frontend — 682 passed (from 673)

`store/joinPolicy.test.ts` (8), `store/verificationOutcome` cases in
`pages/verifyEmailCopy.test.ts` (5), `router/routes.test.ts` (4) — the token is
read from the query string, is not a path segment, and a link with no token
resolves rather than throwing. `a11y.test.ts` was updated: the new route renders
its own skip link, and the count is pinned at six.

### Browser — 35 checks (from 26), all passing

New `e2e/policy.spec.mjs`, three independent Chrome contexts:

1. a server that can send mail offers the domain restriction
2. the domain list is normalized before it is sent (`Will allow: insider.edu`)
3. the host enters their own restricted room
4. the policy dialog names the domains the room accepts
5. an unverified account is refused, and told to verify
6. the banner sends a link and the link confirms the address
7. a verified address on the allowed domain gets in
8. a verified address on another domain is still refused
9. the same account joins an open room, so the rule is per room

The verification link is read from the backend's own stdout — the development
delivery path — so the browser drives the real flow (ask for a link, open it,
come back) without an endpoint that hands tokens to anyone who asks.

---

## 8. Security decisions worth naming

1. **A verified address proves a mailbox, not a person.** No surface, message or
   document claims otherwise. An alumnus, a shared departmental inbox or a
   compromised mailbox all satisfy it.
2. **No global gate.** Verification is not required to register, sign in, host or
   join an open room. The only thing that reads it is a room whose host chose a
   restriction.
3. **Exact equality on a canonical form**, both sides normalized the same way.
4. **Single use, hashed, expiring, superseded, address-bound** tokens.
5. **The token never travels in an HTTP response**, an audit line, a path segment
   or a document title.
6. **Unenforceable rules are not storable** (409), because a control that cannot
   be checked is a claim, not a control.
7. **Forward-only policy changes.** No one is ejected mid-lesson.
8. **Redaction was not weakened** for a development convenience; console delivery
   writes to stdout instead.
9. **Host-only roster flags.** Participants cannot see whether a classmate has
   confirmed their address.

---

## 9. Remaining limitations

- **No re-verification.** Once confirmed, an address stays confirmed. A host who
  needs stronger assurance needs a different feature.
- **The address cannot be changed in the product.** The "email changed after the
  link was sent" defence is implemented and tested, but is not reachable through
  the UI today.
- **One live token per account.** Asking for a second link invalidates the first;
  a person with two tabs will find one of them dead. That is the intended
  trade-off, not an oversight.
- **No delivery retry or queue.** A relay failure returns `503` and the person
  must ask again.
- **PostgreSQL was not exercised.** The migration is written for both dialects
  (`ADD COLUMN`, `CREATE TABLE`, no dialect-specific DDL) and the model metadata
  is compared against the migrated SQLite schema by
  `test_fresh_database_reaches_head_and_matches_the_models`, but no PostgreSQL
  server was available in this environment, so the batch is verified on SQLite
  only. The `psycopg` driver is present, so a Postgres run is a matter of a
  database URL.
- **A domain restriction is not a roster control.** It decides who may *enter*;
  admitting, granting write access and removing people remain the host's manual
  decisions.

---

## 10. Verification of this batch

| Gate | Command | Result |
| --- | --- | --- |
| Backend | `.venv/bin/python -m pytest --basetemp=.pytest-tmp` | 451 passed |
| Frontend | `npx vitest run` | 682 passed, 48 files |
| Types | `npx tsc -b` | clean |
| Lint | `npx oxlint` | 0 errors, 1 pre-existing warning (`ClassroomPage.tsx` ref mutation) |
| Build | `npm run build` | clean |
| Browser | `node e2e/run.mjs` | 35/35 checks, run four times consecutively |
| CI | `gh run view 47411849909` | all four jobs green |

Commit **`ce2bf0e`** — `feat(rooms): verify email ownership and add an optional domain policy`
— pushed to `experimental` only. CI run **47411849909** on that exact SHA:
Backend ✅, Frontend ✅, Browser ✅, dependency drift ✅.

The browser suite was run four times rather than once because a single green run
hides races; each run used a fresh database, fresh ports and fresh browser
profiles.
