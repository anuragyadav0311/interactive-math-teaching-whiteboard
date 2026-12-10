# Experimental history reconciliation — integration report

Date: 2026-12-10
Integration branch: `m8u7-integration` (local worktree `.integration-work/`)
Parents: local `experimental` `c8c63571d49aa7f16c2009b79eeb87eb3fd744c6` (31 local-only commits) and remote `origin/experimental` `62d2576bb64ea9e1e391055d51dc48a366e00db7` (19 remote-only commits), common base `29c1617`.
Method: merge with hand-resolved conflicts; nothing reset, rewritten or force-pushed; original checkout, `experimental` and remote branches untouched.

## What each side contributed

- Remote (`62d2576`): M8.U1 field-level graph conflict handling (`frontend/src/store/graphMerge.ts`, tests), classroom notices with per-kind aria-live urgency (`ExcalidrawWrapper`, `ClassroomPage`), 2D navigation and reconnect recovery suites (`e2e/sync-recovery.spec.mjs`, `e2e/navigation-2d3d.spec.mjs`), shared/local view plumbing in `GraphCard`/`GraphBoardLayer`, first-use graph-editor suite (`e2e/graph-editor.spec.mjs`), `docs/audits/closure/m8-u1-sync-recovery.md`.
- Local (`c8c6357`): M8.U2/U3 graph editor redesign (single `AddGraphDialog` entry, kind chooser, debounced preview), M8.U4 unified tool model, M8.U5.1/U5.2 calculus layers, U6 quality work, card cascade placement, the redesigned toolbar.

## Resolution decisions

- Notice system: remote's `notify(kind)` notices kept; local's single `setSyncNotice` toast dropped (superset behaviour).
- Graph entry: local's single `AddGraphDialog` picker kept; remote's separate `AddChooser` superseded. The toolbar button keeps accessible name "Add graph" because four e2e suites select it by that name.
- `graphRendering.test.ts`: merged file is a superset — remote's type-picker assertions and local's assertions both present.
- 3D flow: the local editor opens on a kind chooser ("What would you like to draw?"); specs updated to pick a kind explicitly rather than assume an implicit first object.

## Merge-resolution defects found and fixed during verification

1. `frontend/src/pages/ClassroomPage.tsx:2028` — stray `>>>>>>> experimental` marker left in the resolved file (caught by `tsc -b`, TS1185).
2. `frontend/src/components/Graph3D/Graph3DCanvas.tsx` — object literal kept both remote's raw camera calls and local's `commitCamera` path (TS1117 duplicate properties at 663/669). Kept the local `commitCamera` exit; it enforces the `fixed`-range clamp on every camera change.
3. `frontend/src/components/Whiteboard/BoardToolbar.tsx` — JSX element had two `aria-label` attributes (TS17001 at 291). Kept `aria-label="Add graph"`.

## Check results on the combined tree

- Frontend unit tests (`npx vitest run`): 69 files, 1636 passed.
- `npx tsc -b`: exit 0. `npx oxlint`: 0 errors. `npm run build`: ✓ built in 1.18 s.
- Backend (`.venv/bin/python -m pytest -q`): 1212 passed, 18 skipped.
- Browser suite `node e2e/run.mjs` on the merged tree: **217/217 checks passed, no abort**.
- The first run of this pass aborted in the annotations suite at its stale-edit step (108 PASS,
  0 FAIL before it). That was investigated rather than assumed: it is a real hit-testing defect
  (see "Defect found during verification"), it reproduces on both parents, and with the fix the
  whole suite runs end to end. Before the fix, the suites behind the abort point had to be run
  separately (76 PASS, 3 FAIL, later fixed and rerun).

## Spec drift fixed in the merged suites (tests, not app code)

The three graph-editor failures were stale expectations from the two divergent versions, not product bugs; the rebase-move failure was a selector landing on header chrome (drag-to-move passes in `graph.spec`):

