# Complete lesson change detection and autosave Undo (M8 R1)

**Scope:** A1 and A2 only, on the isolated repair branch from `9d928a1ff131184db4d90390950d403b66ffb09c`. No change to wire or database schemas, approved identity/UI, branch history, or live preview.

| Requested check | Result |
| --- | --- |
| Persisted projection | Table-driven valid-spec comparisons cover individual curve labels, lower/upper/removed restrictions, width, constant-curve orientation, range mode, axis labels/legend/aspect, parameter min/max/step, y-range, layer order, construction colour/visibility/order, curve order, and deleting the final object. Also tests real 3D, durable stroke interiors, same-length native text, native order, multiple simultaneous layers and opaque payloads including future metadata. Receipt-only and key-order controls stay equal. The auditor’s original nine graph comparisons now all read `different`; baseline missed eight of the nine. |
| Complete but inexpensive equality | Known graph receipt metadata, mark author/timestamp/revision, and native version/nonce/update timestamps aren't editable content. Native version/nonce invalidates caches on mutation. Unknown graph schemas remain entirely opaque. Shared 3D camera/view and sliders are included; personal previews, pointers and highlight feeds are not inputs. Graph history and save detection now agree. No digest collisions or delimiter-based content concatenation. |
| Serial persistence | The latest confirmed receipt, active request, queued intent/force and failed signature have separate lifetimes. Cancel before debounce; re-save reverted content if B landed; acknowledge only the current epoch and exact contents. A failed PUT gets one read-back. A third-party state never becomes permission to overwrite it. An unreadable result remains failed; retries are intentional. Missing-image resave is bounded. During unload a versioned write in flight preserves the latest draft rather than racing a keepalive. |
| Mounted React and actual exit controls | Real React 19 root in Chromium, fake clock and controlled HTTP: all 17 scenarios pass, including B queued/not yet sent, B in flight, A→B→C→B, multiple force callers, latest revision, response lost after commit, external competing write, unreadable response, preserved newer draft, new live board, conflict, missing file once/repeated, clear and room switch. The built app separately exercised actual Save now, Save and leave, retry and End session buttons. A failing PUT did not navigate/close. Retry saved before leaving; Retry save and end used base revision 4 and stored revision 5. |
| Production autosave | Two independent authenticated clients, a real compiled FastAPI-served frontend, disposable room/database, live WebSocket and three backend restarts. No manual save/extra edit for the primary cases. Restriction-only `[-2,3]` revision 2; label-only `R1 teacher curve` revision 3; both confirmed on both screens after restart and by independent lesson GET/SQLite reads. Actual graph Undo restored the previous label at revision 3. In a separate room the built equation card’s enlarge→reduce returned `x+1` to scale 1.1 on both clients and in durable storage after restart. This is an equation edit/reversal; the product has no dedicated equation Undo. |

### Reproduction and controls

* Before implementation: 18/22 initial projection cases failed. Before the hook repair: five of the first 11 mounted cases failed, including queuing stale B after Undo, stalled in-flight/room-switch saves and repeated missing-image writes. Existing coalescing, force-edit, 409, image-retry and clear control cases were retained.
* In follow-up verification, lost-but-committed response wasn't recognized; a distinct concurrent server edit could be automatically overwritten (two additional failing regressions). Both now pass without a blind PUT.
* Actual End-session retry did not send another write when the server recovered. The red product check timed out waiting to leave the room. The repaired path withholds end confirmation until durable recovery.
* First drafts of the browser fixture exposed an ambiguous details selector and overlapping deliberately co-located graph/equation cards. The final checks use a scoped editor selector and independent disposable rooms; no forced clicks, fixed delays substituting for persistence, or relaxed assertions.
* An old unit gate checked whether a no-lesson branch contained the literal callee `autosave.schedule`. After centralizing the room/epoch-aware queue it was the sole suite failure (1,922 passed). Updated that source assertion to follow the actual enqueue helper and strengthened the behavior check with a mounted unsaved live board issuing initial PUT at revision 0. No skips or weakened persistence checks.

### Reproduce locally

Use locked frontend dependencies with Node 22.23.1 and the backend test environment. Browser tests launch only disposable loopback services. The full reference runs used Chrome 159.0.8154.108, macOS 27.2.1 arm64, Python 3.13.12, Vite 8.4.0, Vitest 5.1.2, Playwright 1.66.0 and Excalidraw 0.18.1. All heavy lanes ran serially; temporary data and Chrome profiles were on the T7.

```sh
node e2e/r1-mounted-save.mjs
node e2e/r1-production-autosave.mjs
node e2e/s8-profile.mjs
node docs/audits/m8-math-regressions.mjs
(cd frontend && node node_modules/vitest/vitest.mjs run --maxWorkers=1)
(cd frontend && node node_modules/vitest/vitest.mjs run --maxWorkers=1 --config ../docs/audits/diagnostics/vitest.audit.config.ts)
(cd frontend && node node_modules/oxlint/bin/oxlint && node node_modules/typescript/bin/tsc -b && node node_modules/vite/bin/vite.js build)
(cd backend && .venv/bin/python -m pytest -q -p no:cacheprovider --db-engine=sqlite)
# Use a fresh, owned loopback PostgreSQL 16 mathclass_test database with the guarded test URL.
(cd backend && .venv/bin/python -m pytest -q -p no:cacheprovider --db-engine=postgresql)
```

Frontend: **1,923/1,923** across 79 files, 55/55 separate diagnostic cases, 23/23 established math controls. Type check and Vite production build passed. Lint: **zero errors**, 86 warnings; identical warning multiset to audited main, disregarding source line numbers. The production build still warns about existing chunks over 500 kB. No real student data, actual Safari gesture sign-off, hosted GitHub Actions or M9/provider calls were used; this is R1 evidence, not final milestone acceptance.

**Busy-board result (milliseconds):** Existing 2,400-element fixture, including 600 long native strokes × 150 points, six curves and a 3D scene. Cold complete identity 18.6 ms. Over 100 callbacks old native-only fingerprint (a lower bound on the old complete path) p50/p95 **1.7/1.9 ms** versus new complete unchanged identity **0.0/0.1 ms** at the browser clock’s resolution. One changed native element, 25 measurements, **1.1/3.9 ms** p50/p95. These are local synthetic timings, not whole-application latency guarantees.

**Diagnostic boundary:** The old archive's small control simulation still schedules using the historic `shouldQueueSave` Boolean and cannot model cancelling or reconciling a queued save. It intentionally remains unedited for historical reproducibility. The mounted hook and production-path tests above run the actual implementation. Remaining R2–R8 findings are neither fixed nor claimed by this report.

**Backend control runs:** SQLite: 1,311 passed, 18 dialect-specific skips, 12 warnings (66.68 s). Fresh loopback PostgreSQL 16.15: 1,329 passed, no skips, 12 warnings (77.21 s). Each used disposable schemas/files; its owned PostgreSQL server was stopped after verification. Nothing was run against the live installation.
