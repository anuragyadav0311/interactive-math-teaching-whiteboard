# M8.C5 — Email verification, SMTP delivery and optional room access restrictions

**Starting commit** `edbbc59` on `experimental`, the M8.C4 closure. A fetch confirmed the checkout and the remote matched.

**Implementation commits** `a3096ed`, `5e446d4`, `c944fa4`, `9ff297b`. The report commit's own hash is in the delivery message, because a file cannot contain the commit that adds it.

## What was broken, and how it was reproduced

| Finding | Reproduction | Implemented behaviour |
| --- | --- | --- |
| **A failed resend destroyed the delivered link** | A test that delivers a link, makes the next send raise `EmailDeliveryError`, and then redeems the first link. Before the fix it failed with `assert 'invalid' == 'verified'`: the old row had already been deleted, and the new one was never delivered | Issuing is two-phase. The token is written `pending`, the message is sent, and only a delivered token is promoted to the account's one `active` link. A failed send deletes the staged row and leaves the live link untouched. The same test now passes, and the relay integration test reproduces it with a real socket |
| **Production accepted plaintext SMTP** | `SMTP_USE_TLS=false` with `SMTP_USE_STARTTLS=false` produced a working `DeliveryConfig` under `APP_ENV=production` — a link that is a credential, sent in the clear | Production requires exactly one of implicit TLS or STARTTLS. Both on is refused as ambiguous; both off is refused as a downgrade. Plaintext survives only for a development or test relay that sets `SMTP_ALLOW_PLAINTEXT=true`, and that flag is ignored in production |
| **The SMTP configuration could never reach the container** | `.env.example` contained no `SMTP_*` or `EMAIL_DELIVERY_MODE` entry, and `docker-compose.yml` forwarded none of them, so a documented setting was silently a default | Every variable is in `.env.example`, forwarded by compose, and in the README table. A test reads all three files and fails if any variable is missing from any of them; removing one line from compose fails it with the variable's name |
| **Two concurrent resends could leave two live links** | The old code deleted the previous row and inserted a new one, with nothing in the schema to stop both transactions committing | A partial unique index on `(user_id) WHERE status = 'active'` makes the invariant a storage guarantee. Activation supersedes and promotes in one transaction and retries once on a lost race, so the last activation to commit wins and exactly one link remains. Removing the index from the migration fails three tests |
| **The caption of a send claimed more than it knew** | `send_verification_email` returned `None`, so "queued by the relay" and "arrived" were indistinguishable to any caller | Delivery returns what happened. `probe_relay` and `health_report` separate disabled, invalid configuration, configured, reachable, authentication failure and temporary failure; an accepted message is never described as delivered |

## 1. The access contract is unchanged

Nothing in this batch gates ordinary use, and the existing tests that assert it still pass unchanged: registration accepts any valid address, sign-in works regardless of domain, verification is required for nothing except a room that chose `EMAIL_DOMAIN`, unverified accounts host and join open rooms, and accounts carry no permanent role.

The restriction is still decided in one place — `app/rooms/policy.py` — and still applies at join and admission rather than at authentication. The host remains exempt, tightening a policy remains forward-only, and highlighting authority remains separate from writing authority.

## 2. SMTP configuration

- **Exactly one encrypted transport.** Implicit TLS and STARTTLS are mutually exclusive in both directions; a failed upgrade raises rather than falling back to the plaintext socket it already had.
- **Certificate and hostname validation** come from `ssl.create_default_context()`, which is created per connection and never replaced by an unverified context.
- **Credentials are all or nothing.** A username without a password is a configuration error, not an unauthenticated send.
- **Fields are validated**: host must be a bare hostname, port 1–65535, timeout 1–120 seconds, and the sender must parse as exactly one plain address with no display name and no line breaks.
- **The public link must be safe.** In production `APP_PUBLIC_BASE_URL` must be an absolute `https` URL that is not loopback; the API refuses to start otherwise. This is checked in `load_settings`, so it fails at boot rather than after a user is locked out.
- **Messages are structured.** `EmailMessage` refuses a header value containing a line break, and the recipient is parsed before it is used, so a crafted address cannot add a `Bcc:`. The envelope is derived from the same message, so headers and envelope cannot disagree.
- **Log redaction is untouched.** No logger call was added that carries a token, a URL or a credential; the console mode still writes to stdout precisely because the logging pipeline redacts `token=`, and that rule was not weakened.

