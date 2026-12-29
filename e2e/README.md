# Browser verification

The critical graph and room-hosting scenarios, run against a real stack in a real
browser.

```bash
node e2e/run.mjs
```

That is the whole interface. The suite starts everything it needs, runs more
than 270 checks across thirteen spec files, prints a PASS/FAIL line per check,
and exits non-zero if any check fails. Set `M8_E2E_ONLY=<suite>` (for example
`M8_E2E_ONLY=q1-error-paths`) to run one spec on the same throwaway stack.

The count is measured, not remembered: `node e2e/run.mjs` prints it on the last
line. It has grown every batch since this file was written, which is why the
number here is stated with the command that produces it rather than trusted on
its own.

## Why this exists

The M7 browser harnesses were development scripts under `scripts/`, which is
gitignored — so the only evidence that graphs sync, save, survive a restart and
reach the PDF lived on one machine and could not be re-run. This directory is
committed instead, and it owns its own state so it runs from a clean checkout.

## What it does by itself

| Thing | How it is created |
| --- | --- |
| Database | a throwaway SQLite file in a fresh `mkdtemp` directory |
| Backend | `uvicorn` on an OS-assigned free port, migrated on start |
| Frontend | `vite` on an OS-assigned free port, pointed at that backend |
| Browser | headless Chrome with a fresh `--user-data-dir` and `--remote-debugging-port=0` |
| Host | `POST /auth/register` through the real form - no role, no CLI |
| Participant | a second `POST /auth/register` in its own browser context, then invitation + admission |
| Classroom | `POST /rooms`, `POST /rooms/{id}/invitations`, `POST /rooms/join`, admit |

Nothing is reused between runs: no server you already had running, no database
that already exists, no browser profile, no fixture rows. The run directory is
deleted on exit, including on failure.

## Requirements

- Node 22 or newer (the harness uses the built-in `fetch` and `WebSocket`).
- Chrome or Chromium. It is looked up in the usual macOS and Linux locations;
  set `CHROME_PATH` to override.
- The backend virtualenv at `backend/.venv`. To create it:

  ```bash
  cd backend
  python3 -m venv .venv
  .venv/bin/pip install --require-hashes -r requirements.lock
  ```

- Frontend dependencies installed: `cd frontend && npm ci`.
- Poppler (`pdfinfo`, `pdftoppm`, `pdftotext`) for the PDF fidelity checks.
  `M8_E2E_ONLY=pdf-fidelity node e2e/run.mjs` measures the rendered exports
  with the signed-in classroom's real KaTeX stylesheet and fonts. The synthetic
  Euler identity must have one visible baseline, whether or not it overlaps
  an opaque graph. `node e2e/s8-production.mjs` also checks the actual PDF
  downloaded from the FastAPI-served classroom, not just the file signature.
- `node e2e/s9-marks-math.mjs` exercises the Marks sidebar and first 3D math
  construction against an isolated FastAPI build. Set `INKPLOT_MARKS_EVIDENCE`
  to a directory outside the repository for named synthetic screenshots;
  the test never uses the owner’s room.

## Why not Playwright

Playwright was the first candidate and it was evaluated, not dismissed. It could
not be installed in the environment this work was done in: `npm install
--save-dev @playwright/test` failed (first with a sandbox denial on a brokered
path rename, then with `EIO` on a `node_modules/.bin` rename) and left
`node_modules` incomplete, which broke the production build until `npm ci`
restored it. Adding a 300 MB browser download on top of a dependency that cannot
be installed reliably is not a trade worth making for a suite this size.

What is left is ~200 lines of CDP client (`lib/cdp.mjs`) using only Node
built-ins. It is smaller than a Playwright config plus fixtures, and it needs no
browser download because it drives the Chrome already on the machine.

If the suite ever needs tracing, video, retries, component selectors or a test
runner with reporting, that is the moment to revisit Playwright — not before.

## The checks

1. create a graph
2. edit the expression
3. change the domain
4. change a parameter
5. move and resize the graph (keyboard, the accessible path)
6. synchronise the graph to another admitted participant
7. read-only participant cannot edit
8. save and reopen the lesson
9. restart the backend and restore the graph
10. export a PDF containing a graph
11. current-view export
12. page-range export
13. exporting does not mutate the lesson
14. a stale graph update shows a visible conflict

`hosting.spec.mjs` covers the room model end to end, in two isolated Chrome
browser contexts so nothing is shared through the harness:

1. a brand-new account registers with no role and no institutional email
2. the account that creates a room is its host
3. the host can issue an invitation link (from the real share dialog)
4. a second account registers independently
5. an invitation puts the participant in the waiting room, with no board
6. the host sees the access request
7. only the host can admit, and the roster reflects it
8. admission opens the board for the participant, without a reload
9. admission enables navigation only; a separate grant is required for laser or writing
10. the host can grant writing permission
11. the participant receives the grant live
12. the participant is not offered host controls

### How the conflict check works

Two tabs hold the same graph revision. The second tab's socket is instrumented to
drop only `GRAPH_UPDATED`/`GRAPH_CREATED`/`GRAPH_VIEW_CHANGED` frames — the
server's own `ERROR` frames still arrive — so the tab genuinely misses that the
first tab moved the graph on. When it then saves, it sends a base revision the
server has passed, the server answers `STALE_GRAPH`, and the card must show the
conflict strip. That is the simultaneous-editing case, made deterministic instead
of raced.

### Why the grant check is not a race

The participant's board appears as soon as the REST response says they were
admitted, which can be a moment before their new socket is registered. A grant
broadcast inside that gap is delivered to nobody. Rather than sleep, the server
sends the caller's own standing with every `BOARD_SNAPSHOT`, and sends that
snapshot *before* registering the socket - so a client that missed the frame
converges on the next snapshot, and a frame that does arrive can never be
overwritten by an older one. The check asserts the outcome, not the timing.

## Not covered here

- A page range that is a *strict subset* of a multi-page board. The board in this
  suite fits on one page, so the range control exports the whole board; the
  tiling and page-selection arithmetic is covered by
  `frontend/src/services/exportLayout.test.ts` (21 tests). Producing a real
  sub-range needs a board taller than one page, which means placing content
  thousands of units apart — a fixture, not a scenario.
- Graph undo/redo is covered by unit tests (`store/graphHistory.test.ts`, 15
  tests, and the rendered-control assertions in `graphRendering.test.ts`), not by
  this suite.
- Light and dark application themes: export is theme-independent by construction
  (`graphRaster` draws a white card and the exporter forces
  `exportWithDarkMode: false`), asserted in `services/exportGraph.test.ts`. The
  in-app contrast is covered by `components/Graph/contrast.test.ts`.

### Restart navigation and native unsaved-work warning (M8 closure)

The browser suite must not treat visible graph geometry as a durable lesson
receipt. GitHub Actions run 51441183477 on 1f5b47d passed the graph restore
check, then CDP timed out at Page.navigate immediately after backend restart.
The observed hosted trace did not contain a dialog or loader diagnostic.
On the same unchanged product, holding the restored tab's actual lesson GET,
restarting its disposable backend, and interrupting that old read reproduced
the actual beforeunload dialog and identical 30-second CDP timeout. This
establishes a real fixture race consistent with the hosted symptom, not proof
of the unrecorded hosted event.

The graph scenario now explicitly verifies that this unconfirmed restored
board keeps its native unsaved-work guard, declines the unexpected navigation,
and checks the original graph remains. It releases the read, waits for the
restored tab's loaded/saved + Live indicators, restarts the backend, proves a
new room epoch and its matching socket join receipt, waits for live durable
confirmation, and still verifies graph identity, restrictions and parameter
after the final reload. The intentional stale-tab leave-anyway test opts in
only to a real beforeunload dialog. No application guard is bypassed.
The CDP harness scopes the load to its returned loader ID, handles explicit
protocol failures and unexpected dialogs with diagnostics, and removes
listeners on completion, timeout, page close or detach. Its existing command
and load time budgets are unchanged; scenario readiness assertions remain.

Focused commands:
```sh
node --test e2e/lib/cdp-navigation.test.mjs
M8_E2E_ONLY=graph node e2e/run.mjs
```
The ordinary unsharded `node e2e/run.mjs` runs the real graph regression and
the explicit leave-anyway scenario; run it for acceptance. The focused
commands do not substitute for that gate.


### Restored image hydration and bounded production suite (M8 hosted follow-up)

Exact hosted run 51451311734 at 7f38e0b passed the earlier restart/real
beforeunload regression; the development suite instead reported zero host
magenta pixels on a restored image, while the admitted peer (90,000) and
exported PDF (230,400) proved its bytes existed. The hosted trace did not
record vendor API ordering. A separate controlled reproduction on the
unchanged product deferred the real Excalidraw callback until the image
snapshot and matching join receipt arrived, then temporarily queued the
actual follow-up image ACKs. The image element was present, but the host had
no local file, no image GET and zero pixels. A later ACK could incidentally
repair it. On the corrected source the same pending image snapshot produced
90,000 pixels and one authenticated read before the held ACK was released.

