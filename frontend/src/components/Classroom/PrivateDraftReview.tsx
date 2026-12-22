import { useEffect, useRef, useState } from 'react'
import { canonicalData } from '../../store/lessonIdentity.ts'
import { emptyScene, layerNames } from '../../store/lessonRecoveryPlan.ts'
import type { RecoveryDraft } from '../../store/recoveryDrafts.ts'
import type { LessonScene } from '../../store/useLessonSync.ts'

const labels = { elements: 'Board objects', equations: 'Equations', graphs: 'Graphs', graphAnnotations: 'Graph marks' }

function changedCount(before: readonly unknown[], after: readonly unknown[]): number {
  const entries = (rows: readonly unknown[]) => new Map(rows.map((item, index) => [
    item && typeof item === 'object' && 'id' in item ? String(item.id) : String(index),
    canonicalData(item),
  ]))
  const a = entries(before), b = entries(after)
  const count = [...new Set([...a.keys(), ...b.keys()])].filter(key => a.get(key) !== b.get(key)).length
  // Reordering is meaningful even when individual values remain unchanged.
  return count || (canonicalData(before) === canonicalData(after) ? 0 : 1)
}

interface Props {
  draft: RecoveryDraft
  saved: LessonScene | null
  onDismiss: (discard: boolean) => boolean
  onExport: () => Promise<string>
}

export function PrivateDraftReview({ draft, saved, onDismiss, onExport }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [confirm, setConfirm] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  async function download() {
    setBusy(true)
    try {
      setNotice(await onExport())
    } catch {
      setNotice('The copy could not be downloaded. Your draft is still here.')
    } finally {
      setBusy(false)
    }
  }
  function discard() {
    if (!confirm) setConfirm(true)
    else if (!onDismiss(true)) setNotice('The draft changed in another tab. Compare the current copy.')
  }

  const disk = saved ?? emptyScene()
  return (
    <dialog ref={ref} className="classroom-dialog" aria-label="Compare private recovery draft"
      onCancel={event => { event.preventDefault(); if (!busy) onDismiss(false) }}>
      <div className="dialog-surface">
        <header>
          <h2>Compare your private draft</h2>
          <p>Opening this draft does not change the room or send it to anyone. It was kept on this browser at {new Date(draft.savedAt).toLocaleString()}.</p>
        </header>
        <p>{draft.baseRevision === null ? 'Earlier draft, with no confirmed base revision.' : 'Captured from saved revision ' + draft.baseRevision + '.'} Compare saved → draft:</p>
        <ul>{layerNames.map(key => (
          <li key={key}>{labels[key]}: {disk[key].length} → {draft.scene[key].length} ({changedCount(disk[key], draft.scene[key])} changed)</li>
        ))}</ul>
        <p>Recover as a separate copy downloads a private JSON file. It does not replace the room. Keep saved leaves the draft available here for up to 24 hours.</p>
        {notice && <p role="status">{notice}</p>}
        <div className="dialog-actions">
          <button className="btn btn-primary" disabled={busy} onClick={() => onDismiss(false)}>Keep saved</button>
          <button className="btn btn-secondary" disabled={busy} onClick={() => void download()}>Recover as separate copy</button>
          <button className="btn btn-secondary" disabled={busy} onClick={discard}>
            {confirm ? 'Confirm discard private draft' : 'Discard private draft'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
