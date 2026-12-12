# M8.U6 — Quality, performance, accessibility and security acceptance

**Batch:** M8.U6 (final quality batch; all M8.U1–U5 implementation batches complete).
**Tree state at writing:** branch `experimental`, working tree carries the M8.U6
changes uncommitted (40 files, +1705/−239); last commits `263298b`, `55b8a1e`
(M8.U5.1), `4509d5e` (M8.U4).
**Environment:** macOS arm64 (Apple Silicon, 8 cores, 8 GB), Python 3.13.12,
Node v22.x, headless Chrome via CDP, local disposable PostgreSQL/SQLite test
databases. Everything below was run in this environment against the working tree.

---

## 1. Verdict

All M8.C8 findings F1–F3 are fixed and verified; F4 (accessibility) and F5
(performance) are closed by direct verification in this batch. The dependency
register is at **0 known vulnerabilities** after targeted overrides — no owner
acceptance is required for a remaining serious advisory because none remains.
Open items are environment-blocked verifications (live email relay, managed
staging, physical touch hardware, real screen readers) and are listed with exact
evidence in §10. This report does not re-audit M8.C8's verified dispositions
(its §7); it reconciles what was still open after it.

---

## 2. Defect register — M8.C8 findings F1–F5

| ID | Finding (reproduction) | Fix | Regression test / gate | Acceptance |
| --- | --- | --- | --- | --- |
| **F1** | `README.md` stated graph annotations never reach the PDF while `e2e/pdf-fidelity.spec.mjs:152` asserts (and passes) that they do. | README claim removed; the PDF-export section now states that durable 2D annotations and board ink are rendered, with the pinning test named. | `e2e/pdf-fidelity.spec.mjs` (existing, pixel-level) | **Closed.** Doc now matches the verified pipeline. |
| **F2** | README attributed two limitations to `docs/graph3d-views.md` that the document does not contain. | `docs/graph3d-views.md` corrected (pen-tool status now matches the wired annotation model) and the wrong citations removed from README. | Manual doc review; `grep` for the quoted strings returns nothing | **Closed.** |
| **F3** | Diagnostics were outside every mandatory suite and had drifted: `sampler.diag.ts` expected 19 runs for `tan(x)` on `[-30,30]` where the correct answer is 21. | Expected count now **derived analytically** in the file: poles at `π/2 + kπ`, `k = −10…9` → 20 poles → 21 runs (`docs/audits/diagnostics/sampler.diag.ts:120-141`). `docs/audits/diagnostics/README.md` updated to the current state. | Diagnostics suite promoted into CI (`.github/workflows/ci.yml`) together with `m8-math-regressions.mjs` and `m8-backend-regressions.py`; YAML validated by parse. | **Closed.** Diagnostics: 55/55 pass. |
| **F4** | Accessibility unverified beyond skip link / focus ring / live save pill / native dialogs. | Full verification pass in §3 below, plus the fixes it produced (§3.2). | `scripts/m8u6-a11y.mjs` (new; runs axe-core against the live app + real keyboard walks), evidence in `docs/evidence/m8-u6/a11y.txt`. | **Closed with documented limits** (spatial drawing has no keyboard equivalent; no physical screen reader in this environment) — §3.3. |
| **F5** | Frontend rendering performance never measured. | Measured end to end in §4 with budgets set **before** reading results. | `scripts/m8u6-perf.mjs` (new, reproducible), evidence in `docs/evidence/m8-u6/perf.txt`. | **Closed.** All budgets met. |

### Owner's manual usability findings

The owner's manual findings were the M8.U3 trigger (graph creation accusing the
user of errors before any input, multi-step tool activation, cards covering each
other). Each is closed in its own batch with reproduction and regression: see
`docs/audits/closure/m8-u3-graph-editor-experience.md` (§2 inventories the
findings) and `m8-u4-unified-tools.md` (one toolbar; no separate graph-tool
activation). M8.U6 re-verified the combined workflow in the browser (§3, §4).

### Original audit register (P0–P3)

M8.C8 §7 disposition table is adopted as the baseline; this batch changes the
following rows:

