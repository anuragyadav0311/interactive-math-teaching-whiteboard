# M8.C6.1 PostgreSQL foundation

Batch date: 2026-12-06 (Asia/Kolkata).

| Revision | SHA |
| --- | --- |
| Starting `experimental` SHA, verified after fetch | `e90f0d3f30193d226c7e8308135707cc42219cb6` |
| Final implementation and workflow SHA | `582cc272e00dd1ef4014467301ae75a662aa7502` |

This evidence report is a documentation-only follow-up to the implementation SHA. The report's own commit ID is assigned when the file is committed. The existing independent audits and all their diagnostic files were preserved. The restored SSD checkout was clean at the starting SHA. Implementation and verification used an isolated clone of `experimental`.

## Reconciled findings and reproductions

| Evidence from the two audits | Before the change | Resolution |
| --- | --- | --- |
| Oversized Alembic version ID. Current audit §7 and prior-run P1-01 | Direct Alembic against disposable PostgreSQL 16.15 over a trusted Unix socket failed with `StringDataRightTruncation` when recording the 39-character `0005_email_verification_and_join_policy` in `VARCHAR(32)` | Preserve all revision IDs and give PostgreSQL a 128-character version column. Widen narrower existing columns before Alembic records revisions |
| Startup reserializes database credentials. Prior-run P1-11 | On the same cluster with SCRAM over TCP, the configured engine executed `SELECT 1`. `init_db(engine)` then failed password authentication because `str(engine.url)` replaced the password with its masked display value. A Unix-socket URL with percent escapes also reproduced the separate INI interpolation error | Reuse the supplied engine for migrations. Take in-memory `URL` attributes for programmatic Alembic, and use the original application settings for direct CLI invocation |
| SQLite fixture masked PostgreSQL behavior. Current audit §7 and prior-run PostgreSQL coverage review | App settings could name PostgreSQL while route requests and historical fixtures constructed SQLite databases independently | Explicit engine selection, genuine production lifespan migrations, and per-test databases or schemas for all engine-owning test modules |
| Shallow schema detection and unbounded connection setup. Current and prior-run PostgreSQL findings | The prior guard could accept a database at head with a missing required index. Default pool options had no application timeout policy | Verify the models against the catalog at head before accepting or adopting it. Add PostgreSQL-specific connect, statement, checkout and pool limits |
| Docker image omitted Alembic assets. Found in this batch | Disposable Compose backend exited (3) with `Path doesn't exist: /app/alembic` although PostgreSQL was healthy | Copy the configuration and revisions and add an application health check to Compose |
| Revision 0005 downgrade left an incomplete schema. Found in this batch | A disposable upgrade → downgrade to 0004 → startup threw `SchemaMismatch` because verified-email columns remained while their tables were gone | Drop the feature columns in place on the explicit downgrade. SQLite requires 3.35+ for native column removal, which avoids table rebuild cascades |

The first five PostgreSQL startup regressions all failed against the previous implementation. They exercise fresh CLI startup, production startup with password authentication, startup and CLI upgrade from a legacy 32-character table, and recovery with an empty version table. They pass with the fix. The separate downgrade regression failed before the downgrade repair and passes on both engines. The previously model-only SQL tests now use portable Boolean values and bound binary parameters.

## Implementation decisions and compatibility

Alembic 1.20.1 documents `PostgresqlImpl.version_table_impl` as the dialect hook for new version tables. The PostgreSQL subclass uses it for fresh online migrations and fresh offline SQL. The online path inspects and widens narrow legacy columns transactionally. A revision-length guard checks the entire revision chain before processing it. This avoids renaming `0005`, changing historical stamps, editing user content or recreating application tables on upgrade. SQLite retains ordinary Alembic version-table behavior and its existing foreign-key hook. Application startup refuses stamped databases missing application tables and rejects detected partial schema layouts. Historical offline SQL is left outside the legacy-capacity upgrade path because it cannot inspect an existing server catalog.

The existing production URL can contain escaped characters. Keeping it as an engine or URL avoids an extra pool and percent interpolation. PostgreSQL defaults are a five-second connection timeout, five-second checkout timeout, five pooled connections, five overflow connections, a 30-second server statement timeout and checkout pre-ping. The five settings are configurable through the corresponding `DB_*` variables in `.env.example`. The startup error gives a safe diagnostic for database unavailability. Request-scoped sessions close and roll back through SQLAlchemy. The application does not replay writes after failed transactions or an ambiguous disconnect.

Ordinary API and socket fixtures use the same engine as application lifespan. PostgreSQL mode validates a password-authenticated loopback PostgreSQL 16 target named `mathclass_test` and rejects URL query overrides. Each test allocates and removes only its generated schema. SQLite gives each test a separate file. Lesson restart subprocesses receive the same isolated URL and assert the actual engine. Fixture catalog checks prove the dialect and current schema, so choosing PostgreSQL cannot silently leave HTTP and WebSocket requests on SQLite. Connection termination and the two legacy VARCHAR width probes are PostgreSQL-only. They explicitly skip in SQLite.

