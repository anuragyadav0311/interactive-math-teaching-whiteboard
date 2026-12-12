# M8.P0 — Main integration and local development baseline

**Batch:** M8.P0 (after M8.8, before M9)
**Owner authorization:** merge `experimental` into `main`; integrate first, then build.
**Parallelism:** one agent, no product redesign.

## 1. Repository integration

Refs were fetched and re-read before acting; the recorded SHAs were still current:

| Ref | SHA before integration |
| --- | --- |
| `origin/main` | `8f9e145ca3a8f33404301b77160fe3063bf2bb2c` |
| `origin/experimental` | `7b7a3f5a403b5a4445dc3ebb7ad2ba143db5b307` |

- `git merge-base --is-ancestor origin/main origin/experimental` → true; `git rev-list --left-right --count origin/main...origin/experimental` → `0 217`. No divergence, so no merge commit or conflict resolution was needed.
- Local state: clean tree on `experimental`, tracking `origin/experimental`; local `main` equal to `origin/main`; one stash and eleven additional worktrees (old experimental branches, detached baselines, `.integration-work`) were left untouched; ignored configuration (`.env.local`, `backend/mathclass_dev.db`, the dated demo database) was neither read into the repository nor modified.
- Integration used fast-forward only, in this order: `git switch main`, `git merge --ff-only origin/main`, `git merge --ff-only origin/experimental`. No reset, force push, squash or history rewrite; `experimental` was not deleted.
- After the fast-forward, `main` contains both histories (`8f9e145…` and `7b7a3f5…` are both ancestors), the working checkout is `main`, tracking `origin/main`.

**Committed product changes lost:** none. The 217 commits change 459 files (+119,619 / −2,965) and delete exactly three files, all in one intentional, documented refactor — `516221d refactor: remove the built-in audio, video and WebRTC calling stack` (`backend/tests/test_audio_signaling.py`, `frontend/src/components/Classroom/AudioSink.tsx`, `frontend/src/services/audioRTC.ts`). The removal ships with its own guard (`frontend/src/mediaRemoval.test.ts`) and a plan (`docs/milestone-3-media-removal-plan.md`); the product now directs rooms to Google Meet (README, "Rooms use Google Meet").

### Hosted push — blocked on this machine

`git push origin main` was attempted normally and failed:

```
fatal: could not read Username for 'https://github.com': terminal prompts disabled
```

The sandbox hides the credential store the push needs (`credential.helper = osxkeychain` resolving to `gh auth git-credential`; `~/.config/gh/config.yml` is unreadable here) and `GITHUB_TOKEN` is not set. Running the same push with the user's own permissions was not available in this run. Local `main` is therefore ahead of `origin/main` by 217 commits plus this batch's commits, and must be pushed from a terminal that can authenticate:

```bash
cd "/Volumes/T7 Shield/interactive-math-teaching-whiteboard"
git push origin main
```

**Hosted CI evidence (read, not assumed):** GitHub Actions run `49004355675` at `7b7a3f5a403b5a4445dc3ebb7ad2ba143db5b307` renders as **Success** and lists all six jobs — Backend (SQLite), Backend (PostgreSQL 16), Fresh Docker Compose startup (PostgreSQL 16), Frontend (npm ci, lint, type-check, build), Browser (graph scenarios against a real stack), Dependency drift report (non-blocking). The Actions API itself answered `403 API rate limit exceeded` for this shared address, so the run page was read instead. CI for the branch `main` at the new commit will exist only after the push; it is not claimed here.

## 2. Revised acceptance scope (owner decision)

Deferred, by the owner, and **not** M8 failures:

| Deferred | Meaning |
| --- | --- |
| Neon (managed PostgreSQL) | Development and review run on local SQLite or a local PostgreSQL cluster. |
| Brevo (managed SMTP) | Development uses the console adapter or a test outbox; no external provider is contacted. |
| Externally hosted deployment | Local and Compose stacks stay the deployment target for now; managed hosting moves to M11. |

