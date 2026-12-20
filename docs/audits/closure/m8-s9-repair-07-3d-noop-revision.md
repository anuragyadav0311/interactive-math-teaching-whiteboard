# M8.S9 repair 07 — 3D no-op edits and revision acknowledgements

Scope: the ordinary 3D edit regression noted during the [revolution repair](m8-s9-repair-06-revolution.md). Parent `746e4838ae5dcdb636c6a6e23342fa9b0d719bcf`. No changes to revolution geometry, the between-surfaces wording, PDF, branding or M9.

## Reproduction and repair

In a disposable classroom, with a cylinder and its Math tools open, tab out of the unchanged revolution upper bound and then edit the profile. The baseline sent an unchanged graph update, moved its optimistic revision from 7 to 8, and received `applied=false, revision=7`. The next genuine edit claimed 8, hit the server’s unchanged `STALE_GRAPH` guard, and reverted. The red browser regression reproduced room revision 7 and no acknowledgement for the genuine edit.

All existing 3D editor, parameter, construction, slice, placement and history update paths now use the same commit check. This compares the candidate against the last committed content **at the visible scene’s revision**, not against a live preview (which may already contain the intended change). An unchanged scene does not consume a revision, send a graph update, or create an Undo entry. Cancelling a preview can still restore the local display without a write. 3D structural equality ignores server metadata and ordering of JSON object keys, but preserves array order and changed values.

If a matching server acknowledgement still reports a no-op at the exact submitted base, the client corrects only the corresponding latest speculative revision. This changes metadata, not the visible content or a newer revision. An acknowledgement of a retransmitted real write can also say `applied=false`, but at that point the revision has already advanced; that result does not roll anything back. Stale guards, operation identifiers and the bounded retransmission behavior are unchanged. This is not an automatic rebase or a change to the policy for actual concurrent 3D conflicts.

## Verification

- Pure focused tests: **70/70** across the new 3D checks, graph history and graph isolation. The new cases cover untouched or reordered content, a real edit already showing in preview, cancellation, absent/mismatched baselines, saved camera changes, matched no-op ACK, accepted/duplicate ACK revisions and newer local/room state.
- Standalone real Chromium: **3/3** groups. On exactly the red keyboard path, Tab sends no write, and the next **two** real profile changes are accepted at consecutive room revisions; visible cylinder volumes are **4π** and **9π**. The y-axis cylinder is still painted with height, and both high-frequency x-axis cases still report insufficient resolution.
- Full frontend: **1,875/1,875**; type-check passed and lint reported the unchanged 88 warnings and no errors.
- Backend graph protocol tests: **35/35**, including duplicate/lost-ACK and stale-write behavior. Built Vite/FastAPI Chromium/WebGL: **26/26** logged groups, exit 0, including the regression, prior revolution and integrals, graph/mark Undo/Redo across restart, warm CSP, and two-tab clear.
- No push or hosted CI on this revision. No physical connection loss or actual Safari was part of this focused repair; the retransmission distinction is covered by unit/protocol tests.
