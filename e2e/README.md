# Browser verification

The critical M7 graph scenarios, run against a real stack in a real browser.

```bash
node e2e/run.mjs
```

That is the whole interface. The suite starts everything it needs, runs fourteen
checks, prints a PASS/FAIL line per check, and exits non-zero if any check fails.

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
| Teacher | `python -m app.cli provision-teacher` (public signup only makes students) |
| Student | `POST /auth/register`, then invitation + admission |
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

## Why not Playwright

Playwright was the first candidate and it was evaluated, not dismissed. It could
not be installed in the environment this work was done in: `npm install
--save-dev @playwright/test` failed (first with a sandbox denial on a brokered
path rename, then with `EIO` on a `node_modules/.bin` rename) and left
`node_modules` incomplete, which broke the production build until `npm ci`
restored it. Adding a 300 MB browser download on top of a dependency that cannot
be installed reliably is not a trade worth making for fourteen checks.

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

### How the conflict check works

Two tabs hold the same graph revision. The second tab's socket is instrumented to
drop only `GRAPH_UPDATED`/`GRAPH_CREATED`/`GRAPH_VIEW_CHANGED` frames — the
server's own `ERROR` frames still arrive — so the tab genuinely misses that the
first tab moved the graph on. When it then saves, it sends a base revision the
server has passed, the server answers `STALE_GRAPH`, and the card must show the
conflict strip. That is the simultaneous-editing case, made deterministic instead
of raced.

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
