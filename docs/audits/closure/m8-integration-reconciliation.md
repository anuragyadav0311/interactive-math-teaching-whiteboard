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

- Frontend unit tests (`npx vitest run`): 69 files, 1635 passed.
- `npx tsc -b`: exit 0. `npx oxlint`: 0 errors. `npm run build`: succeeded.
- Backend (`.venv/bin/python -m pytest -q`): 1212 passed, 18 skipped.
- Browser suite `node e2e/run.mjs` on the merged tree: 108 PASS, 0 FAIL, then the annotations suite aborted at its stale-edit step. The same suite aborts earlier (92 PASS, at the pen-tool step) on the untouched local `experimental` checkout, so this is a pre-existing environment-level limitation of the annotations suite on this machine, not introduced by the merge.
- The suites behind that abort point were therefore run separately (same stack, throwaway runner): hosting, policy, PDF fidelity, sync/recovery, 2D-3D navigation, graph editor, responsive — 76 PASS, 3 FAIL, later fixed and rerun (see below).

## Spec drift fixed in the merged suites (tests, not app code)

The three graph-editor failures were stale expectations from the two divergent versions, not product bugs; the rebase-move failure was a selector landing on header chrome (drag-to-move passes in `graph.spec`):

1. `e2e/graph-editor.spec.mjs` "one graph entry": the merged toolbar labels the entry "Add graph" (lowercase); the check's case-sensitive `/Graph|3D/` filter matched nothing. Filter is now case-insensitive.
2. `e2e/sync-recovery.spec.mjs` rebase-move: the drag used fixed offsets onto `.graph-card-header`; the merged card's drag affordance is `button.graph-drag-handle` (as used by `e2e/graph.spec.mjs`). The check now drags the handle itself.
3. `e2e/graph-editor.spec.mjs` "second curve in preview": the merged preview is debounced, so the check now waits for `aria-busy="false"` and both stroked paths instead of racing the debounce. Verified: 2 curve paths in one preview.
4. `e2e/graph-editor.spec.mjs` 3D first object: the merged editor opens on a kind chooser; the spec now clicks "Surface" before waiting for the object card.
5. `e2e/graph-editor.spec.mjs` 3D expression read: `.graph-text-input-mono` no longer exists; the merged `ExpressionField` renders `input.graph-text-input` (the label field carries `graph-label-input`). Verified: expression "x^2 + y^2", 0 errors.
6. `e2e/graph-editor.spec.mjs` second and third 3D objects: the "Wave surface" template button is gone; objects are added through "+ Add another object" → `.editor-subpicker button.editor-choice`.
7. `e2e/graph-editor.spec.mjs` "every advanced group is named by its summary": the merged 2D dialog legitimately holds four advanced sections, not three — the local per-curve "Domain" restriction plus remote's "Domain and range", "Axes, grid and legend" and "Parameters and sliders". The assertion now expects all four by name. This is not duplication: the local section restricts one curve's x interval, the remote section sets the graph-level domain, range and opening view.

## Final results on the combined tree

- `npx vitest run`: 69 files, **1635 passed**.
- `npx tsc -b`: exit **0**; `npx oxlint`: **0 errors**, 21 warnings (pre-existing React Compiler notes).
- Backend `.venv/bin/python -m pytest -q`: **1212 passed, 18 skipped**.
- `node e2e/run.mjs` (merged tree): **108 PASS, 0 FAIL** up to the annotations-suite abort described below.
- Sync/recovery + graph-editor suites run on their own: **37/37 checks passed**.

## Outstanding

- The annotations suite (`run.mjs` order: graph, scene-annotations, annotations) still aborts on this machine at its stale-edit / pen-exposure steps, both before and after the merge — the untouched local `experimental` checkout aborts earlier (92 PASS) than the merged tree (108 PASS). The backend conflict path it exercises is covered by unit tests (`annotationHistory`, backend annotation commands).
- Not pushed anywhere; `origin` untouched, per the task.

