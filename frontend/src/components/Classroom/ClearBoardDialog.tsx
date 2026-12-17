import { useEffect, useId, useRef, useState } from 'react'

export interface ClearBoardCounts {
  nativeElements: number
  equations: number
  graphs: number
  annotations: number
}

export interface ClearBoardDialogProps {
  open: boolean
  counts: ClearBoardCounts
  collaboratorCount: number
  canConfirm: boolean
  unavailableReason?: string | null
  onCancel: () => void
  onConfirm: () => Promise<void> | void
}

export function ClearBoardDialog({
  open,
  counts,
  collaboratorCount,
  canConfirm,
  unavailableReason = null,
  onCancel,
  onConfirm,
}: ClearBoardDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()
  const confirmId = useId()
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) dialog.showModal()
      setAcknowledged(false)
      setError(null)
      setBusy(false)
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  const handleConfirm = async () => {
    if (busy || !canConfirm || !acknowledged) return
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The board could not be cleared.')
    } finally {
      setBusy(false)
    }
  }

  const items: Array<[string, number]> = [
    ['Native drawings, shapes and highlights', counts.nativeElements],
    ['Equations', counts.equations],
    ['Graphs', counts.graphs],
    ['Graph annotations', counts.annotations],
  ]

  return (
    <dialog
      ref={dialogRef}
      className="classroom-dialog clear-board-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onCancel()
      }}
      onClose={() => {
        if (!busy && open) onCancel()
      }}
      onPointerDown={(event) => {
        if (event.target === dialogRef.current && !busy) onCancel()
      }}
    >
      <div className="dialog-surface">
        <div className="dialog-header">
          <h1 id={titleId}>Clear the board?</h1>
          <p className="muted-copy">
            This removes everything on the board for all {collaboratorCount} participant
            {collaboratorCount === 1 ? '' : 's'} in this room, including live collaborators.
            It cannot be undone from another participant&apos;s view.
          </p>
        </div>

        <div className="dialog-body">
          <ul className="clear-board-summary">
            {items.map(([label, count]) => (
              <li key={label}>
                <span>{label}</span>
                <strong>{count}</strong>
              </li>
            ))}
          </ul>

          <p className="export-dialog-note">
            Native elements, equations, graphs, durable annotations and highlight marks are
            cleared together. Your saved lesson copy changes only when you next save.
          </p>

          {unavailableReason ? (
            <p className="export-dialog-error" role="alert">
              {unavailableReason}
            </p>
          ) : null}

          <label className="clear-board-confirm" htmlFor={confirmId}>
            <input
              id={confirmId}
              type="checkbox"
              checked={acknowledged}
              disabled={busy || !canConfirm}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            <span>I understand this clears the complete board for everyone.</span>
          </label>

          {error ? (
            <p className="export-dialog-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy || !canConfirm || !acknowledged}
            onClick={() => void handleConfirm()}
          >
            {busy ? 'Clearing…' : 'Clear board'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