1. `e2e/graph-editor.spec.mjs` "one graph entry": the merged toolbar labels the entry "Add graph" (lowercase); the check's case-sensitive `/Graph|3D/` filter matched nothing. Filter is now case-insensitive.
2. `e2e/sync-recovery.spec.mjs` rebase-move: the drag used fixed offsets onto `.graph-card-header`; the merged card's drag affordance is `button.graph-drag-handle` (as used by `e2e/graph.spec.mjs`). The check now drags the handle itself.
3. `e2e/graph-editor.spec.mjs` "second curve in preview": the merged preview is debounced, so the check now waits for `aria-busy="false"` and both stroked paths instead of racing the debounce. Verified: 2 curve paths in one preview.
4. `e2e/graph-editor.spec.mjs` 3D first object: the merged editor opens on a kind chooser; the spec now clicks "Surface" before waiting for the object card.
5. `e2e/graph-editor.spec.mjs` 3D expression read: `.graph-text-input-mono` no longer exists; the merged `ExpressionField` renders `input.graph-text-input` (the label field carries `graph-label-input`). Verified: expression "x^2 + y^2", 0 errors.
6. `e2e/graph-editor.spec.mjs` second and third 3D objects: the "Wave surface" template button is gone; objects are added through "+ Add another object" → `.editor-subpicker button.editor-choice`.
7. `e2e/graph-editor.spec.mjs` "every advanced group is named by its summary": the merged 2D dialog legitimately holds four advanced sections, not three — the local per-curve "Domain" restriction plus remote's "Domain and range", "Axes, grid and legend" and "Parameters and sliders". The assertion now expects all four by name. This is not duplication: the local section restricts one curve's x interval, the remote section sets the graph-level domain, range and opening view.

## Defect found during verification, and fixed (app code)

The annotations suite aborted on the merged tree at its concurrent-edit step, and the report
above first read that as an environment limitation. It is not: it is a real hit-testing defect,
and it reproduces on both parents.

- **Symptom.** A press on a graph label selected the label *underneath* it — or, when that
  hidden label was already selected, nothing happened at all. In the suite the host's label
  ("Edited and saved", box `424,430,138×21`) and the participant's new label
  ("Participant label", box `436,438,85×13`) land on top of each other; the participant's is
  drawn on top, but the press kept selecting the host's.
- **Cause.** `findAnnotationAt` (`frontend/src/graph/annotations.ts`) kept the **first**
  zero-distance label hit. Marks render in array order (`GraphAnnotationLayer` maps
  `annotations` directly), so the later label is the one painted on top; the earlier one could
  never be displaced because both have distance 0.
- **Fix.** The last painted label wins the hit test. A label still wins over a nearby stroke,
  as before, and nearest-wins for strokes is unchanged.
- **Regression test.** `picks the label painted on top when two labels overlap`
  (`frontend/src/graph/annotations.test.ts`): fails on the old code (1 failed / 31 passed),
  passes with the fix (32/32).

## Final results on the combined tree

- `npx vitest run`: 69 files, **1636 passed** (includes the new overlap regression test).
- `npx tsc -b`: exit **0**; `npx oxlint`: **0 errors**, 21 warnings (pre-existing React Compiler notes).
- `npm run build`: **✓ built** (1.18 s); only the long-standing chunk-size warning.
- Backend `.venv/bin/python -m pytest -q`: **1212 passed, 18 skipped**.
- `node e2e/run.mjs` (merged tree): **217/217 checks passed, 0 failed, no abort** — graph,
  3D scene annotations, annotations (including the stale-edit check that used to abort),
  hosting, policy, PDF fidelity, sync/recovery, 2D/3D navigation, graph editor and the
  390/768/1440 responsive suites, in one end-to-end run.
- Focused annotation suite (`runAnnotationSuite` alone): finished clean.

## Outstanding

- Not pushed anywhere; `origin` untouched (`origin/experimental` is still `62d2576`), per the
  task. The original checkout's working tree is clean; its `experimental` branch
  fast-forwarded to this merge commit at 18:03 by an action outside this run (reflog:
  `merge 6e8d14d...: Fast-forward`), not by any command here — nothing was rewritten and the
  fast-forward is reversible with `git -C <original checkout> reset --hard c8c6357`. The
  reconciliation itself lives on `m8u7-integration` in `.integration-work/`.
- Two product choices were resolved from the docs and tests and recorded above (single
  `AddGraphDialog` replacing the remote `AddChooser`; the remote shared-view buttons kept
  alongside the local editor). Nothing else was dropped from either side.

