# Deploying on managed PostgreSQL

This is the operator's document for running the application against a hosted
PostgreSQL — Neon was the provider it was written against, but nothing here names
one. Everything it asks of a provider is asked of any of them.

The application is a **single process**. That is a real constraint, not a
simplification, and it is explained at the end.

## 1. What the provider has to offer

| Requirement | Why | Typical setting |
| --- | --- | --- |
| TLS on the connection | The URL carries the database password and the payload is the lesson content | `?sslmode=require` (or `verify-full` with the provider's CA) |
| PostgreSQL 16 | The migrations and the test matrix target 16 | Provider default |
| A direct (unpooled) connection for migrations | Migrations take a session-level advisory lock and run DDL | Provider's "direct" endpoint |
| A pooled connection for the application, optionally | Serverless providers cap connections per plan | Provider's pooled endpoint |

The application refuses an explicit `sslmode` of `disable`, `allow` or `prefer`
when `APP_ENV=production`. Omitting `sslmode` is also refused: libpq can
fall back to plaintext. Only an explicitly opted-in loopback/RFC 1918 literal
address (`DB_ALLOW_LOCAL_PLAINTEXT=1`) may omit it. DNS names are never
classified as private by resolving them. Keep that flag `0` for a managed DB;
require TLS, preferably `verify-full` with the provider CA. In canonical
Compose set `INKPLOT_DATABASE_URL` to the secure URL; the backend's unchanged
application guard checks it. For the bundled stock database, either configure
TLS with a documented operator override or deliberately opt in to the private
literal-address transport on its dedicated internal subnet as described in
[README](../README.md#option-3-docker-compose-with-nginx-and-a-single-browser-origin).

## 2. Two URLs, one of which is not used by the application

```bash
# Runtime. May be the provider's pooled endpoint.
DATABASE_URL=postgresql+psycopg://app:PASSWORD@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require

# Migrations. Always the direct endpoint.
MIGRATION_DATABASE_URL=postgresql+psycopg://app:PASSWORD@ep-xxx.region.aws.neon.tech/neondb?sslmode=require
```

`MIGRATION_DATABASE_URL` is used by nothing except the operator's
`python -m app.cli migrate` invocation — set it in the shell for that command
rather than in the application's environment:

```bash
DATABASE_URL="$MIGRATION_DATABASE_URL" python -m app.cli migrate
```

Why the distinction matters: a transaction-mode pooler multiplexes many client
sessions onto a few server sessions. DDL through it works most of the time and
then does not, and an advisory lock taken through it does not protect what you
think it protects. Migrations are a one-off, serialised operation; they do not
need the pooler and should not use it.

### Do not stack two pools

The application pool (`DB_POOL_SIZE` + `DB_MAX_OVERFLOW`, per process) sits
inside the provider's pool. Both are finite, and the arithmetic has to leave room
for the other:

```
processes × (DB_POOL_SIZE + DB_MAX_OVERFLOW)  <  provider connection limit
```

For one process with the defaults that is 10 connections. On a plan that allows
20, that is fine; on a plan that allows 10, set `DB_POOL_SIZE=4` and
`DB_MAX_OVERFLOW=2` rather than letting the provider reject connections the
application believes it has.

### Pooler compatibility

Behind a **transaction-mode** pooler, set:

```bash
DB_PREPARE_STATEMENTS=false
```

psycopg3 prepares statements automatically after a few executions. A
transaction-mode pooler gives each transaction a different server connection, so
a prepared statement created on one is missing on the next, and queries fail with
"prepared statement does not exist". Turning preparation off is the supported
answer; session-mode pooling and direct connections do not need it.

`DB_POOL_RECYCLE_SECONDS` (default 1800) matters on serverless providers that
suspend an idle database: a connection in the pool can be dead while looking
healthy, and `pool_pre_ping` alone turns that into a slow first request rather
than a fast reconnect.

## 3. Secrets

The database URL contains a password and must never be in a file that is
committed, in an image layer, or in a CI log.

- Inject `DATABASE_URL` from the platform's secret store at runtime.
- `docker-compose.yml` interpolates every database variable; it hard-codes none.
- The application logs `redacted_database_url()` — host, port, database and TLS
  mode, never the password — and `python -m app.cli migrate` prints the same.
- Rotating the password is a redeploy: nothing caches the URL beyond process
  start.

## 4. First deployment

```bash
# 1. Migrate, once, from a single place, against the direct endpoint.
DATABASE_URL="$MIGRATION_DATABASE_URL" python -m app.cli migrate

# 2. Confirm.
DATABASE_URL="$MIGRATION_DATABASE_URL" python -m app.cli check-schema

# 3. Start the application with DB_AUTO_MIGRATE=false (the production default).
```

`check-schema` is read-only and exits `1` when the database is not at this
build's revision. `/health/ready` reports the same thing over HTTP and returns
`503` until it is true, so a load balancer will not send traffic to a process
whose schema is behind.

If the application starts against an outdated schema it refuses to serve and says
which command to run. It never migrates on its own, and it never stamps a
revision to make a check pass.

## 5. Moving an existing SQLite database

For a development database, or an approved copy of one:

```bash
python -m app.cli migrate-sqlite --source ./mathclass_dev.db --dry-run
python -m app.cli migrate-sqlite --source ./mathclass_dev.db
```

The tool:

- refuses a source that is not SQLite, or not at this build's revision;
- refuses a destination that already contains rows — it copies into an empty
  database rather than merging into a populated one;
- copies in dependency order (`MetaData.sorted_tables`), so a child row never
  precedes its parent;
- writes everything in **one transaction** and verifies every table's count and
  digest *inside* it, so a mismatch rolls the whole copy back;
- prints counts and digests only. Password hashes, token hashes and file bytes
  are hashed for the digest and never rendered.

Timestamps need a word: SQLite hands back naive datetimes, which PostgreSQL would
interpret in the server's timezone. The tool pins them to UTC before writing —
the rehearsal caught a 5½-hour shift when it did not.

## 6. Backup and restore

Use the provider's own mechanism for routine backups, and rehearse a logical
backup before relying on either.

```bash
# Logical backup of one schema or the whole database.
pg_dump --format=custom --no-owner --file=backup.dump "$DATABASE_URL"

# Restore into a *separate* database, never over the live one.
createdb restore_check
pg_restore --no-owner --dbname=restore_check backup.dump
```

Then compare: the restored database must reach the same schema revision
(`check-schema`), hold the same row counts, and contain the same lesson content
and file bytes. The test suite does exactly this on disposable databases
(`backend/tests/test_backup_restore.py`), including a truncated-dump case that
must fail loudly rather than restore a smaller database that looks fine.

**Limits of a managed provider's backup plan** — check your plan, because these
are not uniform:

- Retention is typically measured in hours to days, not indefinitely. A logical
  backup you hold yourself is the only copy you control.
- Point-in-time recovery is usually a paid feature and usually restores to a
  **new** database, not in place.
- Deleting a project or a branch commonly deletes its backups with it.
- Free or developer tiers may pause an idle database; a paused database still
  bills nothing but is not a backup.

Do not restore over a production database without a separate, explicit
authorisation and a fresh backup taken immediately before.

## 7. Why the deployment stays single-process

A managed PostgreSQL database makes the *data* shared. It does not make this
application's runtime shared, because several pieces of live collaboration state
exist only in the process that owns them:

| State | Where | What breaks with two workers |
| --- | --- | --- |
| Room broadcast sets and waiting queues | `RoomManager` (`app/websocket/manager.py`) | Two users in one room land on different workers and never see each other's strokes |
| Board snapshot and version counters | `RoomManager` in memory | A second worker serves a stale board and accepts a write the first would reject |
| Live equations and graph specs per room | `RoomManager` in memory | Cards created on one worker are invisible on the other |
| WebSocket tickets | `app/auth/ws_tickets.py`, in memory | A ticket issued by one worker is unknown to the one that receives the socket |
| Rate-limit buckets | `app/core/limits.py`, in memory | Limits multiply by the number of workers |

So `uvicorn --workers N` is not supported, and neither is a horizontally scaled
replica set behind a load balancer. One process serves the HTTP API and the
WebSockets; the database is where durable content lives, and it is shared.

Making this multi-worker is a separate architecture: a pub/sub fan-out for board
events, a shared ticket store, a shared limiter, and a validation pass under
concurrency. Until that exists and is tested, the supported deployment is one
process — and a restart is the correct response to a wedged worker.

## 8. Failure behaviour

- **Database unreachable at start:** the process exits with a message naming the
  host, not the password.
- **Database becomes unreachable while running:** requests fail with `503` from
  the dependency layer; the pool discards broken connections (`pool_pre_ping`)
  and reconnects on the next request. Writes are not replayed — a request that
  failed is a request the client must repeat.
- **Schema behind the build:** the process refuses to start
  (`DB_AUTO_MIGRATE=false`), and `/health/ready` reports `503` with both
  revisions.
- **Provider suspends an idle database:** the first request after a resume may
  fail once while the connection is re-established; `DB_POOL_RECYCLE_SECONDS`
  keeps the pool from holding connections it knows nothing about.
