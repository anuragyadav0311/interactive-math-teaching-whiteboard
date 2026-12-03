/**
 * Snapshot authority policy.
 *
 * Kept free of Excalidraw imports so the rules can be unit-tested directly and
 * so the authority model stays independent of the renderer.
 *
 * ## Two version spaces, deliberately kept apart
 *
 * - **Server version** (`payload.version`): a monotonic counter the server
 *   increments on every accepted board update. It is the only correct way to
 *   order snapshots, and it resets when the process restarts (hence `epoch`).
 * - **Scene version** (`getSceneVersion`): Excalidraw's hash of element
 *   versions. It is *not* monotonic - deleting elements can lower it - so using
 *   it to decide "is this snapshot older than the one I applied?" made stale
 *   detection fire on legitimate edits. It is still the right way to ask "are
 *   these two boards the same content?", which is what conflict resolution
 *   needs.
 *
 * The server is the authority, but "the server says empty" has three very
 * different meanings that must not be conflated:
 *
 * - `apply` / `apply-empty`: nothing is at risk, take the server's state.
 * - `conflict-local-content`: the server is empty while this client holds
 *   content. Applying would silently erase work, so the user decides.
 * - `state-lost`: the server previously held content but no longer does (its
 *   process restarted). That is data loss and must be reported as such.
 * - `stale`: an older snapshot arrived after a newer one; ignore it.
 */
export type SnapshotDecision =
  | 'apply'
  | 'apply-empty'
  | 'conflict-local-content'
  | 'state-lost'
  | 'stale'

export interface SnapshotDecisionInput {
  incomingCount: number
  localCount: number
  /** Monotonic server counter carried by this snapshot. */
  incomingServerVersion: number
  /** Monotonic server counter of the last snapshot this client applied. */
  lastAppliedServerVersion: number
  /** Excalidraw scene hash of the incoming board (content identity only). */
  incomingSceneVersion: number
  /** Excalidraw scene hash of the local board (content identity only). */
  localSceneVersion: number
  stateLost: boolean
  epochChanged: boolean
}

export function decideSnapshotAction(
  input: SnapshotDecisionInput,
): SnapshotDecision {
  const localHasContent = input.localCount > 0
  const serverIsEmpty = input.incomingCount === 0
  const authorityChanged = input.stateLost || input.epochChanged

  // Empty server, non-empty client: either the process lost the board (report it
  // as loss) or this is a genuine conflict the user must resolve.
  if (serverIsEmpty && localHasContent) {
    return authorityChanged ? 'state-lost' : 'conflict-local-content'
  }

  // Ordering uses the *server* counter, which is the only monotonic one.
  // Versions are only comparable inside one server epoch: a restart resets the
  // counter, so comparing across epochs would mark every post-restart snapshot
  // "stale" and freeze the client on outdated content.
  if (
    !input.epochChanged &&
    input.incomingServerVersion < input.lastAppliedServerVersion
  ) {
    return 'stale'
  }

  // A different process holds content while this client holds its own. Replacing
  // one with the other destroys work, so the user decides - unless the two
  // boards are literally the same, in which case there is nothing to lose.
  if (input.epochChanged && localHasContent) {
    const sameBoard = input.localSceneVersion === input.incomingSceneVersion
    return sameBoard ? 'apply' : 'conflict-local-content'
  }

  return serverIsEmpty ? 'apply-empty' : 'apply'
}

/** What the client remembers about the server between snapshots. */
export interface AuthorityState {
  lastAppliedServerVersion: number
  lastEpoch: string | null
}

export interface ResolveSnapshotInput {
  localCount: number
  localSceneVersion: number
  incomingCount: number
  incomingSceneVersion: number
  serverVersion: number
  stateLost: boolean
  epoch?: string
}

/**
 * Decide what to do with an incoming snapshot and report the epoch transition.
 *
 * Kept here rather than in the controller so the epoch bookkeeping can be tested
 * without pulling in the Excalidraw renderer.
 */
export function resolveSnapshotDecision(
  state: AuthorityState,
  input: ResolveSnapshotInput,
): { decision: SnapshotDecision; epochChanged: boolean } {
  const epochChanged =
    input.epoch !== undefined &&
    state.lastEpoch !== null &&
    state.lastEpoch !== input.epoch

  const decision = decideSnapshotAction({
    incomingCount: input.incomingCount,
    localCount: input.localCount,
    incomingServerVersion: input.serverVersion,
    lastAppliedServerVersion: state.lastAppliedServerVersion,
    incomingSceneVersion: input.incomingSceneVersion,
    localSceneVersion: input.localSceneVersion,
    stateLost: input.stateLost,
    epochChanged,
  })

  return { decision, epochChanged }
}

/**
 * The authority state to carry forward after a decision.
 *
 * Only an applied snapshot updates the baseline. Adopting the new epoch while a
 * conflict is unresolved would make the *next* snapshot from that epoch look
 * "stale" against the old version, hiding the conflict instead of keeping it
 * visible until the user resolves it.
 */
export function adoptAuthorityState(
  state: AuthorityState,
  decision: SnapshotDecision,
  epoch: string | undefined,
  appliedServerVersion: number,
): AuthorityState {
  const applied = decision === 'apply' || decision === 'apply-empty'
  if (!applied) {
    return state
  }
  return {
    lastAppliedServerVersion: appliedServerVersion,
    lastEpoch: epoch !== undefined ? epoch : state.lastEpoch,
  }
}
