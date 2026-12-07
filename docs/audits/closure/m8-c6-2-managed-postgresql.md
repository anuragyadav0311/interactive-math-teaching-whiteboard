# M8.C6.2 — Managed PostgreSQL configuration and migration rehearsal

**Starting commit** `35e3607` on `experimental`, the M8.C5 closure. A fetch confirmed the checkout and the remote matched.

**Implementation commits** `59ccacf`, `1cf2d50`, `0fdfb63`, `395d0c5`. The report commit's own hash is in the delivery message; a file cannot contain the commit that adds it.

## 1. The foundation this batch inherited

Verified before anything changed: **1,140 passed / 3 skipped** on SQLite and **1,143 passed** on PostgreSQL 16, the Alembic head is `0007_verification_token_state`, and every shipped revision (0001–0007) upgrades and preserves rows on both engines. The annotation column (`0006`) and the email-verification schema plus token state (`0005`, `0007`) are in the chain, and PostgreSQL startup needs no manual version-table repair — that was the M8.C6.1 fix, and its regression tests still pass.

One environmental note, recorded because it looked like a regression and was not: running the two suites back-to-back in a single shell produced 363 fixture errors on the first. Run separately — which is how CI runs them, one job per engine — both are green, repeatedly.

## 2. Managed PostgreSQL configuration

| Concern | Implementation | Test |
| --- | --- | --- |
| TLS | Production refuses an explicit `sslmode` of `disable`, `allow` or `prefer`. An omitted `sslmode` is accepted: libpq negotiates TLS and a provider that requires it refuses plaintext itself | Three refused values, three accepted values, plus the omitted case |
| Provider neutrality | No hostname is inspected anywhere. The rule is about the connection, not the vendor | A managed URL and a self-hosted one take the same path |
| Pooled runtime connection | `DB_PREPARE_STATEMENTS=false` sets psycopg3's `prepare_threshold=None`, which is what a transaction-mode pooler requires | Asserted on the connect arguments |
| Bounded pool | `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `DB_POOL_TIMEOUT_SECONDS`, and `DB_POOL_RECYCLE_SECONDS` (new, 1800 s) so a pooler or an idle-suspending provider cannot hand back a dead connection | Pool size, overflow and recycle asserted |
| Timeouts | Connect timeout, server-side `statement_timeout`, and pool checkout timeout | `statement_timeout=30000` asserted in the driver options |
| Liveness | `pool_pre_ping` retained; `DB_APPLICATION_NAME` labels sessions so an operator can tell API connections from a migration's in `pg_stat_activity` | Both asserted |
| Diagnostics | `redacted_database_url()` prints host, port, database and TLS mode | The password never appears |
| SQLite | Still the zero-setup local path, and still works under `APP_ENV=production` for a single-machine deployment | Asserted |

**Two pools are never stacked blindly.** The application pool is per process; the provider's pool is outside it. `docs/deployment-postgresql.md` states the arithmetic — `processes × (pool + overflow) < provider limit` — and says which knob to turn when it does not fit.

## 3. Migration execution strategy

Startup no longer migrates in production. `DB_AUTO_MIGRATE` defaults to true outside production and **false** inside it, so several replicas booting together cannot race through the same schema change. In that mode startup is a *check*: it compares the recorded revision with the one this build ships and refuses to serve an outdated schema, naming the command to run. It never stamps, repairs or migrates to make a check pass.

- `python -m app.cli migrate` — the deployment step. Safe to repeat; serialised by a PostgreSQL advisory lock (`pg_advisory_lock`), so two callers take turns rather than interleaving DDL. The lock is proven against the server's own `pg_locks` table, not by hoping a race does not happen.
- `python -m app.cli check-schema` — read-only, exit `0` when current and `1` when not.
- `GET /health/ready` — `200` only when the database is reachable **and** the schema matches; `503` otherwise, with both revisions in the body and no credential. `/health` still reports only that the process is alive, because those are different questions.

Local development keeps its convenience: outside production the API still migrates on startup, so `npm run dev` plus `uvicorn` needs no extra step.

## 4. The SQLite → PostgreSQL rehearsal

`python -m app.cli migrate-sqlite --source <file.db> [--destination <url>] [--dry-run]`, implemented in `app/database/transfer.py`.

This is a row copy, not a translation: same models, same revision, no JSON rewritten, no identifier regenerated. What makes it safe is everything around the copy.

- **Refuses a source that is not SQLite, or not at this build's revision**, and says how to bring it forward rather than importing a schema the models do not describe.
- **Refuses a destination that already holds rows**, naming the occupied tables and writing nothing.
- **Copies in dependency order** from `MetaData.sorted_tables`, so a child row never precedes its parent — no hand-written order to go stale.
- **One transaction**, with the comparison *inside* it: every table's count and digest is recomputed in the transaction before commit, so a mismatch rolls the whole copy back rather than leaving a database that looks migrated and is not.
- **Prints counts and digests only.** `password_hash`, `token_hash` and file bytes are hashed for the digest and never rendered.

**The rehearsal caught a data-corruption bug that a count check would have missed.** SQLite returns naive timestamps; handed to a `timestamptz` column, psycopg interprets them in the server's local timezone. Every instant moved by the server's UTC offset — 5 hours 30 minutes here — while row counts matched perfectly. The tool now pins naive timestamps to UTC before writing, and the digest comparison is what surfaced it.

Verified through the CLI, as an operator would run it:

```
$ python -m app.cli migrate-sqlite --source ./rehearsal-source.db --dry-run
revision:    0007_verification_token_state
  users                              1 rows  0cec6357076abd07
  ... (every table, counts and digests only)

