import { useEffect, useId, useRef, useState } from 'react'
import { createRoomInvitation } from '../../services/rooms.ts'
import { buildInviteUrl } from '../../store/classroomStore.ts'
import type { ClassroomRoom } from '../../types/classroom.ts'

interface ShareRoomDialogProps {
  room: ClassroomRoom | null
  open: boolean
  onClose: () => void
}

export function ShareRoomDialog({ room, open, onClose }: ShareRoomDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const inputId = useId()
  const [copyStatus, setCopyStatus] = useState('')
  const [shareUrl, setShareUrl] = useState('')
  const [inviteError, setInviteError] = useState('')
  const [linkNotice, setLinkNotice] = useState('')

  /**
   * The link this dialog has already issued, kept for as long as it is mounted.
   *
   * Invitation tokens are only ever returned once, at creation time, and
   * creating one revokes every earlier link for the room. A host who closes
   * this dialog and opens it again - to copy the link a second time, or because
   * someone arrived late - must get the same link back, not a silent revocation
   * of the one the class is already holding.
   */
  const issuedLinkRef = useRef<{ roomId: string; token: string } | null>(null)

  useEffect(() => {
    if (!open || !room) return

    const issued = issuedLinkRef.current
    if (issued && issued.roomId === room.id) {
      setShareUrl(buildInviteUrl(issued.token))
      setLinkNotice('This is the link you already shared — it is still valid.')
      setInviteError('')
      return
    }

    let active = true
    createRoomInvitation(room.id)
      .then(({ token }) => {
        if (!active) return
        issuedLinkRef.current = { roomId: room.id, token }
        setShareUrl(buildInviteUrl(token))
        setLinkNotice(
          'A new link was created. If you shared an earlier link for this room, it no longer works — send this one instead.',
        )
        setInviteError('')
      })
      .catch(() => {
        if (!active) return
        setShareUrl('')
        setLinkNotice('')
        setInviteError(
          'Could not create an invitation. Sign in as the room owner and try again.',
        )
      })
    return () => {
      active = false
    }
  }, [open, room])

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
      setCopyStatus('')
      setShareUrl('')
      setInviteError('')
      onClose()
    }

    dialog.addEventListener('close', handleClose)

    // Fallback light dismiss when browser lacks native closedBy support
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

  const handleCopyLink = async () => {
    if (!shareUrl) return
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopyStatus('Invite link copied to clipboard.')
    } catch {
      setCopyStatus('Select and copy the link above.')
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
          <h1 id={titleId}>Share Room Invite</h1>
          <p className="muted-copy">
            {room
              ? `Students joining ${room.name} start in view-only mode until you grant write access.`
              : ''}
          </p>
        </div>

        <div className="dialog-body">
          <div className="share-code-box">
            <span className="share-code-label">Session</span>
            <strong className="share-code-value">{room?.name ?? ''}</strong>
            <p className="field-hint">
              The room code ({room?.roomCode ?? ''}) is only a label. Students join
              with the invitation link below, which is required and expires.
            </p>
          </div>

          {linkNotice ? (
            <p className="share-link-notice" role="status">
              {linkNotice}
            </p>
          ) : null}

          {inviteError ? (
            <p role="alert" className="error-banner">
              {inviteError}
            </p>
          ) : null}

          <div className="field-group">
            <label htmlFor={inputId}>Shareable invite URL</label>
            <div className="copy-input-row">
              <input
                id={inputId}
                type="text"
                readOnly
                value={shareUrl}
                className="field-input"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className="btn btn-primary"
                autoFocus
                onClick={() => void handleCopyLink()}
              >
                Copy Link
              </button>
            </div>
          </div>

          <p role="status" className="dialog-status-line">
            {copyStatus}
          </p>
        </div>

        <form method="dialog" className="dialog-footer">
          <button type="submit" value="close" className="btn btn-secondary">
            Done
          </button>
        </form>
      </div>
    </dialog>
  )
}
