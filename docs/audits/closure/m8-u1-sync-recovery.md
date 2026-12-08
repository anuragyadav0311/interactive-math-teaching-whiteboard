# M8.U1 — Eliminating unnecessary graph conflicts and disruptive recovery

**Starting SHA** `29c1617ce7a90cc7af07c5f35f58497e60f04d84` on `experimental`,
equal to `origin/experimental` at entry. Verified by `git fetch --all --prune`
before any work; the checkout was clean.

**Final SHA** — the commit that adds this report. Implementation commits are
`3c4061b`, `0af9494`, `bbdcade`, `58e49a7`.

**Method.** All work ran in an isolated worktree at `/Volumes/T7 Shield/m8u1-work`
on branch `m8u1-experimental`, with its own `node_modules`, its own virtualenv,
its own disposable SQLite file and its own disposable PostgreSQL database
(`mathclass_test`, owned by a throwaway role). The project owner's checkout and
preview were not touched. Two earlier scratch worktrees were left intact.

---

## 1. Verdict

# PASS

Every acceptance criterion is met and measured on the exact tree that is
pushed. Seven defects were reproduced before they were fixed; each has a
regression that fails on the old behaviour and passes on the new.

| Acceptance criterion | Result | Evidence |
| --- | --- | --- |
| No conflict during 100 ordinary pan/zoom/Fit actions | **Met** | 100 wheel gestures + Fit + drag → **0** graph writes, no conflict strip |
| No unexplained conflicts during rapid single-user edits | **Met** | one slider drag: **26 writes → 1**; navigation on a stale base: no conflict |
| Two users edit independent content without losing either | **Met** | parameter edit rebased onto a concurrent card move; both survived |
| A genuine simultaneous edit preserves both versions | **Met** | same-field collision raises the question and keeps the refused draft |
| "Use my version" and "Keep theirs" apply the correct content | **Met** | 5 restored and propagated; keep-theirs leaves the server copy and sends nothing |
| Successful recovery clears stale notices | **Met** | conflict strip clears on answer; notices expire or are dismissed |
| Genuine data-loss warnings remain actionable | **Met** | conflict and data-loss notices have no lifetime and are never auto-dismissed |
| No authorization or persistence regression | **Met** | 1 186 / 1 204 backend tests, unchanged; permissions untouched |

---

## 2. What was actually wrong

Every finding below was measured against the running product before any change.
The instrumentation records the real WebSocket frames the page sends and
receives, not a mock.

### D1 — Viewing a graph wrote to the room

One host, two tabs, one graph. 100 wheel zooms over the plot:

| | `GRAPH_UPDATED` sent | Revisions consumed | Second tab received |
| --- | --- | --- | --- |
| Before | **100** | 100 | 100 `GRAPH_UPDATED` |
| After | **0** | 0 | 0 |

Fit plus one drag-pan: **8 → 0**. Each of those writes bumped the graph's shared
revision, broadcast to everyone, added an undo entry ("change graph window"),
and changed the lesson signature, so every gesture was also an autosave.

`graphSignature` includes `view`, and `applyLocalPatch` increments `meta.revision`
for any patch — including a viewport patch. Navigation was, structurally, an
edit to shared mathematical content.

### D2 — One slider drag was 26 writes

A single real pointer drag across the parameter track:

| | `GRAPH_UPDATED` sent |
| --- | --- |
| Before | **26** |
| After | **1** |

`ParameterControl` committed on React's `onChange`, which for a range input is
the native `input` event — so it fired on every step of the drag. The comment in
the file claimed the opposite ("a drag is one revision rather than forty"); the
measurement disagreed.

### D3 — Navigation on a stale base was reported as a conflict

Two tabs, no mathematical edit at all. Tab A zooms; tab B zooms on a base that
is now behind:

```
Before:  FAIL — "This graph changed elsewhere after you edited it, so your change was not saved."
After:   no conflict strip, 0 writes from the second tab
```

This is the owner's report reproduced exactly: an ordinary zoom producing a
conflict popup.

### D4 — The server offered a rebase; the client never took it

`backend/app/websocket/router.py` answers a stale write with the current spec and
the comment *"Hand back the current spec so the client can rebase without a second
round trip. There is no merge, by design."*

The client ignored that affordance and raised a conflict for every refusal,
whatever had changed.

### D5 — "Use my version" applied the server's version

Two edits to the same parameter. A sets 3, B sets 5 against a stale base:

| | Board after the refusal | After "Use my version" | Peer received |
| --- | --- | --- | --- |
| Before | 3 | **3** — the button did nothing | 3 |
| After | 3 (the server copy, shown while asking) | **5** | 5 |

