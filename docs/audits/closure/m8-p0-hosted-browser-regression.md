# M8.P0 follow-up — the hosted browser abort after the keyboard-undo check

Follow-up to `m8-p0-main-integration.md`. Fixes the failure in GitHub Actions run
`49026605286` (`head_sha` `fbd8e8e763a95ce9c69e6164dd55a0304c`), where five jobs passed and the
browser job aborted mid-suite.

## 1. No later hosted run exists

`api.github.com/.../actions/runs` lists run `49026605286` first (85 runs in total, conclusion
`failure`, `head_sha` `fbd8e8e763a95ce9c69e6164dd55a0304c`) — it is the newest run in the
repository, so no later SHA has been hosted. `origin/main` is still `fbd8e8e`, the SHA that
failed. The regression was therefore open when this batch started, and the fix belongs here
rather than in a duplicate re-run. The job log itself is not readable from this machine (no
`GITHUB_TOKEN`: the logs endpoint needs auth, and the unauthenticated API rate-limits this
address); the abort signature below comes from the owner's report and was then reproduced
locally.

## 2. Failure, and why it happened

The suite aborted immediately after `keyboard drawing creates and undoes a real 3D view shape`
with `TypeError: Cannot read properties of null (reading 'getBoundingClientRect')`.

`paintEvidence` (`e2e/scene-annotations.spec.mjs`, `fbd8e8e`) read the writer's own mark straight
off the writer's DOM:

```js
const node = document.querySelector(screen)
const { left, top, width, height } = node.getBoundingClientRect()   // node === null on the runner
```

The writer's node is absent in three legitimate situations, all of which line up at that point:

- A writer never renders its own mark optimistically. `handleAddGraphAnnotation`
  (`frontend/src/pages/ClassroomPage.tsx:1824`) sends a socket operation; the node exists only
  after the server echoes it back through `frontend/src/services/websocket.ts:707`.
- `Graph3DAnnotationLayer` (`frontend/src/components/Graph3D/Graph3DAnnotationLayer.tsx:288`)
  puts `data-scene-annotation` on a mark only once it is committed, never on the live draft.
- `Graph3DCanvas` (`frontend/src/components/Graph3D/Graph3DCanvas.tsx:733`) unmounts the whole
  annotation layer — every `[data-scene-annotation]` with it — while the scene is not `ready`.

The participant and the writer each receive the mark on their own socket, so the participant's page
can render it first; the suite waited for the participant (`viewer.waitFor(path(screen))`) and then
read the writer's DOM with no wait at all. Locally that gap is a few milliseconds and the read wins;
on a loaded runner it does not. The earlier `layerBox` guard covered the gesture, not this read.

## 3. Reproduction, with the writer's echo held back

A scratch probe (`e2e/.tmp-m8p0-repro.mjs`, deleted after use — not committed) started the normal
stack and held the first page's inbound socket frames back with
`Page.addScriptToEvaluateOnNewDocument` wrapping `WebSocket.prototype.onmessage`. The writer is
page one, so only the writer lags the participant: exactly the hosted ordering.

- Spec as published (`fbd8e8e`), frames held 700 ms:
  `ABORTED: TypeError: Cannot read properties of null (reading 'getBoundingClientRect')`, thrown by
  `paintEvidence` and called from the suite right after `keyboard drawing creates and undoes a real
  3D view shape` — the hosted signature, and only one check recorded.
- Spec in this batch, same 700 ms hold: that check passes with `139 ink pixels at #1e1e1e` and the
  three following checks pass too.
- Spec in this batch, frames held 300 ms: `17/17 checks passed`.

The same induction exposed three more reads/clicks of the same class, all of which abort or fail
only when the writer trails its own echo: the writer's `dataset.sceneAnnotation` (3 sites), the
writer's `Undo mark` / `Redo mark` clicks (`frontend/src/components/Whiteboard/BoardMathToolbar.tsx:322`
is `disabled={!canUndo}`, so a click issued in that window silently does nothing), and the restored
attachment's `d`, measured one line after the Undo click.

## 4. The fix

`e2e/scene-annotations.spec.mjs` only — no product code, no assertion changed or weakened:

- `markBox(page, selector)`: bounded (15 s) wait for the mark's box, then the existing ink-pixel
  read. Times out with a message naming mark, box, layer, mark count, card and scene status instead
  of throwing a bare `TypeError`.
- `markAttribute(page, selector, attribute)`: the mark's `data-scene-annotation` once that page has
  the node, used for the three id reads.
- Writer-side waits before the three history clicks and before the restored-`d` comparison, each
  mirroring the participant-side wait that was already there.

Every assertion still runs on both browsers: the ink-pixel count, the id and coordinate space of the
restored mark, the geometry equality, the write-revocation counts and the storage restore.

## 5. Checks run for this batch

- Focused scenario, no induction, final code: `17/17 checks passed` (exit 0).
- Same scenario with the writer's inbound frames held 300 ms: `17/17 checks passed`.
- Spec as published (`fbd8e8e`) with the frames held 700 ms: aborts with the hosted `TypeError`;
  this batch's spec under the same hold passes that check (`139 ink pixels at #1e1e1e`) and the
  three that follow it.
- Full browser suite, repository root, every call `e2e/run.mjs` makes (11 suites), on a clean
  machine: `282/282 checks passed`, exit 0. That run used a scratch copy of the runner with only
  the 20-minute watchdog raised to 45 minutes (deleted after use); nothing else about the suite
  changed.
- The unmodified `node e2e/run.mjs` on the same clean machine was stopped by its own 20-minute
  ceiling at `260/260` passed — 22 checks short of the end, with no failure. The ceiling, not a
  check, is what stops it on this machine (external disk; ~17.5–20 min per run).
- Two attempts in between are worth recording because they looked like a second regression and
  were not one. The first full attempt was stopped by that 20-minute ceiling, and the killed
  process left its stack behind (19 Chrome processes, two `uvicorn`, one `vite` on ephemeral
  ports). Under that load the next two attempts aborted at check 92 on `the laser trail over the
  3D viewport` — a transient trail sampled too late — while this spec alone stayed green
  (`17/17`, three times, including under the induced 300 ms hold). Clearing only those leftovers
  is what made the suite green end to end.

## 6. Still pending

- A hosted run for the fixed SHA. `main` was not pushed for this batch (not authorized for the
  resulting SHA), so the only outstanding hosted check is the CI run for that commit.
- WebKit is still not covered by the browser suite.
