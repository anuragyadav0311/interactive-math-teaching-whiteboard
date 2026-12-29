import type { RecoveryEvidence } from './lessonRecoveryPlan.ts'

type Snapshot = { joining?: boolean; annotationLease?: string; recovery?: RecoveryEvidence }
type Receipt = { lease: string; recovery: RecoveryEvidence }
type Decision = { settled: boolean; proof?: RecoveryEvidence }

/** Per-socket (never shared across accounts/rooms). Compare durable state only
 * after this snapshot and all changes through its own completion receipt. */
export function createJoinRecoveryGate() {
  let waiting: string | undefined
  let early: Receipt | undefined
  let completed: string | undefined

  function receipt(value: Receipt): Decision | undefined {
    if (value.lease === completed) return
    if (!waiting) { early = value; return }
    if (value.lease !== waiting) return
    completed = waiting
    waiting = undefined
    early = undefined
    return {settled: true, proof: value.recovery}
  }
  function snapshot(value: Snapshot): Decision {
    waiting = value.joining ? value.annotationLease : undefined
    if (!waiting) {
      early = undefined
      completed = value.annotationLease
      return {settled: true, proof: value.recovery}
    }
    completed = undefined
    const buffered = early
    early = undefined
    if (buffered && buffered.lease === waiting) return receipt(buffered)!
    return {settled: false, proof: value.recovery}
  }
  function reset(): void {
    waiting = undefined
    early = undefined
    completed = undefined
  }
  return {snapshot, receipt, reset}
}