$ python -m app.cli migrate-sqlite --source ./rehearsal-source.db
Copied 1 rows into an empty database and verified every table.

$ python -m app.cli check-schema      # against the destination
schema: ready

$ python -m app.cli migrate-sqlite --source ./rehearsal-source.db   # again
Refused: the destination already contains rows in: users. Transfer only into an
empty database; refusing to merge.        (exit 1)
```

## 5. Verification and rollback

Ten PostgreSQL-only tests cover the transfer, and the acceptance criteria map to them directly:

| Requirement | Evidence |
| --- | --- |
| Counts per table | Compared per table after the copy |
| IDs and relationships | Lesson fetched through its room; memberships, ownership and domain policy asserted |
| Sanitized checksums | Per-table SHA-256 over canonical rows, compared before/after |
| Application-level lesson content | Board, equations, graphs and annotations read back through the models and through the REST API |
| Revision values | `revision = 7`, `archived = true` preserved |
| Authentication | The migrated hash verifies the original password; login succeeds against the migrated database |
| Permissions | `can_write` / `can_highlight` / `admission_status` preserved |
| File integrity | `LessonFile.content` byte-identical |
| Application against the destination | A `TestClient` bound to the migrated PostgreSQL database serves login, room list and lesson fetch |
| Deliberately failed import | A simulated write failure on the last table leaves **every** table empty |
| A mismatch is not committed | A single corrupted value rolls the whole copy back |
| Source untouched | The backup rehearsal compares the source's digests before and after |

The source is opened read-only by the tool (a read transaction that is rolled back), and a failed destination import leaves nothing behind — both asserted.

## 6. Backup and recovery

Rehearsed on disposable databases only: `pg_dump --format=custom` a populated schema, `createdb` a separate database, `pg_restore` into it, then compare counts and digests table by table and read the lesson content and file bytes back. A truncated dump is also rehearsed and must fail loudly rather than restore a smaller database that looks fine. The source is verified unchanged by the rehearsal.

`docs/deployment-postgresql.md` documents the limits rather than assuming them: retention is hours to days on most plans, point-in-time recovery is usually paid and usually restores to a new database, deleting a project commonly deletes its backups, and a paused database is not a backup. Restoring over a live database is stated to require separate authorisation and a fresh backup.

## 7. Neon staging — **BLOCKED**

No staging credentials exist in this environment or repository: no `DATABASE_URL` pointing at a managed host, no Neon variables, and no repository secrets. Nothing was attempted against any hosted database, and the existing database was not migrated.

What *is* verified locally, and stands in for everything except the provider's own TLS endpoint: fresh startup against PostgreSQL, registration and login, room creation and joining, lesson save/reopen, graph and annotation persistence, and email-verification state — the PostgreSQL suite runs the entire application test matrix (**1,182 passed**), and the transfer test drives the REST API against a migrated database. The Neon-specific items — TLS to a managed host, the pooled endpoint, and recovery after the provider suspends an idle database — remain unverified and are reported as an outstanding operational blocker rather than inferred.

## 8. Single-process deployment contract

`docs/deployment-postgresql.md` §7 records why a managed database alone does not make multiple workers safe, with the state and the consequence for each: `RoomManager`'s broadcast sets, board snapshots, version counters and live equations/graphs; the in-memory WebSocket ticket store; and the in-memory rate limiter. Two workers in one room do not see each other's strokes, serve stale boards, reject or accept writes inconsistently, and multiply every limit by the worker count.

The supported deployment is one process. Making it multi-worker is a separate architecture — pub/sub fan-out, shared ticket store, shared limiter, and a validation pass — and no Redis or additional service was introduced to appear to solve it.

## Verification

| Gate | Result |
| --- | --- |
| Backend SQLite (local and CI) | **1,164 passed, 18 skipped** (3 dialect-specific, 13 PostgreSQL-only transfer/backup, 2 advisory-lock) |
| Backend PostgreSQL 16 (local and CI) | **1,182 passed**, 0 skipped |
| Frontend (CI) | **1,482 passed**; no frontend file changed |
| Browser (local, twice; and CI) | **146/146** against a disposable stack |
| Hosted CI at `e6ee6be` | All six jobs green: SQLite, PostgreSQL 16, Compose startup, browser, frontend, dependency report |
| CLI rehearsal | migrate → transfer → check-schema → refusal, as transcribed above |
| Migration chain | 0001–0007 upgrade, preserve rows, and match the models on both engines |

Two CI failures were found and are recorded rather than smoothed over:

- **PostgreSQL job, backup rehearsal.** CI's `pg_dump` is newer than the 16
  server, and the PostgreSQL 17 client writes `SET transaction_timeout = 0`,
  which a 16 server rejects — so a perfectly good dump restored with a non-zero
  exit. The rehearsal now dumps plain SQL and restores with `psql` under
  `ON_ERROR_STOP`, dropping exactly those client-only settings and nothing else.
- **Browser job, one check timed out**: "peer receives the identical restored
  attachment geometry" (the two-browser 3D annotation scenario). It passed on the
  re-run and on both local runs, and nothing in this batch touches annotation
  relay, so this is an observed flake in an earlier batch's timing wait, not a
  regression here. It is recorded because a green re-run does not prove the wait
  is sound, and hardening it belongs to the batch that owns it.

## Files

- `.env.example`, `README.md`, `docker-compose.yml` — new database settings, migration step, readiness endpoint
- `docs/deployment-postgresql.md` — operator guide, backup limits, single-process contract
- `backend/app/database/session.py` — TLS rule, pooler arguments, recycle, readiness
- `backend/app/database/migrations.py` — advisory lock
- `backend/app/database/transfer.py` — the SQLite → PostgreSQL copy
- `backend/app/cli.py` — `migrate`, `check-schema`, `migrate-sqlite`
- `backend/app/core/config.py` — `DB_AUTO_MIGRATE`
- `backend/app/main.py` — `/health/ready`
- `backend/tests/test_database_managed.py`, `test_database_migrate_cli.py`, `test_sqlite_transfer.py`, `test_backup_restore.py`
