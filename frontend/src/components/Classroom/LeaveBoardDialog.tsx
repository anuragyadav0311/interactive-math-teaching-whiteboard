import { useEffect, useId, useRef } from 'react'

interface LeaveBoardDialogProps {
  open: boolean
  busy: boolean
  error: string
  noDraft:boolean
  onExport:()=>void
  onExplicitLeave:()=>void
  onStay: () => void
  onSaveAndLeave: () => void
  onLeaveWithoutSaving: () => void
}

export function LeaveBoardDialog({
  open,
  busy,
  error,
  noDraft,onExport,onExplicitLeave,
  onStay,
  onSaveAndLeave,
  onLeaveWithoutSaving,
}: LeaveBoardDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={dialogRef}
      className="classroom-dialog leave-board-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onStay()
      }}
      onClose={() => {
        if (!busy && open) onStay()
      }}
      onPointerDown={(event) => {
        if (event.target === dialogRef.current && !busy) onStay()
      }}
    >
      <div className="dialog-surface">
        <div className="dialog-header">
          <h1 id={titleId}>Leave with unsaved changes?</h1>
          <p className="muted-copy">
            Your latest board changes have not been confirmed by the server yet. Save first
            to keep the shared copy up to date, or stay on the board and try again.
          </p>
        </div>

        <div className="dialog-body">
          <p className="export-dialog-note">
            Leaving without saving first tries to keep a recovery draft for your account and this
            room for 24 hours. Other accounts cannot see it.
          </p>
          {error ? (
            <p className="export-dialog-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="dialog-actions">
          {noDraft && <><button type="button" className="btn btn-secondary" disabled={busy} onClick={onExport}>Download private copy</button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onExplicitLeave}>Leave without a draft</button></>}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onStay}
          >
            Stay on board
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onLeaveWithoutSaving}
          >
            {noDraft?'Retry keeping a draft':'Leave without saving'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={onSaveAndLeave}
          >
            {busy ? 'Saving…' : error ? 'Retry save and leave' : 'Save and leave'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