## 3. Deployment wiring

`EMAIL_DELIVERY_MODE`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_USE_TLS`, `SMTP_USE_STARTTLS`, `SMTP_TIMEOUT_SECONDS`, `SMTP_ALLOW_PLAINTEXT`, `APP_PUBLIC_BASE_URL` and `APP_ENV` are documented in the README, present in `.env.example`, and forwarded by `docker-compose.yml`.

Three delivery modes remain available: `console` for development, `disabled` for a deployment that serves only unrestricted rooms, and `smtp` for a real relay. The provider is generic — nothing names Brevo or any other vendor; a relay is a host, a port and a credential.

The example files carry no secrets: `SMTP_PASSWORD` and `JWT_SECRET_KEY` are empty in `.env.example`, and compose passes both by interpolation. A test asserts that, so a credential pasted into a committed file fails CI.

## 4. Token lifecycle

The lifecycle exists because an SMTP conversation and a database transaction cannot be one atomic operation. The only choice is which side to fail on, and the code fails on the side that costs a retry rather than an account.

| Situation | Outcome |
| --- | --- |
| Relay refuses the message | Staged row deleted; the previously delivered link is still the live one; the request answers 503 |
| Connection timeout | Same as refusal — the token is not promoted until the relay has accepted |
| Relay accepted, then the process dies before activation | The staged row survives inert. The delivered message's link does not work yet, and the previous link still does. The user can request another; nothing is resent automatically |
| Database failure after acceptance | Activation fails, the request answers 503, and the same inert-staged state applies |
| Concurrent resends | Both may send; activation is serialised by the unique index, and the last commit wins. Exactly one link remains live |
| Redemption while a resend is in flight | The live link still verifies; the promoted replacement then reports `already_verified` |
| Expired token | Reported `expired`, never verified |
| Already-verified account | `already_verified`, and no token is issued at all |

Security properties are preserved: 32 random bytes from `secrets`, only the SHA-256 stored, the row bound to the address it was issued for, a hard expiry, and single-use redemption claimed with a conditional `UPDATE` that now also requires the token to still be `active`.

## 5. Concurrency

The invariant is enforced by the database, not by the issuing code remembering to delete first.

`0007_verification_token_state` adds the `status` column and the partial unique index, backfills existing rows to `active` (what they were), and deletes duplicate live links per account keeping the newest. It never reads or writes `users.email_verified_at`, so no verification already earned is lost. The dedupe uses a correlated subquery rather than a window function so one statement runs on SQLite and PostgreSQL unchanged.

Migration detection was extended too: a database with the column but not the index is reported as half-migrated rather than silently upgraded, because a column without its index permits exactly the duplicate the revision exists to prevent.

Tests cover two concurrent activations, a direct attempt to insert a second live row, a successful resend superseding the previous link, a failed resend preserving it, redemption during a resend, expired and consumed tokens, and the migration's treatment of an existing duplicate. They run on both engines: **1 140 passed, 3 skipped** on SQLite and **1 143 passed** on PostgreSQL 16, with the three PostgreSQL-only skips absent.

## 6. SMTP health and failure behaviour

`GET /health/email` reports the configuration with the username and password removed, and `?probe=true` performs one bounded connection test that reports `reachable`, `auth_failed` or `temporary_failure`. A probe never sends a message, so it is safe to repeat, and the detail is a sanitized class name or a fixed phrase rather than a server banner.

A relay that accepts a message is reported as accepted. The application cannot see an inbox, so nothing in the code, the log or the response says "delivered".

An outage does not stop the product. The integration test takes the relay down and confirms that registration, sign-in and joining an open room still work, that a restricted room still refuses an unverified account (fail-closed — an unavailable relay is not evidence a mailbox exists), and that an account verified earlier still joins a restricted room (verification is a fact about the account, not a live check of the relay).

## 7. Every room access path

The domain rule is exercised through each entry point rather than by calling the policy function: invitation-link joining, waiting-room admission, admit-all, the WebSocket connect and reconnect paths, policy changes, and the host's own entry. Room-code joining **does not exist** in this product — the code is a label and the invitation token is the credential — so the path is covered by a test asserting that a room code alone is refused with 404.

Matching is exact equality on one canonical form. The existing normalization tests cover lookalike suffixes, case, trailing dots, punycode and rejected wildcards; this batch adds path-level coverage for a differently-spelled allowlist entry and for a participant reconnecting after the policy tightened, which must not be ejected.

## 8. Real email integration

Automated coverage runs against a disposable SMTP relay that speaks the real protocol on a loopback socket (`backend/tests/smtp_relay.py`), with no network and no credentials, and with a refusal mode that simulates a relay that is up but not accepting mail. Through it the suite demonstrates message arrival, verification, replay refusal, and the account's subsequent eligibility for a restricted room.

**Live provider delivery: BLOCKED.** No SMTP credentials, no approved sender address and no public HTTPS frontend URL are configured in this repository or environment, and no recipient has been authorised for a staging smoke test. No message was sent to any external address, and no delivery evidence is claimed.

## Verification

| Gate | Command and result |
| --- | --- |
| Backend SQLite | `python -m pytest --basetemp=.pytest-tmp` returned **1 140 passed, 3 skipped**, 6 warnings |
| Backend PostgreSQL 16 | `python -m pytest --db-engine=postgresql` against a disposable loopback database returned **1 143 passed**, 6 warnings |
| Browser | `node e2e/run.mjs` against disposable services returned **146/146**, twice in succession |
| Frontend | `npx vitest run` returned **1 482 passed**; no frontend file changed |
| Migration | A fresh database reaches `0007_verification_token_state` and matches the models; each shipped revision still preserves lessons and ownership; a downgrade and re-upgrade succeeds |
| Mutation: unique index | Removing the index from the migration failed **3** tests (second live link, revision matrix, half-applied detection) |
| Mutation: deployment | Removing one forwarded variable from compose failed the deployment test with that variable's name |

## Commits and files

- `a3096ed` `fix(email): require encrypted production SMTP transport`
- `5e446d4` `fix(auth): enforce a transactional verification token lifecycle`
- `c944fa4` `chore(config): expose documented SMTP deployment configuration`
- `9ff297b` `test(rooms): cover relay delivery and every domain-policy entry path`
- `docs(auth): record M8.C5 email and access closure`

The brief suggested separate commits for preserving links across failed
resends and for enforcing the token lifecycle. Those are one change: the
pending state *is* the lifecycle, and the unique index is what makes it hold
under concurrency, so splitting them would have produced a commit that adds a
column with nothing enforcing it.

- `.env.example`
- `README.md`
- `docker-compose.yml`
- `backend/alembic/versions/0007_verification_token_state.py`
- `backend/app/auth/router.py`
- `backend/app/core/config.py`
- `backend/app/database/migrations.py`
- `backend/app/database/models.py`
- `backend/app/email/delivery.py`
- `backend/app/email/verification.py`
- `backend/app/main.py`
- `backend/tests/smtp_relay.py`
- `backend/tests/test_database_startup.py`
- `backend/tests/test_email_delivery.py`
- `backend/tests/test_email_deployment.py`
- `backend/tests/test_email_relay_integration.py`
- `backend/tests/test_email_verification.py`
- `backend/tests/test_migrations.py`
- `backend/tests/test_room_domain_policy.py`
- `backend/tests/test_security_hardening.py`
- `e2e/policy.spec.mjs`