| Migration case | SQLite | PostgreSQL 16 |
| --- | --- | --- |
| Empty database via application startup and direct CLI, then rerun | Pass | Pass |
| Empty interrupted version table | Pass | Pass |
| Seeded upgrade from each revision 0001, 0002, 0003, 0004 and 0005 | Pass | Pass |
| Reopen existing head 0006 with seeded annotations | Pass | Pass |
| Existing 32-character version column at revision 0004, startup and CLI | Length unenforced by SQLite | Pass |
| Stamped or partial schema mismatch, missing index at head | Refused | Refused |
| Foreign keys, cascade, Boolean defaults, verified timestamp and file bytes | Pass | Pass |
| Disposable head → 0004 → head, and downgrade to 0001 | Pass | Pass |

Seeded checks cover account password hashes, membership, room ownership, invitations and denials, saved board state, equations, graphs, annotations, files, verification timestamps and per-room domain policy. Verification and policy data are intentionally removed when explicitly downgrading out of that feature. These downgrade scenarios ran only on disposable databases.

## Files and commits

- `ea13a3d` `fix(db): preserve Alembic revision compatibility on PostgreSQL` changed the migration environment, revision 0005 downgrade, database startup and engine code, backend Docker image, Compose and environment example.
- `cbb8736` `test(db): exercise historical migrations on SQLite and PostgreSQL` changed `backend/pytest.ini`, fixture setup, historical migrations, auth and restart coverage, and added `backend/tests/test_database_startup.py`.
- `a1b1147` `ci: require PostgreSQL backend integration tests` added blocking PostgreSQL and fresh Compose jobs, kept the SQLite, frontend, browser and dependency jobs, and bounded job and pytest execution.
- `582cc27` `ci: resolve PostgreSQL service port after job startup` moved service port expansion to the job step. The first workflow was refused before scheduling any jobs. [Rejected workflow](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47662998869)
- `docs(audit): record M8.C6.1 PostgreSQL closure evidence` records this report.

## Verification

Local environment was macOS arm64, Python 3.12.14 from the hashed lock, Alembic 1.20.1, PostgreSQL 16.15, Node 26.7.0 and headless Chrome 158.

| Local command or probe | Observed result |
| --- | --- |
| `cd backend && python -m pytest --db-engine=sqlite -q` | 1,049 passed, 3 explicitly dialect-specific skips, 6 warnings in 42.68s |
| `cd backend && python -m pytest --db-engine=postgresql -q` with disposable loopback URL | 1,052 passed, 6 warnings in 52.40s. Includes real PostgreSQL concurrency, WebSocket, migration and restart cases |
| `cd frontend && npm ci`, `npm test` | Lockfile install exit 0, 1,416 passed in 62 files |
| `cd frontend && npm run lint`, `npm run build` | Both exit 0. Build includes `tsc -b`. Existing React immutability and large-bundle warnings |
| `node e2e/run.mjs` | 94/94 browser checks passed, including two independent browser contexts and SQLite restart/reopen |
| `uv pip sync --offline --dry-run --require-hashes --python <locked-venv>/bin/python backend/requirements.lock` | Checked 37 packages and would make no changes. Both committed lockfiles unchanged |
| Same running application across a disposable PostgreSQL server restart | PASS. A fresh application process created the lesson. After a full PostgreSQL server restart, the same process rejected an unauthenticated read and reopened the stored lesson for the owner |
| Fresh Docker Compose startup | PASS in hosted CI. The local post-fix rebuild encountered a registry metadata stall. The independent native PostgreSQL restart smoke passed |

No product UI changed. The browser run covers existing collaboration and reload behavior. The PostgreSQL smoke covers real signup, login, room creation, lesson save, reopen, authorization and recovery. Wider M8 graph, annotation, PDF and SMTP findings remain in scope for other closure batches.

## GitHub Actions and verdict

**PASS against the M8.C6.1 implementation acceptance criteria.** All six jobs concluded `success` on commit `582cc272e00dd1ef4014467301ae75a662aa7502`. [Implementation CI run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47663070993)

| Hosted job | Exact result |
| --- | --- |
| Backend SQLite | Reported `sqlite`. 1,049 passed, 3 PostgreSQL-specific skips, 6 warnings in 59.25s. [Job](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47663070993/job/146124789483) |
| Backend PostgreSQL 16 | Reported `postgresql`. 1,052 passed, 6 warnings in 118.98s. [Job](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47663070993/job/146124789242) |
| Fresh Docker Compose startup | Healthy PostgreSQL service and API, and `/health` returned `{"status":"ok"}`. [Job](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47663070993/job/146124789554) |
| Frontend | Lock install, lint, unit tests, type-check and production build succeeded. [Job](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47663070993/job/146124789464) |
| Browser | 94/94 passed. [Job](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47663070993/job/146124789477) |
| Dependency drift report | Succeeded as an informational job. [Job](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47663070993/job/146124789467) |

The report-only commit triggers its own [experimental workflow](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/workflows/ci.yml?query=branch%3Aexperimental). Its immutable commit ID and run URL are recorded in the delivery message after the report is pushed and the new run completes.

No hosted database, Neon instance or user data was touched.
