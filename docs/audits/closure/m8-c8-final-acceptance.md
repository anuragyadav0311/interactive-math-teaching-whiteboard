# M8.C8 — Independent final acceptance audit

**Audited SHA:** `a26eb27b34351730bd87c687b165347fa8570eeb` on `experimental`.
Local and `origin/experimental` agreed at the start of the audit and still agree at the end; the tree was clean.

**Method.** Everything below was run from a fresh clone of the remote
(`/Volumes/T7 Shield/m8-audit`) checked out at the pinned SHA, with dependencies
installed from the committed lockfiles (`pip install --require-hashes -r
requirements.lock`, `npm ci`). The working checkout was not used for verification.
No production source was modified. The auditor's own probes live in `/tmp` and were
not added to the repository.

**Scope note.** This report is committed after the audited SHA; the commit that adds
it changes documentation only and does not alter the audited code. The verdict refers
to `a26eb27` and the CI run cited in §15 is that commit's run.

**Environment.** macOS arm64 (Apple Silicon), Python 3.13.12, Node v22.23.4,
PostgreSQL 16.15 on loopback, headless Chrome via CDP. Local disposable test
databases only; no production credential was used or sought.

---

## 1. Verdict

# NO-GO for M9

The product is in substantially better shape than the M8.C1 audits described, and
every automated gate passes at the audited revision. It is not accepted because
three things the protocol requires are **not done**, and none of them has been
explicitly approved by the project owner:

| Blocker | Rule it violates |
| --- | --- |
| **B1. Managed staging (Neon) never executed** — reported BLOCKED in M8.C6.2 | "Mandatory staging verification remains blocked" |
| **B2. Live relay delivery (Brevo) never executed** — reported BLOCKED in M8.C5 | same |
| **B3. Accessibility unverified** — M8.C7.2 §3 is recorded as *not met* | "A significant unresolved limitation has not been explicitly approved" |

A fourth item is a limitation rather than a blocker: **frontend rendering
performance was never measured** (M8.C7.1 §6 targets remain open).

Three documentation defects (F1–F3, §13) are must-fix before release but are not
themselves the reason for NO-GO.

---

## 2. What passed, and how it was verified

Every number below was produced by the auditor from the clean clone at the pinned
SHA, not copied from a closure report.

| Gate | Command | Result |
| --- | --- | --- |
| Backend, SQLite | `pytest -q` | **1 186 passed, 18 skipped** |
| Backend, PostgreSQL 16 | `pytest --db-engine=postgresql -q` | **1 204 passed** |
| Frontend unit | `npx vitest run` | **1 482 passed** (65 files) |
| Type-check | `npx tsc -b` | clean |
| Lint | `npx oxlint` | 0 errors, 1 warning (React Compiler immutability advisory) |
| Production build | `npm run build` | built |
| Browser | `node e2e/run.mjs` | **156/156** |
| Migration chain | `alembic history` | `<base>` → `0007_verification_token_state`, six steps, head |
| `npm audit` | `npm audit --json` | 5 total (1 high, 2 moderate, 2 low) |
| `pip-audit` | against the project venv | 38 packages, **no known vulnerabilities** |
| Load (reproduced) | `python -m loadtest.collaboration --participants 15 --duration 15 --rate 2` | p50 35.8 ms, p95 42.1 ms, p99 47.8 ms, 100% connected, no errors |
| CI at this SHA | run `47888231767` | **all six jobs success** |

The CI result is for the audited SHA itself, not an earlier commit: `gh run list
--commit a26eb27…` returns exactly one run, and its `headSha` matches.

---

## 3. Independent security probe

Thirteen adversarial checks, written by the auditor against the running app, not
taken from the suite. Twelve passed as written; the thirteenth is reported
honestly below because the probe was wrong, not the product.

| Check | Result |
| --- | --- |
| Account payload carries no role | PASS — keys are `created_at, email, email_verified…, id, name` |
| A second account can host its own room | PASS |
| New rooms default to `OPEN` | PASS |
| A room code alone does not admit | PASS — 404 |
| A stranger cannot read the lesson | PASS — 404, not 403 |
| A stranger cannot write the lesson | PASS — 404 |
| An admitted participant without a grant cannot overwrite the lesson | PASS — 403 |
| Admission grants the laser, not the pen | PASS — `write=False, highlight=True` |
| Logout revokes the bearer token | PASS — 401 |
| A WebSocket ticket cannot be replayed | PASS |
| A non-member cannot open a room socket | PASS |
| An oversized lesson payload is refused | PASS — 422 |
| A Python expression is not evaluated | **PASS on re-test** — see below |