Preserved and still exercised: PostgreSQL models and migrations, both Alembic migration paths, SMTP adapters and production TLS enforcement, email verification security, and the CI jobs above (SQLite, PostgreSQL, Docker Compose, frontend, browser). No adapter, migration or CI job was removed to make the deferral true.

## 3. Root cause of the startup failure, and the fix

Symptom: startup refused a development database whose `lessons.updated_at` was declared `TIMESTAMP` while the model declares `DATETIME`, and the only local fix had been a manual repair of one file.

Measured cause: `_verify_head_schema` (`backend/app/database/migrations.py`) runs Alembic `compare_metadata` with `compare_type=True` after a database reaches head. SQLite reflection returns the declared type `TIMESTAMP`; the model's `DateTime` compares unequal, so startup raised `SchemaMismatch: Database at Alembic head has schema drift: modify_type` — although SQLite gives both declarations NUMERIC affinity and SQLAlchemy parses the text through the model's own column type, so values round-trip unchanged. Reproduced on a disposable database (not the owner's) by rewriting the column with Alembic batch mode, then calling `ensure_current`.

Fix: `_same_datetime_type_on_sqlite` passes a custom `compare_type` callable that treats TIMESTAMP/DATETIME spellings as equal **only on SQLite and only within the datetime family**; everything else, and every comparison on PostgreSQL, keeps the default. Rebuilding the table to respell the column was rejected deliberately: the batch rebuild drops and recreates `lessons` and cascades into lesson files. A genuine difference (e.g. `title` VARCHAR → TEXT) is still refused.

Regression tests appended to the existing file `backend/tests/test_migrations.py`:

- `test_timestamp_declared_datetime_column_is_not_drift` — failed before the fix with the reported `SchemaMismatch`, now proves: the declaration is accepted, the stored timestamp and lesson title survive untouched, and two further starts are idempotent.
- `test_genuine_type_drift_at_head_is_still_refused` — changing a column's type is still drift on SQLite and PostgreSQL.

## 4. Local startup reliability

Exercised on disposable databases and a disposable PostgreSQL 16 cluster; the owner's real database was never opened for writing.

| Scenario | Result |
| --- | --- |
| Fresh local installation | New SQLite file created, migrations applied to `0007_verification_token_state`, `/health` 200, `/health/ready` `ready`. |
| Existing supported database upgrades | Alembic upgrade path tested (SQLite and PostgreSQL suites, migration tests). |
| Existing lesson preservation | Lesson created, backend killed and restarted, lesson returned with its notes; also preserved across the TIMESTAMP rewrite. |
| Old schema versions | Covered by `test_migrations.py` (pre-M6, revision without DDL, missing index); TIMESTAMP variant added above. |
| Idempotent startup | Two consecutive starts on the same database change nothing. |
| Backend restart | Lesson readable after restart, same revision. |
| Frontend/API configuration | Frontend reads `VITE_API_URL` directly (no dev proxy); CORS origins come from `CORS_ORIGINS`; dev CSP is not injected (`VITE_CSP=1` only), so LAN testing needs no exception. |
| SQLite foreign keys | App connections report `PRAGMA foreign_keys = 1` (set on every connection); inserting a `lesson_files` row for a missing lesson is rejected with `OperationalError`. A raw `sqlite3` CLI connection reports 0 because the pragma is per connection — that is expected, not the app path. |

The documented workflow now lives in the README ("Local startup on macOS, Linux and Windows"): per-OS venv commands, the persistent `backend/mathclass_dev.db`, upgrade and restart behaviour, readiness endpoints, safe recovery for genuine schema drift (back up, `check-schema`, `migrate`; never auto-delete), console email behaviour that cannot relax verification, and LAN testing with the API bound to `0.0.0.0` plus `VITE_API_URL`/`CORS_ORIGINS`. WebSocket authentication uses a short-lived ticket sent as the first frame, so no socket origin list is maintained.

## 5. Verification (this run, integrated `main`)

| Check | Command | Result |
| --- | --- | --- |
| Backend, SQLite | `cd backend && .venv/bin/python -m pytest -q --db-engine=sqlite` | see §5.1 |
| Backend, PostgreSQL 16 | `MATHCLASS_TEST_POSTGRES_URL=… pytest -q --db-engine=postgresql` | see §5.1 |
| Backend regressions | `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` | see §5.1 |
| Frontend locked install | `cd frontend && npm ci` | completed from `package-lock.json` (305 packages) |
| Frontend lint | `npm run lint` | 0 errors; 27 pre-existing warnings |
| Frontend unit tests | `npm test` | 69 files, 1664 tests passed |
| Audited diagnostics | `npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts` | 6 files, 55 tests passed |
| Mathematical probes | `node docs/audits/m8-math-regressions.mjs` | all checks PASS |
| Type-check + build | `npm run build` | passed |
| Browser integration | `node e2e/run.mjs` | see §5.1 |
| Docker Compose | `docker compose up --build --wait` | not run: no Docker daemon on this machine (`dial unix /var/run/docker.sock: no such file or directory`); the CI job is preserved |
| Hosted CI at pushed SHA | — | blocked: push unavailable (see §1); run `49004355675` at `7b7a3f5` was green |

### 5.1 Recorded results

- **Backend, SQLite** (`--db-engine=sqlite`): `1220 passed, 18 skipped` in 64.55 s (exit 0).
- **Backend, PostgreSQL 16** (`--db-engine=postgresql` against a disposable local cluster, scram password auth): `1238 passed` in 247.70 s (exit 0). Docker was unavailable, so the cluster was created with the installed PostgreSQL 16.15 binaries under `/tmp` and removed from consideration afterwards; no project database was touched.
- **Backend regression probe** (`docs/audits/m8-backend-regressions.py`): every probe printed `PASS`, exit 0 (SQLite).
- **Frontend locked install**: `npm ci` completed from `package-lock.json`. The machine's user-level npm cache contains root-owned entries (a pre-existing condition), so the install used a temporary cache (`--cache /tmp/...`); no repository or npm configuration was changed.
- **Frontend lint**: `0 errors`, 27 warnings (all present before this batch).
- **Frontend unit tests**: `69 files, 1664 tests passed`.
- **Audited diagnostics**: `6 files, 55 tests passed`.
- **Mathematical probes** (`node docs/audits/m8-math-regressions.mjs`): all checks `PASS`, including 2D interval, steep-line, 3D cross-section and plane checks.
- **Type-check + build** (`npm run build`): passed.
- **Browser integration** (`node e2e/run.mjs`): `247/247 checks passed`, exit 0. An earlier run, started while the PostgreSQL suite was using the same machine, reported 244/247: the three failures were in `sync-recovery.spec.mjs` ("a parameter edit on a stale base is rebased, not refused", "the rebase keeps the parameter edit", "the rebase does not undo the other move"). That suite alone then passed 25/25, and the full idle rerun passed 247/247, so the three are load-sensitive timing checks, not a product regression; they are reported here rather than silently dropped.
- **Recovery CLI** (`python -m app.cli migrate` / `check-schema`): on a fresh database and on the TIMESTAMP-declared variant, `check-schema` printed `schema: ready` and exited 0, matching the README instructions.
- **Docker Compose**: not run (no daemon: `dial unix /var/run/docker.sock: no such file or directory`). The CI job is preserved.

## 6. Open items

- Push `main` to `origin/main` from an authenticated terminal (exact command in §1), then confirm the CI run for that SHA. This batch cannot do it from here without credentials.
- Docker Compose startup is covered by CI but was not run locally because no daemon is available.
- Neon, Brevo and managed hosting remain deferred to M11 by the owner; nothing in this batch depends on them.