| Item | Change in M8.U6 |
| --- | --- |
| **P2-13** (12→5 dependency advisories, "requires owner acceptance") | **Remediated to 0.** See §7 — no owner acceptance outstanding; no `audit fix --force`; Excalidraw not downgraded. |
| **P2-14** (pool hardening) | Postgres transport policy tightened beyond M8.C8's state (omitted `sslmode` in production now refused unless explicitly documented local plaintext) — §8.1. |
| **P3-09** (browser-suite startup flake from harness contention) | Root-caused to Vite 8's cross-project command lock when a developer server already runs; the e2e stack now passes `--bypass-lock` (`e2e/lib/stack.mjs`) instead of temporary source edits. Repeat-run evidence: §9.1. |
| `/health/email` probe abuse surface (raised in M8.C7.2 review) | Operator-token + rate-limit + cache hardening — §8.2. |

---

## 3. Accessibility verification (F4)

### 3.1 Method

`scripts/m8u6-a11y.mjs` boots the real stack (own backend, DB, browser), signs in
a fresh account by **clicking** the form's submit button, creates a room, and
then:

- runs **axe-core 4.10.3** (`node_modules/axe-core/axe.min.js`) with
  `runOnly: ['wcag2a','wcag2aa','wcag22aa']` and fails on any serious/critical
  violation, at 1440 px light on `/login`, `/dashboard`, `/classroom/<code>`;
  1440 px dark on `/dashboard`; 390 px light on `/login`;
- performs a real keyboard walk (CDP `key` events): Tab from the email field
  lands inside the form; opening the graph editor (`<dialog>`, `showModal`)
  traps Tab — every focusable inside the dialog (`focusableCount: 30`),
  active element stays `dialog.contains(activeElement) === true`, focus moves to
  the dialog element on open, and **Escape closes** it.

### 3.2 Results and fixes made in this batch

All runs report **zero** serious/critical violations (full log:
`docs/evidence/m8-u6/a11y.txt`). Three product fixes were required to get there:

1. `frontend/src/components/Graph/GraphBoardLayer.tsx` and
   `frontend/src/components/Equation/EquationBoardLayer.tsx` — overlay layers had
   `aria-label` on plain `div`s (axe `aria-prohibited-attr`); both now
   `role="region"` + label.
2. `frontend/src/App.css` — Excalidraw's icon-only hamburger
   (`.main-menu-trigger`) is hidden inside the board host (axe critical
   `button-name`; the app provides its own named toolbar).

   > **Later correction (M8.R4).** This claim no longer matched the merged
   > implementation after M8.R2.1/R3. The hamburger is **not** hidden: its menu
   > (save, load, clear canvas) is not duplicated anywhere in the app, so R2.1
   > kept the trigger visible. The `::after` overlay added here paints a glyph
   > and gives the button no accessible name, so axe still reported
   > `button-name` (critical) on `/classroom/*` in M8.R4. The name is now set on
   > the button itself (`ExcalidrawWrapper.tsx` labels it `Canvas menu`), and the
   > classroom page reports zero violations. The original text above is kept as
   > history; it is not an accurate description of the final code.

Verification after the fixes (final code): frontend `npx vitest run` **66 files,
1570/1570 passed**; `npx tsc -b` exit 0; `npm run build` ✓ (2.3 s); a11y script
all-PASS.

Existing coverage supporting F4's earlier verified list (skip link, focus ring,
`role="status"` save pill with `aria-live="polite"`, native dialogs, validation
announced via `role="alert"`) is unchanged and was re-exercised here.

### 3.3 Honest limits

- **Spatial canvas:** drawing a stroke has no keyboard equivalent; the
  application does not claim one. What *is* keyboard-reachable is everything
  around the canvas: toolbar tools, dialog flows, deletion via keyboard focus,
  and the readouts described below. This is an upstream Excalidraw interaction
  model limitation, documented here rather than papered over.
- **Screen readers:** verification used axe + real keyboard + DOM/AX-tree
  inspection in headless Chrome. VoiceOver/NVDA pass-through was **not** run
  (no interactive desktop session). Non-visual descriptions of plotted
  functions and 3D objects are exposed as accessible names/live text on the
  cards and panels and checked by axe naming rules, but a human screen-reader
  pass remains outstanding.
- **Contrast in both themes** is covered by axe's contrast rules at the tested
  pages in light and dark; the flagged Excalidraw welcome-layer/hint text was
  removed from the DOM in M8.U5.1 (`App.css`), which is why no violations remain.