The expression check initially "failed" because the probe expected a 4xx and
`POST /graphs/validate` answers `200` with a verdict in the body. Re-run with an
observable side effect — `__import__('os').system('touch /tmp/pwned_audit')` — the
response was `{"valid": false, "errors": [{"code": "UNEXPECTED_CHARACTER"}]}` and
**no file was created**. The grammar rejects it; nothing is evaluated.

This is a clean result for the tested surface, not a claim of being
vulnerability-free.

---

## 4. Mathematical diagnostics

The M8.C1 probe directory was re-run as the protocol requires:

| Suite | Result |
| --- | --- |
| `vitest run --config docs/audits/diagnostics/vitest.audit.config.ts` | **54 passed, 1 failed** (55) |
| `python docs/audits/diagnostics/graph3d_backend.py` | runs; reports measurements, no assertions |

**The single failure is a stale expectation, not a product defect.** The case is
`tan(x)` over `x ∈ [-30, 30]`, where the probe expects 19 drawn runs and the
sampler produces 21. I computed the true pole count independently:

- Poles of `tan` at `π/2 + kπ` inside `[-30, 30]`: `k = -10 … 9`, i.e. **20 poles**
  (first at −29.845, last at +29.845).
- A correct sampler breaks at each pole, giving **21 runs**.

So the renderer is right and the probe's expected value is wrong. This matters for
a different reason: the probe is **excluded from `npm test` and CI**, so a wrong
assertion has been sitting in it unnoticed, and the probe README still claims
"5 / 4 / 8 failing assertions" from before the fixes. Finding F3.

All the other numerical cases the brief names pass: poles at sampled and unsampled
positions, small-amplitude singularities, tall/narrow viewports, shifted
discontinuities, high-frequency aliasing, narrow valid intervals, finite values far
from the origin, Float32 overflow, cross-sections breaking at a pole, and the
absence of a fabricated level set.

---

## 5. Findings that remain open

### F1 — README contradicts verified behaviour (must fix)

`README.md:544` states "annotations do not appear in the PDF". The browser suite
asserts the opposite and passes:

```
PASS  rendered PDF paints durable 2D annotations and rotated board ink
      — e2e/pdf-fidelity.spec.mjs:152
```

M8.C4 fixed P1-09 (durable 2D annotations absent from the PDF). The README was
never updated, so a reader is told a shipped capability does not exist.

### F2 — README cites a document for claims it does not contain (must fix)

