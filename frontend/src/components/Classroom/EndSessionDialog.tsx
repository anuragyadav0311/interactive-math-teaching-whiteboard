import { useEffect, useId, useRef, useState } from 'react'
import type { ClassroomRoom } from '../../types/classroom.ts'

/** Marker the page attaches when the final save did not complete cleanly. */
export interface EndSessionFailure extends Error {
  endSessionKind?: 'unsaved' | 'other'
}

function isUnsavedFailure(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { endSessionKind?: unknown }).endSessionKind === 'unsaved'
  )
}

interface EndSessionDialogProps {
  room: ClassroomRoom | null
  open: boolean
  onClose: () => void
  /**
   * Prepare the end (freezes mutations), settle pending work, persist the final
   * authoritative state and confirm the close. Resolves only when the server has
   * confirmed the room is closed; any other outcome rejects.
   */
  onConfirmEnd: () => Promise<void>
  /** Undo a prepared end so the room accepts work again; then close the dialog. */
  onKeepOpen: () => Promise<void>
  /** Explicit destructive path: discard unsaved work and close the room. */
  onDiscardAndEnd: () => Promise<void>
}

export function EndSessionDialog({
  room,
  open,
  onClose,
  onConfirmEnd,
  onKeepOpen,
  onDiscardAndEnd,
}: EndSessionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [isEnding, setIsEnding] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [discardAvailable, setDiscardAvailable] = useState(false)
  const [discardArmed, setDiscardArmed] = useState(false)
  const keepOpenRef = useRef(onKeepOpen)
  const preparedRef = useRef(false)

  useEffect(() => { keepOpenRef.current = onKeepOpen }, [onKeepOpen])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open && room) {
      if (!dialog.open) {
        dialog.showModal()
      }
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open, room])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleClose = () => {
      dialog.returnValue = ''
      setErrorMessage('')
      setDiscardAvailable(false)
      setDiscardArmed(false)
      setIsEnding(false)
      // Closing after a prepared end that was never confirmed must reopen the
      // room, otherwise participants stay frozen forever.
      if (preparedRef.current) {
        preparedRef.current = false
        void keepOpenRef.current().catch(() => {})
      }
      onClose()
    }

    dialog.addEventListener('close', handleClose)

    let pressedOutside = false
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect()
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
    }

    const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype
    const onPointerDown = (event: PointerEvent) => {
      if (supportsClosedBy) return
      pressedOutside = isOutside(event)
    }
    const onPointerUp = (event: PointerEvent) => {
      if (supportsClosedBy) return
      if (pressedOutside && isOutside(event)) {
        dialog.close()
      }
      pressedOutside = false
    }

    dialog.addEventListener('pointerdown', onPointerDown)
    dialog.addEventListener('pointerup', onPointerUp)

    return () => {
      dialog.removeEventListener('close', handleClose)
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
    }
  }, [onClose])

  const handleConfirm = async () => {
    setErrorMessage('')
    setDiscardAvailable(false)
    setDiscardArmed(false)
    setIsEnding(true)
    // From here the server may freeze the room before the promise settles.
    preparedRef.current = true
    try {
      await onConfirmEnd()
      preparedRef.current = false
      setIsEnding(false)
    } catch (err) {
      preparedRef.current = true
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to end this session.',
      )
      setDiscardAvailable(isUnsavedFailure(err))
      setIsEnding(false)
    }
  }

  const handleDiscardAndEnd = async () => {
    if (!discardArmed) {
      setDiscardArmed(true)
      return
    }
    setErrorMessage('')
    setIsEnding(true)
    try {
      await onDiscardAndEnd()
      preparedRef.current = false
      setIsEnding(false)
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to end this session.',
      )
      setIsEnding(false)
    }
  }

  const handleKeepOpen = async () => {
    if (isEnding) return
    setErrorMessage('')
    try {
      await onKeepOpen()
    } finally {
      preparedRef.current = false
      dialogRef.current?.close()
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="classroom-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-surface">
        <div className="dialog-header">
          <h1 id={titleId}>End this session?</h1>
          <p className="muted-copy">
            Ending <strong>{room?.name ?? 'this room'}</strong> closes the live
            session for all participants and prevents new people from joining.
            Your saved board stays in Saved boards.
          </p>
        </div>

        {errorMessage ? (
          <div className="end-session-error" role="alert">
            <p className="error-banner">{errorMessage}</p>
            {discardAvailable ? (
              <div className="end-session-discard">
                {discardArmed ? (
                  <>
                    <p className="muted-copy">
                      This permanently discards changes the server has not accepted
                      and ends the session for everyone. It cannot be undone.
                    </p>
                    <div className="end-session-discard-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={isEnding}
                        onClick={() => setDiscardArmed(false)}
                      >
                        Keep editing
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={isEnding}
                        onClick={() => void handleDiscardAndEnd()}
                      >
                        {isEnding ? 'Ending…' : 'Discard and end session'}
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger-ghost"
                    disabled={isEnding}
                    onClick={() => setDiscardArmed(true)}
                  >
                    Discard unsaved changes…
                  </button>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="dialog-footer-split">
          <button
            type="button"
            className="btn btn-secondary"
            autoFocus
            disabled={isEnding}
            onClick={() => void handleKeepOpen()}
          >
            Keep Open
          </button>

          <button
            type="button"
            className="btn btn-danger"
            disabled={isEnding}
            onClick={() => void handleConfirm()}
          >
            {isEnding
              ? 'Ending…'
              : errorMessage
                ? 'Retry save and end'
                : 'End Session'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