The resolver read `lastCommittedGraphRef`, and `adoptServerGraph` — called by the
refusal handler itself — had already overwritten that map with the server's
copy. The button re-sent the content that had just been accepted.

### D6 — Notices never expired and were never cleared

`setSyncNotice('')` appeared **zero** times in the page. One bar, one string,
permanent for the session: no expiry, no dismiss, no dedupe, and a notice about
a recovered problem outlived the recovery.

### D7 — A test that assumed the old contract

The annotation suite relied on the host's navigation being shared: it drew a
mark in the participant's window and then expected the host to see it at that
screen position. With navigation local that assumption is false — the failure
message was `timed out waiting for false`, which says nothing. The wait now
reports *why* (no mark / not in drawing mode / projected outside the plot), and
the scenario shares the window explicitly, as a teacher would.

---

## 3. Implementation decisions

### 3.1 Navigation is local; sharing is explicit

2D pan, zoom, Fit, reset and inspection now live in `localViews` on the client,
mirroring the 3D camera, which already worked this way (`GRAPH_CAMERA_PUSH`,
relayed and unstored). The card renders `localViews[id] ?? spec.view`.

The durable `spec.view` is the **presentation window**: what a newcomer sees,
what a reopened lesson restores, and what the PDF exports. It changes only when
the host shares it.

