# Drawing delivery integration

The local merge `6440342a25d1079647bd914bf60fce2781a7ca9c` retains two
unchanged parents: the local Marks/Math work at `fbcd7ec` and Anurag Yadav’s
drawing recovery at `397241b`. Their verified common ancestor is `37b3dc8`.
At integration time, the collaborator commit was the only upstream change.
Neither history was rewritten. This is a local integration, not a release.

## Review

- Retained the collaborator's 60 ms coalescing after rapid board
  acknowledgements and the bounded, two-second retry of an unacknowledged
  ordinary merge. A queued erasure waits for the outstanding drawing and
  then uses the new revision. The server remains authoritative; timeouts
  do not mark local drawings as accepted.
- The removed `retransmit` flag was not part of the server's board update
  fields. Removing it allows the established update format to be used on
  reconnect. No graph history, restored-mark metadata, graph revision,
  clear, or permission changes were required to combine the two parents.
- Standardised timed and reconnect replay on the exact original operation.
  The merged code changed `kind=edit` to `kind=reconnect` while retaining
  the same operation ID. Both the unit and real socket fixture observed
  this outgoing mismatch. The current server still accepted the replay
  as a duplicate; the mismatch did not itself cause a false conflict.
  It is now unnecessary for either reconnect path to change the envelope.
- One bounded automatic retry does not guarantee delivery if the
  connection keeps losing messages. Ordinary rejoin can retry remaining
  work. No whole-board replacement, server rate limit, or data model was
  changed.

## Verification

- The two collaborator fake-clock cases cover rapid-ACK coalescing and an
  erasure sent only after a missing acknowledgement is recovered.
- The exact-envelope unit case was red before the follow-up, and a separate
  regression verifies that an authoritative Clear cancels both retry and
  queued drawing so a late acknowledgement cannot restore either.
- `node e2e/board-delivery.mjs`: isolated built Chromium/FastAPI room,
  real pen and eraser input, normal participant, and a fixture that drops
  just one real acknowledgement. Reconnect replays the identical payload
  and gets a duplicate acknowledgement. A live-socket retry then releases
  the queued erasure to the real peer and stored lesson. This verification
  now participates in the built production gate.
- Frontend suite: 1,890 passed, including type-check and lint with the same
  86 existing warnings. Hosted CI was not run on the local commits.

## Separate regression found during integration

The Q2 two-browser test showed a correct host edit that the other browser did
not render. This was not introduced by the collaborator’s native-ink changes.
The server sent Create and Update at the same graph collection revision (1),
while the individual graph revision correctly advanced from 1 to 2. The
earlier client Clear-ordering guard treated edit and shared-window events as
if they changed collection membership and required a higher collection
revision, so it discarded both otherwise valid updates.

Create, Delete and Clear still require advancing structural revisions.
Content events may use the current live generation, but must refer to a
graph currently on the board; they cannot restore an absent or deleted
graph. A real restore opens a new generation, so old edits still do not
apply. The socket mirror records an accepted snapshot or Create before
React renders it to avoid dropping a valid immediate edit. Object revisions
continue to govern ordinary edits; graph acknowledgements and backend
protocol are unchanged.

- **Before:** The disposable Q2 peer received `GRAPH_CREATED` (collection 1,
  object 1) and `GRAPH_UPDATED` (collection 1, object 2); its real graph card
  never changed from `x²` to `sin(x)`.
- **After:** The same real two-browser suite passed 12/12. The peer rendered
  `sin(x)`; the host used Zoom in and Sync view with everyone while the
  collection stayed at 1 and the peer’s board window changed from
  `[-10,10] × [-10,10]` to `[-8,8] × [-8,8]`. Native pen strokes,
  equations, marks, and reconnect without a page reload also passed.
- The graph-state and Clear wiring tests retain the stale Clear/delete
  checks, add ordinary same-generation edits, and verify a restore cannot
  inherit a prior generation’s content. Frontend 1,890/1,890; TypeScript
  passed and lint retained 86 existing warnings. Twelve focused SQLite
  receipt, restore and snapshot cases passed.
- The final built FastAPI browser gate exited successfully with 58 passing
  checkpoints. These included the two drawing delivery modes, warm document
  reload, Clear, two-client graph/mark Undo and Redo after restart, real 3D
  edits after unchanged input, and PDF. No hosted or manual Safari result is
  claimed for the integrated revision.