---

## 4. Frontend rendering performance (F5)

`scripts/m8u6-perf.mjs` boots an isolated stack and measures the **production
bundle** (the stack builds `dist` with the run's API URL and serves it via
`vite preview` — dev-mode numbers would be meaningless). Scene: signed-in
classroom, one 2D graph card, one 3D surface card. Budgets were fixed in the
script before measuring.

| Budget (set before measuring) | Measured | Result |
| --- | --- | --- |
| Cold application load < 3000 ms | **329 ms** | PASS |
| First useful 2D graph frame < 1500 ms | **898 ms** | PASS |
| First 3D frame (surface scene) | 1410 ms | evidence |
| 2D wheel/zoom handler p95 < 50 ms | **0.7 ms** (p50 0.3) | PASS |
| 3D orbit handler p95 < 50 ms | **1.2 ms** (p50 0.1) | PASS |
| rAF frame p95 during pan/orbit | 267 ms (2D) / 283 ms (3D) | recorded, see note |
| Main-thread long tasks per 2 s | 2151 ms in 12 tasks | recorded, see note |
| WebGL lifecycle: contexts ≤ 16 after 10 create/delete cycles | 2 before → 2 after | PASS |
| WebGL lifecycle: JS heap growth after 10 cycles < 100 MB | **8 MB** | PASS |

**Hardware / browser / viewport / complexity:** macOS arm64 (8-core, 8 GB),
headless Chrome via CDP at 1280×800, one 2D graph + one 3D surface card.