- **Share view** (host only, matching the server's own policy) sends
  `GRAPH_VIEW_PUSH`. The server stores it at the next revision and broadcasts
  `GRAPH_VIEW_CHANGED`.
- A share **replaces every client's own window**, because that is the point of
  sharing. This was a bug in the first version of the fix: a participant who had
  panned once would never follow another share. The annotation suite found it.
- A viewer who navigates after a share is **detached**, and the card offers
  **Follow** to return to the shared window.
- Legacy lesson view data is untouched: `spec.view` is still read on restore, and
  a client with no local override renders it directly.

### 3.2 A refusal is judged by field, not by revision

`decideStaleWrite({ base, mine, theirs })` compares the fields this client
changed against the fields the server changed:

| Situation | Outcome |
| --- | --- |
| Different fields (parameter vs card move, parameter vs shared view) | **rebase** — reapplied on the server's revision, nobody interrupted |
| Same field (both changed the same parameter) | **conflict** — both versions kept, a person chooses |
| The write says nothing the server lacks | **adopt** — nothing to resend |
| No base to compare against | **conflict** — guessing "no overlap" would overwrite someone |

`rebaseOnto` starts from the **server's** copy and applies only the changed
fields. The wire write replaces the whole spec, so starting from the local copy
would silently undo the other person's independent change.

The base is the last state that **reached** the server
(`lastCommittedGraphRef`), not the live board. A slider preview mutates the board
before it commits; reading the live copy compared the write with itself and
turned a real collision into a silent overwrite. That was a bug in the first
version of this fix, caught by the new browser suite.

### 3.3 Rapid edits are coalesced

Writes to one graph are coalesced over 180 ms and the revision is bumped once,
at send. Pending work is bounded by construction: one timer per graph, replaced
by the next edit, flushed before undo/redo and cleared on unmount. A gesture is
one revision instead of 26.

### 3.4 The refused draft has its own home

`rejectedDrafts` holds the spec the server refused, separately from
`lastCommittedGraphRef` (which tracks what reached the server) and from the
displayed graph (which is the server's copy while the question is open).
"Use my version" applies that draft on the server's revision; "Keep theirs"
releases it. Both still require `canEditGraphObjects`, and the server still
enforces host/participant authority — nothing here grants permission.

### 3.5 One notice model

`store/notifications.ts` is pure and tested. A notice has a kind; the kind
decides its lifetime; identical unresolved notices collapse on a dedupe key; a
recovery clears the notices it makes untrue. Data-loss and conflict notices have
**no** lifetime — a warning that disappears on a timer is a warning nobody read.

The page renders them as a stack, most serious first, each with a dismiss button
where dismissal is safe. `Date.now()` is not called during render: the ticker
prunes state, and the render is a pure function of it.

---

## 4. Exact test results

All commands run in `/Volumes/T7 Shield/m8u1-work`.

| Gate | Command | Result |
| --- | --- | --- |
| Backend, SQLite | `pytest -q --db-engine=sqlite` | **1 186 passed, 18 skipped** (6 warnings) |
| Backend, PostgreSQL 16 | `pytest -q --db-engine=postgresql` | **1 204 passed** (6 warnings) |
| Frontend unit | `npx vitest run` | **1 509 passed** (67 files) |
| Type-check | `npx tsc -b` | clean |
| Lint | `npx oxlint` | **0 errors, 3 warnings** (see §7) |
| Production build | `npm run build` | built (pre-existing chunk-size warning) |
| Browser | `node e2e/run.mjs` | **176/176** (156 baseline + 20 new) |
| Math diagnostics | `vitest --config docs/audits/diagnostics/vitest.audit.config.ts` | **54 passed, 1 failed** — the stale `tan(x) wide` expectation M8.C8 §4 already proved wrong (21 runs is correct for 20 poles) |

The backend was not modified; its suites are reported because the protocol
requires both engines green on the pushed tree.

New unit tests: `graphMerge.test.ts` (14), `notifications.test.ts` (13) —
27 of the 1 509. New browser checks: 20.

### The 20 new browser checks

```
PASS  100 local pan/zoom/Fit actions send no graph writes — 0 GRAPH_UPDATED frame(s) sent
PASS  ordinary navigation raises no conflict — no conflict strip in either tab
PASS  navigating on a stale base raises no conflict — no conflict strip
PASS  navigating on a stale base sends nothing that could be refused — 0 write(s) from the second tab
PASS  a parameter edit on a stale base is rebased, not refused — no conflict strip
PASS  the rebase keeps the parameter edit — second tab shows 5 (edited to 5)
PASS  the rebase does not undo the other move — card moved [120,205] -> [190,362] and stayed
PASS  two edits to the same parameter become a question, not a silent loss
PASS  the server copy is shown while the question is open — board shows 3.3 (server: 3.3)
PASS  "Use my version" applies the refused edit — board shows 5 (mine was 5)
PASS  "Use my version" actually writes the recovered content — 1 write(s) sent
PASS  the recovered edit reaches the other tab — other tab shows 5
PASS  the conflict strip clears once it is answered — no conflict strip remains
PASS  "Keep theirs" keeps the server copy and clears the question — board shows 3.3 with 0 strip(s)
PASS  "Keep theirs" sends no write of its own — 0 write(s) from the second tab
PASS  the first tab removes the graph — no card remains in the tab that deleted it
PASS  a deleted graph is not resurrected by a reconnecting tab — 0 card(s) after reconnecting
PASS  a reconnecting tab does not republish the deleted graph — 0 GRAPH_CREATED frame(s) after reconnecting
PASS  the host can share a graph window — Share view was offered and clicked
PASS  a shared window reaches the participant — participant axes read "-4,-2,2,4,-5,5"
```

### An observed flake, recorded rather than re-run away

The first CI attempt at `2dc967f` — a commit that changes only this report —
failed the browser job at:

```
Suite aborted: Timed out waiting for peer receives the identical restored attachment geometry
```

That check is in `scene-annotations.spec.mjs`: it erases a surface-attached 3D
pen stroke, undoes it, and requires the peer's SVG path to be **string-identical**
to the one captured before the erase. A 3D surface mark is re-projected through
each browser's own camera, so the comparison is only exact while both cameras are
identical.

| Attempt | SHA | Browser job | Run |
| --- | --- | --- | --- |
| 1 | `2dc967f` | **failure** at the 3D geometry comparison | [48158691699](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/48158691699) |
| 2 (re-run of the failed job, no code change) | `2dc967f` | **success**, all six jobs | same run, attempt 2 |

The failing commit touched one markdown file, so this batch's changes cannot
explain it; the same tree passed on the second attempt and had passed on
`869c2cb`. It is a pre-existing timing/identity assumption in the 3D annotation
suite, not a regression from M8.U1 — but it is a real weakness, because a check
that can fail for a reason unrelated to the code teaches people to re-run rather
than read. It is listed in §7 rather than dismissed here.

### Mutation check

The regression that matters most was proved to fail on the old behaviour rather
than assumed to: before the fix the same scenarios produced `100` and `26` graph
writes, a conflict strip during navigation, and a "Use my version" that left the
board at the server's value. Those are the numbers in §2, measured on the same
harness that now passes.

---

## 5. Browser and visual evidence

Scenarios were driven in headless Chrome 1440×900 through the repository's own
dependency-free CDP client, against a real backend, a real Vite server and a
disposable database. Two independent browser contexts per scenario, so storage
is genuinely isolated.

The stale-write scenarios hold the second tab's incoming frames in a **queue**
and release them on command. A fixed delay long enough to cover a test is also
long enough to outlive it; the first version of these checks was flaky for
exactly that reason and was replaced.

Visual checks: the notice stack renders in the board column, most serious first,
with a dismiss control; conflict notices use the danger tokens and status
notices the accent tokens, in both themes. The screenshot set used during
development is not committed — `.gitignore` forbids captured images under
`docs/evidence/` — and every number quoted above is reproducible by re-running
the suites.

---

## 6. Compatibility and migration impact

- **No schema change.** No migration, no new table, no new column. The graph
  spec's shape is unchanged, so a lesson written by the previous build opens
  unchanged.
- **Wire protocol unchanged.** No event was added or removed. `GRAPH_VIEW_PUSH`
  and `GRAPH_VIEW_CHANGED` already existed and are now used by the 2D card the
  way the 3D card already used the camera equivalents.
- **Legacy view data preserved.** `spec.view` is still stored, still restored,
  and still exported. A lesson whose window was set by the old build opens at
  that window.
- **Accounts, rooms, permissions, lessons, equations, graphs, annotations and
  files** are untouched. `can_write` still gates every durable graph mutation on
  the server; sharing a window remains host-only, which the server already
  enforced and the UI now matches by hiding the control.
- **Behaviour that changes for users:** one person panning no longer moves
  everyone else's card. That is the intended change, and the host has an explicit
  "Share view" to move the room deliberately.

---

## 7. Remaining limitations

1. **No server acknowledgement for `GRAPH_UPDATED`.** The sender still advances
   its revision optimistically and is corrected by the rebase path when a write
   is refused. This converges, and it is why "operation identity" is a single
   bounded pending entry per graph rather than a full operation log. An explicit
   ack would remove the optimistic step; it is a protocol change and was out of
   scope for this batch.
2. **3D scenes still take the conservative path.** A refused 3D write raises the
   conflict question rather than rebasing by field. The 3D spec has a different
   shape (objects, camera, slices) and deserves its own field analysis rather
   than a rushed generalisation.
3. **A mark drawn in a window another person is not looking at is off-screen for
   them.** Marks live in graph coordinates, which is correct; the card does not
   yet say "3 marks outside this view". The annotation suite now shares the
   window explicitly instead of relying on synchronised navigation.
4. **Notices are per client and per session.** They are not persisted across a
   reload, so a conflict unanswered before a reload is not re-raised. The refused
   draft lives in memory only.
5. **Three lint warnings** (baseline had one): the pre-existing `wsClientRef`
   immutability note, plus two React Compiler advisories on the `notify` and
   `dismissNoticeById` callbacks. Both are stable by construction (empty
   dependency lists over stable setters); the compiler declines to prove it.
   Zero errors.
6. **The 3D annotation suite has a flaky geometry comparison** (§4): it requires
   a peer's surface-mark path to be string-identical after an undo, which holds
   only while both browsers' cameras are identical. It failed once on a
   documentation-only commit and passed on a re-run of the same tree. Not caused
   by this batch and not fixed by it. The fix is to compare projected geometry
   within a tolerance, or to share the camera before comparing — both are
   changes to the 3D suite that belong in their own batch rather than in the last
   hour of this one.

---

## 8. Commits

| Commit | Subject |
| --- | --- |
| `3c4061b` | `feat(store): decide a refused graph write by field, not by revision` |
| `0af9494` | `feat(ui): give classroom notices a kind, a lifetime and a dismiss` |
| `bbdcade` | `feat(graphs): keep 2D navigation local and recover refused edits` |
| `58e49a7` | `test(e2e): drive local navigation, rebase and conflict recovery` |
| this report | `docs(audit): record the M8.U1 sync and recovery closure` |

Pushed to `experimental` only.

### CI

| | |
| --- | --- |
| Run | [48157450628](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/48157450628) |
| `headSha` | `869c2cba2a83dc9d0a39c3b1de54e8b5be0ca790` — the commit before this report |
| Jobs | Backend (SQLite) — **success**; Backend (PostgreSQL 16) — **success**; Frontend (npm ci, lint, type-check, build) — **success**; Browser (graph scenarios against a real stack) — **success**; Fresh Docker Compose startup (PostgreSQL 16) — **success**; Dependency drift report — **success** |

`gh run view 48157450628 --json headSha` returns exactly the SHA above, so this
is the run for the pushed tree and not for an earlier commit. The run for this
report's own commit is cited in the delivery message, because a file cannot
contain the run for the commit that adds it.

---

## 9. What this batch did not do

- It did not implement M9 or any AI-generated mathematics.
- It did not add microphone, call or meeting functionality.
- It did not weaken or delete a test to make the suite pass. Two suites were
  updated because the product contract changed — the annotation suite now shares
  a window explicitly — and one wait was made to report *why* it failed.
- It did not hide errors: a genuine same-field collision is louder than before,
  and its two versions are both preserved.
