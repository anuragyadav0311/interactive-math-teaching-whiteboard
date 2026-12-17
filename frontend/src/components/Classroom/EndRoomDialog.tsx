import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ApiError } from '../../services/api.ts'
import { endRoomSafely } from '../../services/rooms.ts'
import type { ClassroomRoom } from '../../types/classroom.ts'

interface EndRoomDialogProps {
  room: ClassroomRoom | null
  open: boolean
  onClose: () => void
  onEnded: (room: ClassroomRoom) => void
}

export function EndRoomDialog({ room, open, onClose, onEnded }: EndRoomDialogProps) {
  return open && room ? <EndSessionDialogBody key={room.id} room={room} onClose={onClose} onEnded={onEnded} /> : null
}

function EndSessionDialogBody({ room, onClose, onEnded }: {
  room: ClassroomRoom
  onClose: () => void
  onEnded: (room: ClassroomRoom) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unsaved, setUnsaved] = useState(false)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])

  const finish = async (discardUnsaved: boolean) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await endRoomSafely(room.id, { discardUnsaved })
      if (result.outcome === 'unsaved') {
        setUnsaved(true)
        return
      }
      onEnded(result.room)
    } catch (cause) {
      setError(cause instanceof ApiError
        ? cause.message
        : 'Could not end the session. Check your connection and try again.')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const close = () => { if (!busyRef.current) onClose() }

  return (
    <dialog
      ref={dialogRef}
      className="classroom-dialog room-confirm-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}
    >
      <div className="dialog-surface">
        <div className="dialog-header">
          <h1 id={titleId}>End session?</h1>
          <p className="muted-copy invite-room-name">{room.name} · {room.roomCode}</p>
          <p className="muted-copy">
            Everyone in the room is disconnected and the room stops accepting work.
            The saved board stays in Saved boards.
          </p>
        </div>
        <div className="dialog-body">
          {unsaved ? (
            <div className="dialog-notice dialog-notice-warning" role="alert">
              <p><strong>Unsaved board changes may be lost.</strong></p>
              <p className="muted-copy">
                This room has a saved board. Ending from the dashboard keeps that last saved
                board; any changes made after the last save are discarded.
              </p>
            </div>
          ) : null}
          {error ? <p role="alert" className="error-banner">{error}</p> : null}
        </div>
        <div className="dialog-footer">
          {unsaved ? (
            <>
              <button type="button" className="btn btn-danger" disabled={busy}
                onClick={() => void finish(true)}>
                {busy ? 'Ending…' : 'End and keep last saved board'}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>
                Keep session open
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-primary" disabled={busy}
                onClick={() => void finish(false)}>
                {busy ? 'Ending…' : 'End session'}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy}
                onClick={close}>Cancel</button>
            </>
          )}
        </div>
      </div>
    </dialog>
  )
}
