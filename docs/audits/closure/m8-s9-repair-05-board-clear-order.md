# M8.S9 repair 05 — graph revision fence for Clear board

Parent `e7958504815b7da75b68375120722f1ed770ff38`. This follow-up fixes the full-frontend failure noted in [repair 04](m8-s9-repair-04-double-integrals.md) without relaxing the board-clear requirement.

- Both successful notifications, the initiating host’s operation-matched `BOARD_ACK` and the other tab’s `BOARD_CLEARED`, already carried the same committed board, lesson and graph revisions into the shared reset. The structural check now verifies both paths separately and requires the graph revision and reset of pending writes/history, retaining the prior authorization, confirmation and all-layer assertions.
- Source review found a related gap: the client fenced create/delete notifications, but a delayed old ordinary graph update used the upsert path and could reinsert a graph after clear. Revisioned graph edits and shared 2D views now use the same clear and lifecycle fence before changing the graph, view or history. The fence is per room epoch; duplicate or older clear notifications cannot lower it. Nothing about clear permissions or the server wire format changed.
- Ordering tests demonstrate that a pre-clear revision cannot reinsert a graph (including ids this tab never saw), a duplicate/stale clear does not lower the boundary, a pre-delete edit cannot reinsert a deleted graph, a new room epoch starts fresh, and the first later graph and edit are accepted. The browser test uses ordinary real operations, not fabricated socket input.

## Evidence

- Full frontend suite: **1,843/1,843** across 75 files, including graph isolation, history and the preceding mathematical repair. Type-check passed; lint reported 0 errors and the unchanged 88 warnings.
- Both targeted backend clear tests passed. The multi-client test now verifies that the committed graph collection revision advances and agrees across the host acknowledgement, peer broadcast, existing replay check, and authoritative snapshot.
- Focused Chromium Board menu suite passed **6/6** groups. The new check sees the real clear on both independently connected same-owner tabs, observes empty durable graph state and no stale graph Undo/Redo, and confirms that the next graph appears on both tabs and is the only one in the saved lesson.
- Built Vite/FastAPI Browser (Chromium/WebGL): **23/23** logged groups, exit 0. That included the clear fixture, confirmed graph/mark Undo/Redo across restart, warm document cache/CSP and the prior double-integral UI regressions.
- No push; no hosted CI on this revision. M9 remains stopped.
