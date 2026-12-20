# Recover a confirmed 3D scene edit after a stale reply

Baseline: clean `7935c8b`. This follows the rapid-edit observation in
[the graph chrome report](inkplot-graph-card-chrome.md). No server admission,
permission, retry or rate limits were changed.

## Red before

A disposable host and an admitted reader opened the same 3D scene.
The first ordinary resize frame was delayed; the app's next valid volume
construction reached FastAPI and received a genuine stale reply. Releasing the
first frame and allowing the existing retry delivered applied receipts for
revisions 3 and 4. No request or reply was fabricated.

| Read point | Exact baseline result |
| --- | --- |
| Before the edits | Revision 2, 420 height, tangent only |
| Reader after both receipts | 444 height, tangent and volume |
| Initiator after both receipts | 420 height, tangent only, “Saved” |
| Authenticated lesson readback | Revision 2, 420 height, tangent only |
| Initiator reload | The second result did not appear within the browser check |

This reproduced the same divergence without stressing the server's rate
limit. A successful 3D update previously had no application branch in its
originating client if a stale reply had already restored the older scene.

## Green after

A positive receipt can now restore its exact submitted scene over the
unchanged rollback copy. It does not replace a subsequent committed edit,
unsent preview, or a newer authoritative revision. An unapplied duplicate or
no-op cannot reapply scene content, and the existing no-op revision correction
is retained. Adjacent accepted edits can re-enter the author's Undo history
without inventing a different predecessor. An unresolved stale edit shows an
explicit warning until the confirmed scene is available; it does not rely on
the lesson-save pill alone.

In the repaired browser fixture both clients reached 444 height and both
results without the initiator reloading. The authenticated lesson returned
revision 4 with both constructions before reload. The browser reopened the
same result. The regression also uses normal Undo and Redo and holds one
positive resize receipt across real deletion and Clear to check that it
cannot resurrect a graph.

Tests: `e2e/s9-scene-commit-convergence.mjs` (Chromium and managed WebKit),
`e2e/s9-revolution.mjs` (including the normal no-op edit and later real
updates), all 1,899 frontend tests, typed production build, lint (unchanged
86 warnings), and 10 focused backend update, reconnect and persistence
checks. The managed WebKit browser is not physical Safari or trackpad
acceptance. Hosted CI and a broad deployment signoff are not claimed.
