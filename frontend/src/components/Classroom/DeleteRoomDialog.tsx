import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ApiError } from '../../services/api.ts'
import { deleteBackendRoom, endRoomSafely } from '../../services/rooms.ts'
import type { ClassroomRoom } from '../../types/classroom.ts'

interface DeleteRoomDialogProps {
  room: ClassroomRoom | null
  open: boolean
  onClose: () => void
  onDeleted: (room: ClassroomRoom, alreadyGone?: boolean) => void
  onRefresh: () => void
}

export function DeleteRoomDialog({ room, open, onClose, onDeleted, onRefresh }: DeleteRoomDialogProps) {
  return open && room
    ? <DeleteRoomDialogBody key={room.id} room={room} onClose={onClose}
        onDeleted={onDeleted} onRefresh={onRefresh} />
    : null
}

function DeleteRoomDialogBody({ room, onClose, onDeleted, onRefresh }: {
  room: ClassroomRoom
  onClose: () => void
  onDeleted: (room: ClassroomRoom, alreadyGone?: boolean) => void
  onRefresh: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const understandId = useId()
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [understood, setUnderstood] = useState(false)
  const [unsaved, setUnsaved] = useState(false)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])

  const remove = async (discardUnsaved: boolean) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      if (room.active) {
        const result = await endRoomSafely(room.id, { discardUnsaved })
        if (result.outcome === 'unsaved') {
          setUnsaved(true)
          return
        }
      }
      await deleteBackendRoom(room.id)
      onDeleted(room)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        onDeleted(room, true)
        return
      }
      onRefresh()
      setError(cause instanceof ApiError
        ? cause.message
        : 'Could not delete the room. Check your connection and try again.')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const close = () => { if (!busyRef.current) onClose() }

  return (
    <dialog
      ref={dialogRef}
      className="classroom-dialog room-confirm-dialog room-delete-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}
    >
      <div className="dialog-surface">
        <div className="dialog-header">
          <h1 id={titleId}>Delete this room permanently?</h1>
          <p className="muted-copy invite-room-name">{room.name} · {room.roomCode}</p>
        </div>
        <div className="dialog-body">
          <p>
            Deleting <strong>{room.name}</strong> permanently removes the room, its saved
            lesson and any stored image files. This cannot be undone.
          </p>
          {room.active ? (
            <div className="dialog-notice dialog-notice-warning">
              <p><strong>This session is still open.</strong></p>
              <p className="muted-copy">
                Deleting first ends the session for everyone, then removes the room and its
                saved board. To keep the board, end the session instead and come back later.
              </p>
            </div>
          ) : (
            <p className="muted-copy">
              Ending a session keeps the saved board. Only Delete permanently removes it.
            </p>
          )}
          {unsaved ? (
            <div className="dialog-notice dialog-notice-warning" role="alert">
              <p><strong>Unsaved board changes may be lost.</strong></p>
              <p className="muted-copy">
                The room has a saved board. Continuing keeps that last saved board for a moment
                before everything is deleted; changes made after the last save are discarded.
              </p>
            </div>
          ) : null}
          {!unsaved ? (
            <label className="confirm-check" htmlFor={understandId}>
              <input
                id={understandId}
                type="checkbox"
                checked={understood}
                disabled={busy}
                onChange={(event) => setUnderstood(event.target.checked)}
              />
              <span>I understand the room, its saved lesson and stored image files will be deleted.</span>
            </label>
          ) : null}
          {error ? <p role="alert" className="error-banner">{error}</p> : null}
        </div>
        <div className="dialog-footer">
          {unsaved ? (
            <>
              <button type="button" className="btn btn-danger" disabled={busy}
                onClick={() => void remove(true)}>
                {busy ? 'Deleting…' : 'Discard unsaved changes and delete'}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>
                Keep room
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-danger"
                disabled={busy || !understood} onClick={() => void remove(false)}>
                {busy ? 'Deleting…' : 'Delete permanently'}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>
                Cancel
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  )
}