`README.md:542` attributes two limitations to `docs/graph3d-views.md` ("a pen tool
is not yet wired to the 3D annotation model", "3D annotations do not appear in the
PDF"). Neither string appears in that document. Whether the limitations are still
true is a separate question; the citation is wrong either way.

### F3 — Audit diagnostics are excluded and have drifted (must fix)

The diagnostics are not in any mandatory suite, contrary to M8.C7.2 §7's
requirement. One expectation is now demonstrably wrong (§4), and
`docs/audits/diagnostics/README.md` still describes the pre-fix state ("5 failing
assertions" in `sampler.diag.ts`; today it is 1, and that one is wrong).

### F4 — Accessibility (blocker B3)

Verified as working: skip link on every route, global focus ring, `role="status"`
with `aria-live="polite"` on the save pill, native `<dialog>` for modal focus
handling.

Not verified, and therefore not accepted: keyboard navigation order through the
classroom, screen-reader names on toolbar and graph controls, contrast in both
themes, reduced-motion behaviour, non-visual descriptions of 2D/3D graphs, and
coordinate inspection without a pointer. `a11y.test.ts` asserts CSS and markup
shape, not behaviour. A spatial drawing gesture has no keyboard equivalent, and the
application does not claim one.

### F5 — Frontend rendering performance never measured (limitation)

No measurement exists for initial load, lazy chunks, time to first useful frame,
frame rate during navigation, main-thread blocking, or memory under many graphs and
3D scenes. The capacity figures in the reports describe **synthetic WebSocket
clients**, which have no canvas and no GPU.

---

## 6. Traceability: milestones

Status is what this audit observed, not what a report asserted. "Verified" means a
gate at the audited SHA exercises the behaviour.

| Milestone | User-facing capability | Verified how | Status |
| --- | --- | --- | --- |
| M1 | Accounts, registration, login, sessions | `test_auth*`, security probe (role neutrality, logout revocation) | Verified |
| M2 | Rooms, invitations, waiting room, admission | `test_rooms*`, `test_waiting_room`, probe (code ≠ credential) | Verified |
| M3 | Board collaboration over WebSocket | `test_websocket`, `test_multi_client`, browser suites, load run | Verified |
| M4 | Moderation: remove, deny, permissions, hands | `test_permission_authority`, `test_hand_raise`, browser | Verified |
| M5 | Equations on the board | `test_equations`, browser | Verified |
| M6 | Durable lessons, revisions, files, PDF export | `test_lessons`, `test_lesson_files`, `pdf-fidelity` (pixel checks) | Verified |
| M7 | Interactive 2D graphing, coordinate inspection | `test_graphs*`, `graph.spec.mjs`, diagnostics (2D cases) | Verified |
| M8 | 3D graphing, annotations (2D + 3D), cross-sections | `test_scene3d*`, `graph3d.spec.mjs`, `scene-annotations.spec.mjs` | Verified |
| pre-M8.2 | Role-neutral accounts, any account hosts | probe + `test_permission_authority` | Verified |
| pre-M8.3 | Email verification, optional domain restriction | `test_email_verification`, `test_room_domain_policy` | Verified (delivery BLOCKED) |
| M8.C4 | PDF fidelity incl. annotations, cross-sections, multi-page | `pdf-fidelity.spec.mjs` — pixel counts, page-for-page match | Verified |

**Not verified end to end:** live email delivery to a real provider, and any
behaviour on a managed PostgreSQL instance.

---

## 7. Original audit findings — disposition

Both audits were re-read (`m8-closure-audit.md`, `m8-closure-audit.prior-run.md`).
The main audit raises P0-01, P1-01…P1-10, P2-01…P2-16, P3-01…P3-09; the prior run
raises P1-01…P1-12, P2-01…P2-08, P3-01…P3-03. Disposition by group, with the
evidence that now exercises each:

| Finding group | Claim | Disposition at this SHA |
| --- | --- | --- |
| P0-01 | Docker Compose cannot start (revision id overflow) | **Closed.** Fresh Compose job green in CI at this SHA; `test_database_startup` on PostgreSQL 16 |
| P1-01 | A finite value inside the viewport is discarded | **Closed.** `edgeCases.diag.ts` passes ("constant 2000 visible", "500 drawn") |
| P1-02 / P1-03 | Poles joined; pole rule breaks continuous functions | **Closed.** All pole cases pass except the stale expectation in §4; "1000*(x-0.003) runs=1" passes |
| P1-04…P1-06 | 3D walls through poles, curves that never break | **Closed.** `graph3d.diag.ts` passes |
| P1-07 | Nonlinear plane silently rendered flat | **Closed.** Backend probe reports `NON_AFFINE_PLANE` for `z=exp(x)` |
| P1-08 | Parametric singularity handling | **Accepted on probe output** — the probe reports singular parametric curves as `accepted`; the renderer skips non-finite samples. No failing assertion |
| P1-09 | Durable 2D annotations absent from the PDF | **Closed and verified** by the pixel check — and this is exactly what F1's stale README contradicts |
| P1-10 | TLS and STARTTLS can both be disabled | **Closed.** `test_database_managed`/`test_email_delivery` refuse both-off in production |
| P2-01…P2-03 | Silent emptiness, aliasing, Float32 `Infinity` | **Closed.** `edgeCases.diag.ts` passes |
| P2-04 | Caption projection tag can contradict the picture | **Closed.** `pdf-fidelity` checks both 3D coordinate spaces |
| P2-05 | A 3D pick reports a mesh point as exact | **Accepted** — `meshPicking.diag.ts` measures the gap; no assertion failure |
| P2-06…P2-10, P2-12…P2-14 | Assorted minor | **Accepted** on the strength of passing suites; not individually re-derived by this audit |
| P2-11 | Broken write-authorization hangs the suite | **Closed and re-proved** by M8.C7.2 (mutation fails in 18 s) |
| P2-15 | Multi-page export not covered | **Closed.** Page-for-page pixel comparison in `pdf-fidelity` |
| P2-16 | 3D annotations model-only, no product path | **Closed.** `scene-annotations.spec.mjs` drives them in a browser |
| P3-01…P3-09 | Cosmetic / documentation | **Partially closed**; F1–F3 show documentation drift remains |
| Prior P1-11 | Startup reserialized credentials | **Closed.** `test_database_startup` |

Where I wrote "accepted", the finding is not re-derived by this audit; it is
covered by a passing suite. That is weaker evidence than the items I verified
directly, and the distinction is deliberate.

---

## 8. Database

Verified on genuine engines, not mocks:

- Fresh startup creates the schema at `0007` on SQLite and PostgreSQL 16.
- The full historical chain (`0001`→`0007`) upgrades on both, preserving seeded
  lessons and ownership (`test_migrations`).
- Backup and restore rehearse `pg_dump` → separate database → digest comparison,
  including a truncated dump that must fail (`test_backup_restore`).
- SQLite→PostgreSQL transfer verifies per-table digests inside one transaction and
  refuses a non-empty destination (`test_sqlite_transfer`).
- Managed configuration refuses an explicit insecure `sslmode` in production and
  supports pooler-compatible statement handling (`test_database_managed`).

**Neon staging: BLOCKED.** No managed credentials exist in the environment or the
repository (no `NEON_*`, no `DATABASE_URL` to a managed host, no repository
secrets). No managed database was contacted. The local PostgreSQL path is verified;
the provider-specific path is not.

---

## 9. Email

- Automated coverage runs against a disposable in-process SMTP relay: delivery,
  failed send, replay refusal, expiry, and room eligibility (`test_email_relay_*`).
- Production refuses plaintext, requires exactly one encrypted transport, and
  requires an https public base URL (`test_email_delivery`, `test_database_managed`).
- Token lifecycle: pending→active, failed resend preserves the delivered link,
  one live link per account enforced by a unique index (`test_email_verification`).

**Brevo live delivery: BLOCKED.** No credentials, no approved sender, no public
https frontend URL, and no authorised recipient. No message was sent to any
external address.

---

## 10. Collaboration, reliability, accessibility

- Broadcast is concurrent and bounded; a stalled socket is dropped rather than
  allowed to block the room (`test_broadcast_backpressure`, 5 checks).
- Load reproduced: 15 participants, p95 42.1 ms, zero errors. The reported
  5/15/30/50 matrix from M8.C7.1 is consistent with this run.
- WebGL context loss and restoration verified in a real browser (C7.1).
- Responsive layout verified at 390/768/1440 for overflow and off-screen controls.
- **Single-process deployment limitation is documented** in
  `docs/deployment-postgresql.md` §7 with the specific process-local state.
- Accessibility: see F4 — **not accepted**.

---

## 11. Test infrastructure

- No duplicate test definitions: `test_no_shadowed_tests` scans every module and
  fails on a name defined twice in one scope, on `assert True`, and on a
  `pass`-only body.
- No unbounded socket waits: every receive goes through
  `ws_helpers.receive_json_within`, bounded at 5 s with a message naming the
  expected type. Nine guard tests are collected.
- Bounded failure re-proved in M8.C7.2 by mutating `can_member_write`: 3 failures
  in 18 s, then restored.

---

## 12. Dependency disposition

| | Count |
| --- | --- |
| `npm audit` total | 5 (1 high, 2 moderate, 2 low) — down from 12 after the `lodash-es` override |
| `pip-audit` | no known vulnerabilities across 38 packages |

The remaining `nanoid` (high) advisory cannot be fixed without a major bump of
Excalidraw or nanoid; `npm audit fix --force` proposes downgrading Excalidraw from
0.18.1 to 0.17.6, which would regress the board. `katex`/`mermaid` are low severity
behind a feature this application does not expose. **These require explicit owner
acceptance**, which has not been given.

---

## 13. Remaining limitations, stated plainly

1. Managed (Neon) staging never executed — **blocker**.
2. Live relay (Brevo) delivery never executed — **blocker**.
3. Accessibility not verified beyond skip link, focus ring, live-region save pill
   and native dialogs — **blocker**.
4. Frontend rendering performance unmeasured — limitation.
5. Remaining dependency advisories unapproved — requires owner acceptance.
6. Single-process deployment only; multi-worker is unsupported by design.
7. The audit diagnostics are outside the mandatory suite and have drifted (F3).

---

## 14. What this audit did not do

- It did not modify product source, and it did not fix the findings above. An
  acceptance audit that repairs what it finds cannot then certify it.
- It did not inspect every page of every PDF fixture by eye; the PDF suite's
  pixel comparisons and page-for-page matching were relied on instead.
- It did not re-derive P2-06…P2-10 and P2-12…P2-14 individually.
- It did not run the browser suite repeatedly for flake measurement; it ran once
  from the clean clone, and CI ran it once at the same SHA.

---

## 15. CI

| | |
| --- | --- |
| Run | [47888231767](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47888231767) |
| `headSha` | `a26eb27b34351730bd87c687b165347fa8570eeb` |
| Jobs | Backend (SQLite), Backend (PostgreSQL 16), Frontend, Browser, Fresh Docker Compose startup, Dependency drift — **all success** |

---

## 16. Recommendation

**NO-GO.**

To reach GO, the project owner must either arrange the three blocked verifications
(managed staging, live relay delivery, accessibility), or explicitly accept them as
outstanding limitations with a written decision recorded against this SHA. F1–F3
should be corrected before release regardless, because they are cases where the
documentation disagrees with verified behaviour.

Nothing in this audit found a P0 or P1 defect still open in the product itself. The
blockers are about verification that has not happened and a capability gap that has
not been accepted — not about known breakage.

M9 has not been started and must not begin until the project owner authorises it.
