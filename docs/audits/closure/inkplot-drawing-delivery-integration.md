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
