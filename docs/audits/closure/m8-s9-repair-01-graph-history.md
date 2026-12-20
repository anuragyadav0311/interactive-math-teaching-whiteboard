# M8.S9 repair 01 — graph deletion and Undo/Redo

Scope: S9-01 only, with evidence from the [first acceptance report](m8-s9-final-acceptance.md) and the [second acceptance report](m8-s9-ultra-audit.md). One audit found that the last after-restart graph no longer offered Undo; the other was offered Undo, but the graph came back without its saved mark. Treat these as two symptoms, not mutually exclusive observations.

- Graph history moves on the original socket's confirmed lifecycle operation, not on a removed React card or a competing broadcast. The Board menu does not need a surviving graph card to offer the saved Undo entry.
- The room retains a bounded server-owned snapshot of the actually deleted graph and its attached durable marks. Restoring a receipt reuses that canonical graph, the same mark IDs, points, style, text and authorship, and advances the revisions. Graph and marks change together in the server and in a single event to the host and peer. Their normal lesson save keeps both together on disk. Transient ink, prior individually deleted marks and other layers are not resurrected.
- Redo is conditional on the originally acknowledged graph and mark collection revisions. A retransmission gives the same guard, not a license to delete intervening edits. The annotation collection guard is intentionally conservative: a new mark on another graph can also require the user to inspect the board and delete intentionally again.
- This is session-scoped history, not an archive: it is bounded to 50 deletes and one room-state byte budget, disappears on room clear/restart/eviction, and a browser reload starts fresh history for that tab. Restored **content**, after the confirmed lesson save, survives restarts. No new schema or automatic historical resurrection.

Unrelated Board-menu overlap (S9-05), math, PDF fidelity, branding, Safari/trackpad acceptance and Milestone 9 are not part of this patch. Hosted CI on the repaired commit is required after publishing; legacy CI on the earlier audit SHA is not a pass for new code.


### Separate observation during acceptance

A warm Chromium navigation to the production-served classroom can show a blank shell. In a separate fresh built FastAPI stack a normal document reload blocked the app JS and stylesheet with the API policy `default-src 'none'`; no graph history action had yet been taken. The source of the likely mismatch is `backend/app/core/http_hardening.py` classifying a cached HTML revalidation response by Content-Type alone. The graph regression explicitly cold-loads the application for both restart checks and still verifies that the real production CSP is in force. It does not change or waive the warm-reload problem. Address and test warm conditional navigation separately.

### Requirement-to-evidence check

| Requirement | Verified locally |
| --- | --- |
| Last graph after reload and server restart offers Undo | The built FastAPI app loaded a saved graph in two independently authenticated browsers after restart. The owner clicked the real Delete button and then the visible Board-menu Undo entry with no graph card present. |
| Saved edited marks survive graph Undo and Redo | Edited label created by real input, saved and independently read from the lesson. Graph and mark vanished from both browsers and the lesson on Delete, returned with original identity/author/geometry/text on Undo, disappeared on Redo, returned on a second Undo, and survived a second server restart. |
| Do not restore unrelated deletions or discard newer peer work | Backend checks exclude a previously erased mark and preserve later mark edits after refused Redo. A duplicate acknowledgement retains its original deletion guard. Preserved original authorization and write-limit tests. |
| Leave other behaviors intact | Full FastAPI product gate passed with 11 reported groups, including native draw/move, account routes, permission/admission, 3D/PDF/CSP, unsaved math recovery and the added scenario. 104 scoped backend tests, 44 frontend store tests, TypeScript build/check and lint passed (88 existing warnings; zero errors). Protected backdrop unchanged. |

Production browser invocation: `node e2e/s8-production.mjs` with its disposable scratch/cache on T7, exit 0. Local evidence does not substitute for exact-commit hosted CI, real Safari/trackpad or the remaining S9 defects.

This warm-reload observation is now covered by [M8.S9 repair 02](m8-s9-repair-02-warm-reload.md); its built-product verification re-ran the graph flow with browser caching enabled.
