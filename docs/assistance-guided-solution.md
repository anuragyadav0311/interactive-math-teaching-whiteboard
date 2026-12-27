# Guided checked solution placement

Typed math or a manually reviewed image transcription can produce a private
independently checked answer and validated native graph. After an exact
solve-and-graph reading has both results, the existing private workspace
offers **Review graph + checked answer**.

- It first prepares the existing exact ordinary graph ticket. The teacher
  sees all public graph geometry; nothing is shared until the explicit
  graph confirmation.
- Only an **acknowledged-live** graph receipt advances to the answer. The
  new answer ticket is prepared from the graph's exact reviewed board-space
  placement, at the same x and 32 units below its lower boundary, using the
  existing current ordinary board base and collision planner. If intervening
  content obstructs it, the fresh preview may move down.
- The teacher sees the exact editable equation or native text, then confirms
  it separately. The private answer is never sent merely by confirming the
  graph. No numerical/unverified answer, private markers, hidden proof,
  teacher comment, source image, or provider output is transferred.
- A lost graph receipt must be retried with the same ticket before the guide
  advances. A changed/removed graph receipt does not advance. An answer
  preview can be discarded, leaving the accepted graph, then freshly
  reviewed at the retained anchor. Ordinary layer limits, source versions,
  stale-board rejection, duplicate detection, Undo/Redo and autosave remain
  the existing S8 authority paths.
- This is deliberately **two independent ordinary insertions**, not a mixed
  graph/equation/text atomic transaction. A future single-confirm atomic
  operation would need a separately designed multi-layer preflight,
  all-or-none state commit, independent operation IDs, replay/partial effect,
  history and reconnect contract. The existing homogeneous placement ticket
  and its authority are not weakened here.

Automatic image/handwriting recognition remains unavailable without an
approved real provider. The manual source workflow is supported and tested;
the original crop is released before only explicitly reviewed notation goes
to the existing private exact checker.

Verification: `node e2e/r9-s8-guided-solution.mjs` (16/16 actual local
compiled Chrome checks with synthetic teacher/participant, exact quadratic
roots, live native graph and answer, lost receipt, discard/review, ordinary
autosave); `INKPLOT_S8_FRONTEND=fastapi node e2e/r9-s8-confirmed-placement.mjs`
(21/21 existing independent placement, permission, replay, history, recovery
and privacy checks). No real classroom, provider, credentials or deployment.
