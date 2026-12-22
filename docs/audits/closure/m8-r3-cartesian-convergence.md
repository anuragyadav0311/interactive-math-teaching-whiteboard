# Preserve concurrent 2D constructions and graph history

**Decision:** local product gate for repair R3 (A4), on `m8-closeout-fixes` after `1cd456a`. This is not final M8 acceptance. No production data, deployment, hosted CI, remote push or M9 changes.

## What actually failed

- In the unmodified Cartesian merge model, adding/removing/changing an integral could be classified as no local edit beside a peer move. The first regression group failed 10 of 11 cases. The original supplied case now reports `action: 'rebase'`, `fields: ['constructions']`, and `rebased count 1` rather than adopting the moved card without its integral.
- The stale 2D response did not identify the submitted operation; the new backend correlation assertion failed while an unaffected control passed.
- A further two-browser test held the host’s real write for longer than the normal 1.2 s debounce. Although the server had not seen that operation, the saved lesson already contained its integral (fresh GET: expected 0, observed 1). The REST save now uses the last confirmed version for a pending 2D card, while the sender’s full edit remains available in a private recovery draft. Confirmed unrelated work still saves. A late socket reply cannot recreate a deleted or cleared card.

## Prompt-to-evidence map

| Requirement | Implementation and proof |
| --- | --- |
| 1 · Disjoint mathematical and placement edits | `graphMerge.r3.test.ts` covers integral addition, removal, bounds, color, visibility, reorder, curve edit and y-range against a move; separate cases cover independent parameters, same/different construction IDs, and a queued change after an earlier applied write. In real Chromium, two separately signed-in users worked on one actual graph: a host added a definite integral while a peer dragged the card and a pen mark remained attached. |
| 2 · Complete projection, validation and recoverable overlap | A compile-time field table covers ordered curves/parameters/constructions, domain, y-range, independent-variable policy, view and placement. Metadata comes from the authoritative graph. Ordered collections merge by stable identity; incompatible edits, order cycles, deleted curve references, invalid orientation combinations or exceeded bounds/limits require a choice instead of silently dropping work. Only touched fields/identities can be reapplied. “Download my edit” keeps the refused draft separately without broadcasting. The production test edits different bounds of the same integral, verifies only the peer edit in API/SQLite, verifies the downloaded JSON contents, and then explicitly reapplies the local version. |
| 3 · Revisions, history and operation lifecycle | A stale response echoes the submitted operation ID. Tests check ordinary stale and own-previous-write handling, the initial/authoritative base revision, fresh ID on rebase vs identical ID/content on a true retransmission, coalesced second gesture, Undo/Redo of the accepted integral leaving the peer movement and marks alone, and delayed ACK after Delete/Clear. No replacement of the separate 3D merge or history algorithms. |
| 4 · Two clients and persistence | `node e2e/r3-production-2d-convergence.mjs`: production bundle served by FastAPI, separate host/peer sessions, controlled delay of legitimate frames, real input, screenshot-independent assertions on both rendered graph cards, fresh REST reads, direct SQLite reads and backend process restart. Sixteen checkpoints, including scoped private-draft retention during an unconfirmed write and a guarded Leave. Existing graph-recovery runtime: 25/25; existing 3D scene convergence passed in Chromium and managed WebKit. |

## Verification

- Pinned TypeScript and production build succeeded. Full frontend: **1,957 passed (82 files)**. Focused Cartesian merge/history: **53 passed (3 files)**. Lint: **0 errors; 81 reported warnings**, not a warning-free repository. The existing bundle-size notice remains.
- Full backend SQLite: **1,315 passed, 18 skipped, 12 warnings**. Full disposable PostgreSQL 16: **1,333 passed, 12 warnings**. The backend delta is limited to an additional correlation field in the rejected 2D update reply; no migration.
- Existing mathematical checks: **23/23**; unrelated 2D numerical examples in the owner-supplied diagnostic still exhibit the upcoming R6 defects and are not marked closed here.
- Prior R2 production draft/file/PDF/restart acceptance repeated on the exact final bundle: **11/11** checkpoints; only synthetic accounts/temporary storage.
- Existing graph recovery: `M8_E2E_ONLY=sync-recovery M8_E2E_FRONTEND=preview node e2e/run.mjs`. Existing 3D control: `node e2e/s9-scene-commit-convergence.mjs` (Chromium and `INKPLOT_SCENE_ACK_BROWSER=WebKit`).
- Local MacBook Air M2, T7-isolated checkout and disposable services. Managed WebKit is not physical Safari/trackpad acceptance. No hosted CI or public release claimed. M8 R4–R8 and all of M9 remain outside this result.