The pending-snapshot API handoff hydrates the accepted editor scene directly;
remote stored availability is only upload-idempotency evidence, not proof of
bytes in the mounted editor. Reads are deduplicated and retired on Clear,
deletion, editor/room/account transitions and access removal. The browser
regression retains the original pixel threshold and separately asserts the
actual pending snapshot, matching join receipt and local cached bytes with
ACKs still held. The standalone lifecycle fixture holds actual authenticated
responses across same-account Clear, room switch (including a reused file ID),
membership removal and session change; all four reject stale delivery and
must not re-upload already stored images. The same fixture can exercise
managed WebKit. These tests use only synthetic rooms/images and disposable
local services; managed WebKit is not physical Safari acceptance.

The **independent** production-browser failure in that same hosted run was
the stale seven-minute *whole-suite* watchdog, not a failed assertion.
Run 51441183477 had completed this full suite in 402.39 s. At its final
graph mark checkpoint it had used 378.84 s; run 51451311734 reached that
checkpoint at 416.74 s (37.90 s slower) and the watchdog stopped it at
420.32 s. The earlier remaining checks and cleanup took 23.55 s. The bounded
default is now ten minutes, within the unchanged 20-minute outer CI job;
all individual checks/timeouts, scenarios and the 30-minute override cap
remain unchanged. The deadline is cancelled on completion and termination
is idempotent. A deliberate 30-second full-run deadline exited nonzero and
cleaned up its disposable backend and browser; this is a cleanup check,
not a passing production suite.

Focused commands (use the installed managed browser, no new download):
```sh
node --test e2e/lib/cdp-navigation.test.mjs e2e/lib/production-browser-watchdog.test.mjs
M8_E2E_ONLY=q3-durability node e2e/run.mjs
node e2e/r8-image-hydration-lifecycle.mjs
INKPLOT_IMAGE_WEBKIT=1 node e2e/r8-image-hydration-lifecycle.mjs
```
The complete unsharded development and compiled gates are still required.
This follow-up does not change backend, migrations, CI definitions, release
criteria, or any hosted job setting.


### M9 F1: ordinary native image import (no private classroom data)

Run from the repository root against the disposable production bundle.
`INKPLOT_F1_IMPORT=clipboard-jpeg-concurrent node e2e/r9-f1-ordinary-image-import.mjs`
holds the **real first file read** while a second same-account editor publishes
an actual rectangle, then confirms the read resumed, the real image reaches
owner/peer/second tab, storage bytes match the upload digest, and cold reload
and Light/Dark archived PDF pixels survive. The fixture does not inject scene
data or alter the user's system clipboard. Other separately executable modes
are `picker-click`, `clipboard-jpeg`, `drop-png`, `clipboard-jpeg-revoked`,
`picker-svg` and `picker-oversize`. Prefix `F1_ENGINE=webkit` for managed WebKit.
`INKPLOT_F1_EVIDENCE` selects a local evidence folder. The negative cases
observe actual permission revocation while the read is held and explicit
unsupported/oversized rejection, with no new peer image. This is not physical
Safari acceptance.

### M9 F2: checked higher real polynomial and explicit native answer

`node e2e/r9-f2-quartic.mjs` runs actual compiled teacher-only Solve of
the reported quartic, exact isolation plus labeled approximate display,
independent calculation/graph recheck, private worksheet PDF, separately
confirmed graph and native text answer below it, cold reader/owner restore
and public board PDF. Also checks a quartic with no real roots and higher
degree refusal. Evidence is synthetic only (`INKPLOT_F2_EVIDENCE`).

### M9 F3: private AI inspector responsive layout

`node e2e/r9-f3-inspector-layout.mjs` exercises the actual compiled private
workspace across 1440×900, 1024×720, 390×844, 320×740 and effective
720×450 zoom-reflow viewport dimensions in both light and dark themes.
It checks the independently scrolling content surface, stationary header
and tabs, real hit tests and keyboard navigation, native desktop board
zoom controls, no horizontal control overflow, and wrapped teacher comments
after solving the reported quartic and building its private graph. Use
`INKPLOT_F3_ENGINE=webkit` with the pinned managed WebKit installation
(DPR2; macOS uses Option-Tab for full control traversal). Local screenshot
and geometry evidence is selected by `INKPLOT_F3_EVIDENCE`; all data is
synthetic. These are browser checks, not physical Safari certification.
