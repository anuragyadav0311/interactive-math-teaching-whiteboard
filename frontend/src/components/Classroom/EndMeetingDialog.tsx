import { useEffect, useId, useRef, useState } from 'react'
import type { ClassroomRoom } from '../../types/classroom.ts'

interface EndMeetingDialogProps {
  room: ClassroomRoom | null
  open: boolean
  onClose: () => void
  onConfirmEnd: () => Promise<void>
}

export function EndMeetingDialog({
  room,
  open,
  onClose,
  onConfirmEnd,
}: EndMeetingDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [isEnding, setIsEnding] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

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
      setIsEnding(false)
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
    setIsEnding(true)
    try {
      await onConfirmEnd()
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to end the classroom meeting.',
      )
      setIsEnding(false)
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
          <h1 id={titleId}>End Classroom Meeting?</h1>
          <p className="muted-copy">
            Ending <strong>{room?.name ?? 'this classroom'}</strong> closes the live
            session for all participants and prevents new students from joining.
          </p>
        </div>

        {errorMessage ? (
          <p role="alert" className="error-banner">
            {errorMessage}
          </p>
        ) : null}

        <div className="dialog-footer-split">
          <form method="dialog">
            <button
              type="submit"
              value="cancel"
              className="btn btn-secondary"
              autoFocus
              disabled={isEnding}
            >
              Keep Open
            </button>
          </form>

          <button
            type="button"
            className="btn btn-danger"
            disabled={isEnding}
            onClick={() => void handleConfirm()}
          >
            {isEnding ? 'Ending…' : 'End Meeting'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