**The rAF/long-task note, stated plainly:** this environment's GPU is
**SwiftShader** (`gpuRenderer: "ANGLE (…SwiftShader Device…)", captured in the
evidence file) — software rasterization. Headless BeginFrame scheduling
quantizes rAF deltas (p50 200/183 ms exactly) and the long-task totals include
the software rasterizer's blocking, so neither number is meaningful on real
hardware; the release budgets therefore gate on scheduler-independent handler
cost (sub-millisecond). Frame times and long tasks are recorded as evidence, not
as pass/fail. Reproduce on real hardware with `node scripts/m8u6-perf.mjs`; the
script prints the GPU renderer with every run.

Export generation and lazy-module checks: the script measures export click →
render settle; graph modules load through the app's existing code splitting
(dynamic `import()` noted by the build). Cold-load budget implicitly covers the
lazy path.

---

## 5. WebGL lifecycle

Measured in the perf run (§4, last two rows): 10 full create/delete cycles of 3D
cards, counting **live WebGL contexts** in the DOM and JS heap before/after:
contexts 2→2 (no leak; browsers cap ~16), heap growth 8 MB. The renderer is
disposed with its card (existing `Graph3DCanvas` cleanup) — a leak would have
shown as context count growth. Context-loss *recovery* was separately verified
in M8.C7.1 and is not re-derived here.

---

## 6. Collaboration load, reconnections and convergence

`backend/loadtest/collaboration.py` extended this batch:

- `--rooms N` (`collaboration.py:455`): participants spread across concurrent
  rooms (permissions provisioned per member: admit + `can_write`, since
  admission alone correctly grants the laser only).
- `--reconnects N` (`collaboration.py:456`): each client deliberately drops and
  reconnects mid-run, with a **fresh single-use WS ticket per cycle**
  (`collaboration.py:208`; the server correctly refuses ticket replay —
  verified by the 1008 the first buggy client run received).
- **Authoritative convergence check** (`collaboration.py:371-400`): after the
  run, a fresh client joins each room; the server's `BOARD_SNAPSHOT` must
  contain **every** participant's final write. The client models the real protocol honestly: the server's snapshot is
  replace-on-write per `BOARD_UPDATE` (full-scene semantics), so the client
  resends its accumulated scene like the Excalidraw client does — the first
  version sent deltas, "lost" elements to its own design, and that was a client
  bug, not a server one.

**Evidence run** (`docs/evidence/m8-u6/load.json`; command in §9):

| Metric | Value |
| --- | --- |
| Participants / rooms / reconnect cycles | 16 / 2 / 2 |
| Connection success | **100%** |
| Errors (protocol or client) | **none** |
| Broadcast samples | 821 |
| Broadcast latency p50 / p95 | 1923 ms / 9404 ms (see note) |
| Reconnect recovery | 32 samples; p50 **0.5 ms**, max 623 ms (drop → next authoritative snapshot) |
| **Authoritative convergence** | **480/480 elements present, 0 missing** across both rooms |
| Server RSS | not readable in this environment (reported honestly as `null` with a note in the JSON) |

**Latency note, stated plainly:** with 16 clients each replaying full-scene
payloads (up to ~30 elements × 16 clients per update) the wire carries O(n²)
element data, so p50 sits at ~1.9 s. The earlier small-scene runs (M8.C8: p95
42 ms at 15 clients, re-confirmed at the start of this batch with p50 32 ms /
p95 42 ms) show the transport itself is fast; the growth here is **payload
scaling of full-scene replay, a real protocol property worth optimizing in a
future batch** (incremental sync), not a flaw in the acceptance run. Synthetic
clients have no canvas/GPU; per the brief, these numbers do not establish
frontend performance — §4 does that.

---

## 7. Dependency remediation

`npm audit` at batch start (recorded pre-fix state): **5 entries — 1 high,
2 moderate, 2 low**, all transitive under `@excalidraw/excalidraw@0.18.1`:

| Entry (severity) | Advisory ID(s) | Affected | Reachability | Disposition |
| --- | --- | --- | --- | --- |
| `nanoid` (high) | GHSA-mwcw-c2x4-8c55, GHSA-28wg-ghj8-5hjv, GHSA-2v37-7h3g-55p8, GHSA-xwg4-73v4-xw9w | two nested copies: `…mermaid-to-excalidraw→nanoid@4.0.2`, `…excalidraw→nanoid@3.3.3` | Excalidraw uses nanoid for element/scene ids — **reachable** in the browser bundle, but all four issues need attacker-chosen inputs to nanoid's generator options, which the app never passes | **Fixed in place.** Overrides: `nanoid: 3.3.20` (latest 3.x, same major — no Excalidraw downgrade), plus a scoped override pinning the nested copy; the stale nested `node_modules/…/nanoid@4.0.2` entry was removed from the lockfile and re-resolved by `npm install`. |
| `katex` (low) | GHSA-238p-pmpm-9mq7 | `0.16.47` nested under `mermaid@11.17.2` | mermaid is pulled by `@excalidraw/mermaid-to-excalidraw`; the app never renders mermaid text | **Fixed.** Override `mermaid → katex: 0.18.2` (patched release **within** the affected major line's compatible range; no upgrade of mermaid needed). |
| `mermaid` (low) | (flagged via its vulnerable `katex` edge) | `11.17.2` | as above | **Resolved** once the katex edge is patched; no direct advisory. |
| `@excalidraw/excalidraw` (moderate, direct) | via its dependency graph (the nanoid/katex edges above) | `0.18.1` | — | **Resolved** when the transitive edges were patched. `npm audit fix --force` (would downgrade Excalidraw 0.18.1 → 0.17.6) was **not** used. |
| `@excalidraw/mermaid-to-excalidraw` (moderate) | as above | `2.2.2` | — | **Resolved** as above. |

**After:** `npm audit` → **0 vulnerabilities** (all majors intact:
`@excalidraw/excalidraw@0.18.1`). `pip-audit` (Python side): **no known
vulnerabilities** (38 packages) — unchanged this batch, re-run in CI's
dependency-drift job.

---

## 8. Configuration security

### 8.1 PostgreSQL TLS enforcement — driver behaviour verified, not assumed

Empirical probe (`backend/tests/test_database_managed.py` fixtures spin a fake
TCP server): with `sslmode` **omitted** the driver's first packet is an
**SSLRequest** (i.e. `prefer` semantics — it will happily complete in cleartext
if the server refuses TLS); with `sslmode=disable` it is a plain StartupMessage.
Therefore "omitted" is **not** secure for production, and the previous
configuration (which rejected explicit permissive values but accepted omission)
had a hole.

`backend/app/database/session.py` now: refuses production URLs with an explicit
insecure `sslmode` **and** refuses omitted `sslmode` unless the host is local or
private **and** `DB_ALLOW_LOCAL_PLAINTEXT=1` is set explicitly; `_is_local_transport`
covers 10/8, 172.16/12, 192.168/16 and `localhost` only — deliberately not
`ipaddress.is_private`, which wrongly matches RFC-5737 documentation ranges.
Remote production PostgreSQL therefore requires TLS (secure `sslmode`) with
certificate/hostname verification by the driver's defaults. Tests (renamed/added,
not weakened): `test_production_refuses_a_url_without_sslmode_unless_it_is_local`,
`test_the_plaintext_exception_covers_private_addresses_but_not_public_names`.
Backend suite: **1212 passed, 18 skipped**.

### 8.2 `/health/email?probe=true`

Now requires an operator token: `EMAIL_PROBE_TOKEN` must be set **and** the
request must carry the matching `email_probe_token` cookie (`secrets.compare_digest`).
Without it → **401** and, when the env is unset, the response honestly reports
`state: "probe_unavailable"` instead of probing. Probes are rate-limited
(capacity 4 / 60 s) and **cached for 60 s**, so repeated public calls can never
drive repeated outbound SMTP connections. Tests in `backend/tests/test_email_delivery.py`
(36/36 pass), including a bounded-and-honest probe test.

### 8.3 Verification-token expiry/cleanup

Expiry and cleanup of inert pending tokens remain as verified in M8.C8 §9
(failed resend preserves the delivered link; one live link per account by unique
index; expiry enforced). Re-confirmed by the passing `test_email_verification`
suite in this batch's backend run. Room-domain policy and working unrestricted
accounts untouched.

---

## 9. Test quality, documentation and repeat runs

- **Tangent diagnostic:** expected run count for `tan(x)` over `[-30,30]` is now
  **21, derived analytically** (20 poles → 21 runs) in
  `docs/audits/diagnostics/sampler.diag.ts:120-141`; the suite reports 55/55.
- **Diagnostics and numerical regressions are mandatory CI** (`.github/workflows/ci.yml`):
  the diagnostics suite, `m8-math-regressions.mjs` and `m8-backend-regressions.py`
  now gate like any other job. Historical audit records were preserved unmodified.
- **Docs corrected:** README 3D-annotation/PDF claim (F1); `graph3d-views.md`
  pen-tool status (F2); diagnostics README stale counts (F3); stale milestone
  numbering in the diagnostics README. Remaining outdated graph/editor
  instructions were swept as part of the F1/F2 edits.
- **3D attachment synchronization flake (investigated):** the previously reported
  instability ("0 frames for four preset changes", "0 surface pixels" in
  `graph3d.spec.mjs`) is load sensitivity of a shared browser harness, not a
  product defect. Repeat runs and their real outcomes are recorded in §9.1.
- **Browser harness timing, measured not guessed:** two back-to-back suites on
  the final tree both aborted at the same check, "the second tab to load the
  graph" in `produceStaleConflict()`. It is not a sync defect: an isolated probe
  (`/tmp`, deleted after use) with the same stack rendered the graph in the
  second tab in **11.7 s** and **16.2 s** on two runs — classroom navigation
  alone 5.7 s, each CDP evaluate ~1.3 s, both dev-server compile cost on this
  external-disk checkout. The production bundle loads the same page in ~0.3 s
  (§4). That wait now allows 60 s (`e2e/graph.spec.mjs`), with the measured
  numbers in the comment; the assertion is unchanged and the conflict strip is
  still required to appear.
- **`frontend/src/graph3d/performance.test.ts` measurement fixed:** the budgets
  were read from single `performance.now()`/`process.cpuUsage()` samples and
  failed with wall-machine noise ("expected 93.416 to be less than 85.582" on a
  build that costs ~8 ms, because a GC pause inside the same process counted).
  Each measurement is now the fastest of nine runs — interruptions only add
  time, so the minimum tracks the work. Thresholds and every assertion are
  unchanged; the tests still fail if the builds get slower.
- **One test updated, assertion intact** (`e2e/graph3d.spec.mjs`, "clicking empty
  space does not invent a point"): the test clicked a hard-coded top-left canvas
  corner as "empty background", but the 3D annotation toolstrip — a real,
  always-open control pinned across the top of the viewport (`App.css`
  `.scene-annotation-tools`, open by default under the unified tool model,
  `Graph3DAnnotationLayer.tsx:317`) — covers that corner, so the click hit UI and
  the readout was never cleared. The test now picks a point the browser confirms
  is the canvas (`document.elementFromPoint(...) === canvas`), with a loud
  pre-check if no empty canvas point exists. The assertion under test
  (`readout === null` after an empty click) is unchanged; reproduced by running
  the probe against the live app, which showed `DIV.scene-annotation-tools` at
  the old click point.
- **Harness contention (P3-09 class):** Vite 8's cross-project command lock was
  the cause of "another Vite dev process is running" failures when a developer
  server was already up. The e2e stack now starts its Vite processes directly
  with `--bypass-lock` (`e2e/lib/stack.mjs`) — isolated by its own port, backend
  and database — replacing the earlier temporary source modifications.
- **Repeat clean browser suites:** `node e2e/run.mjs` run twice back-to-back on
  the final tree; results recorded in §9.1.

### Verification log (this batch, final code)

| Check | Result |
| --- | --- |
| `npx vitest run` (frontend) | 66 files, **1570/1570 passed** (2.0 s) |
| `npx tsc -b` | exit 0 |
| `npm run build` | ✓ built (2.3 s); long-standing chunk-size warning only |
| `npx oxlint` | 0 errors |
| `pytest -q` (backend) | **1212 passed, 18 skipped** (47 s) |
| `node scripts/m8u6-a11y.mjs` | all PASS (§3) — `docs/evidence/m8-u6/a11y.txt` |
| `node scripts/m8u6-perf.mjs` | all budgets met (§4) — `docs/evidence/m8-u6/perf.txt` |
| `loadtest.collaboration --participants 16 --rooms 2 --reconnects 2 --duration 15 --rate 2 --allow` | §6 — `docs/evidence/m8-u6/load.json` |
| `node e2e/run.mjs` ×2 | recorded in §9.1 |
| Browser passes (preview, final code) | 390×844 and 1280×900 over `/`, `/login`, `/dashboard`, `/classroom/MATH-6493`: 0 overlaps, 0 clipped text, 0 low-contrast, no horizontal overflow, 0 page/console errors, 0 failed requests |

### 9.1 Repeat browser-suite runs

The placeholder is replaced with the measured runs of the M8.R4 batch
(2026-12-12), each from a clean state with its own throwaway stack:

| Run | Log | Finished | Result |
| --- | --- | --- | --- |
| 1 | `/tmp/r4-fullF.log` | 03:28 | **238/238 checks passed**, exit 0 |
| 2 | `/tmp/r4-fullH.log` | 13:15 | **238/238 checks passed**, exit 0 |

Both runs covered the same 12 suites (annotations, contrast, scene
annotations, 3D graph, 2D graph, hosting, PDF fidelity, policy, responsive,
sync recovery, navigation, graph editor) with no failing check and no abort.
Full details, including the one memory-pressure abort investigated in this
batch, are in `docs/audits/closure/m8-r4-functional-acceptance.md` §8.

---

## 10. Not verified / gaps (explicit)

1. **Live email relay (Brevo) delivery** and **managed (Neon) staging** remain
   BLOCKED exactly as M8.C8 recorded — no credentials exist in the environment.
   These are the two remaining NO-GO blockers from that audit; only the owner
   can supply credentials or accept the limitation in writing.
2. **Physical touch hardware:** all touch/gesture evidence is synthesized
   (CDP pointer/wheel events in the browser suites and the perf script).
   Real trackpad/touch testing on physical devices did not happen — no such
   hardware is attached. Simulated ≠ physical, per the brief's own distinction.
3. **Cross-browser (Firefox/WebKit):** not run — Playwright is not installed in
   this environment (the harness uses raw-CDP Chrome). To add the matrix:
   `npx playwright install firefox webkit` plus a Playwright-based port of the
   suites; ask before installing.
4. **Interactive screen readers (VoiceOver/NVDA):** not exercised (§3.3).
5. **Real-hardware frame times:** SwiftShader-only in this environment (§4).
6. **Server CPU/memory under load:** process RSS not readable from the load
   client in this environment (reported as `null` in the evidence JSON);
   pool utilization is not exported by the app.

---

*Batch complete: M8.U6. Stopping here per the brief — M9 not started.*
