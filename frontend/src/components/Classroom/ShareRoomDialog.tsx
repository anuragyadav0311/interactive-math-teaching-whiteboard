import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { API_BASE_URL } from '../../services/api.ts'
import {
  createRoomInvitation,
  fetchCurrentRoomInvitation,
  fetchRoomInvitationStatus,
  revokeRoomInvitations,
  type InvitationStatus,
  type IssuedInvitation,
} from '../../services/rooms.ts'
import { buildInviteUrl, inviteOriginNotice } from '../../store/classroomStore.ts'
import type { ClassroomRoom } from '../../types/classroom.ts'

interface ShareRoomDialogProps {
  room: ClassroomRoom | null
  open: boolean
  onClose: () => void
}

export function ShareRoomDialog({ room, open, onClose }: ShareRoomDialogProps) {
  const [links] = useState(() => new Map<string, IssuedInvitation>())
  const [changes] = useState(() => new Map<string, Promise<void>>())

  return open && room ? (
    <InvitationDialog key={room.id} room={room} onClose={onClose}
      links={links} changes={changes} />
  ) : null
}

function versionOf(status: InvitationStatus) {
  if (!status.invitation_id) return 'none'
  return status.revoked_at ? `revoked-${status.invitation_id}` : status.invitation_id
}

function isCurrent(status: InvitationStatus, issued?: IssuedInvitation) {
  return status.active && status.invitation_id === issued?.invitation_id &&
    Boolean(status.expires_at && Date.parse(status.expires_at) > Date.now())
}

function formatInvitationDate(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

type Action = 'create' | 'replace' | 'revoke'

function InvitationDialog({
  room, onClose, links, changes,
}: {
  room: ClassroomRoom
  onClose: () => void
  links: Map<string, IssuedInvitation>
  changes: Map<string, Promise<void>>
}) {
  const roomId = room.id
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const mounted = useRef(false)
  const inFlight = useRef(false)
  const generation = useRef(0)
  const titleId = useId()
  const inputId = useId()
  const [status, setStatus] = useState<InvitationStatus | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmation, setConfirmation] = useState<{ action: Action; version: string } | null>(null)
  const [reload, setReload] = useState(0)
  const [now, setNow] = useState(Date.now)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    mounted.current = true
    dialog?.showModal()
    return () => {
      mounted.current = false
      dialog?.close()
    }
  }, [])

  useEffect(() => {
    let active = true
    let reading = false
    const read = async () => {
      if (reading || inFlight.current) return
      reading = true
      const revision = generation.current
      const current = () => active && generation.current === revision
      try {
        await changes.get(roomId)?.catch(() => {})
        if (!current()) return
        const next = await fetchRoomInvitationStatus(roomId)
        if (!current()) return
        if (next.active && next.retrievable && !isCurrent(next, links.get(roomId))) {
          const currentLink = await fetchCurrentRoomInvitation(roomId)
          if (!current()) return
          if (isCurrent(next, currentLink)) links.set(roomId, currentLink)
          else links.delete(roomId)
        } else if (!isCurrent(next, links.get(roomId))) {
          links.delete(roomId)
        }
        setNow(Date.now())
        setStatus(next)
        setError('')
      } catch {
        if (!current()) return
        setStatus(null)
        setError('Could not check the invitation. Try again.')
      } finally {
        reading = false
        if (current()) setBusy(false)
      }
    }
    // The first read starts after Strict Mode has finished replaying effects.
    queueMicrotask(() => { if (active) void read() })
    window.addEventListener('focus', read)
    const poll = window.setInterval(read, 10_000)
    return () => {
      active = false
      window.removeEventListener('focus', read)
      window.clearInterval(poll)
    }
  }, [roomId, links, changes, reload])

  const issued = links.get(roomId)
  const live = Boolean(room.active && status?.active && status.expires_at &&
    Date.parse(status.expires_at) > now)
  useEffect(() => {
    if (!live || !status?.expires_at) return
    const delay = Math.max(0, Date.parse(status.expires_at) - Date.now())
    const timer = window.setTimeout(() => setNow(Date.now()),
      Math.min(delay, 2_147_483_647))
    return () => window.clearTimeout(timer)
  }, [live, status?.expires_at, now])

  const link = live && issued && status?.invitation_id === issued.invitation_id
    ? buildInviteUrl(issued.token)
    : ''
  const originNotice = inviteOriginNotice(new URL(buildInviteUrl(''), window.location.origin).origin, API_BASE_URL)
  const currentConfirmation = status && confirmation?.version === versionOf(status) ? confirmation : null

  const manage = async (action: Action) => {
    if (!room.active || !status?.room_active || busy || inFlight.current || changes.has(roomId)) return
    const version = versionOf(status)
    if (action !== 'create' && currentConfirmation?.action !== action) {
      setConfirmation({ action, version })
      return
    }
    inFlight.current = true
    generation.current += 1
    setBusy(true)
    setConfirmation(null)
    setNotice('')
    setError('')
    const change = (async () => {
      if (action === 'revoke') {
        await revokeRoomInvitations(roomId, version)
        links.delete(roomId)
      } else {
        links.set(roomId, await createRoomInvitation(roomId, version))
      }
    })()
    changes.set(roomId, change)
    let failure = ''
    try {
      await change
    } catch (cause) {
      failure = cause instanceof Error ? cause.message : 'Could not change the link.'
    } finally {
      changes.delete(roomId)
    }
    if (!mounted.current) return
    try {
      const next = await fetchRoomInvitationStatus(roomId)
      if (!mounted.current) return
      if (!isCurrent(next, links.get(roomId))) links.delete(roomId)
      setNow(Date.now())
      setStatus(next)
      setError(failure)
    } catch {
      if (!mounted.current) return
      setStatus(null)
      setError('Could not confirm the link status. Check it before trying again.')
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const copy = async () => {
    if (!link || !issued || busy || inFlight.current) return
    inFlight.current = true
    generation.current += 1
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await fetchRoomInvitationStatus(roomId)
      if (!mounted.current) return
      setNow(Date.now())
      setStatus(next)
      if (!isCurrent(next, issued)) {
        links.delete(roomId)
        setNotice('The link changed or expired.')
        return
      }
      try {
        await navigator.clipboard.writeText(link)
        if (mounted.current) setNotice('Link copied.')
      } catch {
        if (mounted.current) setNotice('Copy the selected link using your device’s copy command.')
        // controls are enabled again by the end of the request
        requestAnimationFrame(() => {
          inputRef.current?.focus()
          inputRef.current?.select()
        })
      }
    } catch {
      if (!mounted.current) return
      setStatus(null)
      setError('Could not verify that this link still works. Try again.')
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const ended = !room.active || status?.room_active === false
  const linkStatus = ended ? 'Room ended' : live ? 'Active' : status?.revoked_at ? 'Revoked'
    : status?.invitation_id ? 'Expired' : status ? 'No link yet' : 'Checking link…'
  const managementAction = live ? 'replace' : 'create'

  return (
    <dialog ref={dialogRef} className="classroom-dialog invite-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="dialog-surface">
        <div className="dialog-header">
          <h2 id={titleId}>Invite participants</h2>
          <p className="muted-copy invite-room-name">{room.name} · {room.roomCode}</p>
        </div>
        <div className="dialog-body">
          <div className="invite-status" aria-live="polite">
            <strong className={live ? 'room-status-pill' : 'room-status-pill room-status-ended'}>
              {!status && error ? 'Status unavailable' : linkStatus}
            </strong>
            {status?.revoked_at ? <span className="muted-copy">
              Revoked {formatInvitationDate(status.revoked_at)}
            </span> : null}
            {status?.expires_at ? <span className="muted-copy">
              {live ? 'Expires' : 'Expiry'} {formatInvitationDate(status.expires_at)}
            </span> : null}
          </div>
          {link ? (
            <div className="field-group">
              <label htmlFor={inputId}>Invitation link</label>
              <div className="copy-input-row">
                <textarea ref={inputRef} id={inputId} value={link} rows={2} readOnly className="field-input"
                  onFocus={(event) => event.currentTarget.select()} />
                <button type="button" className="btn btn-primary" disabled={busy}
                  onClick={() => void copy()}>Copy link</button>
              </div>
            </div>
          ) : live ? <p className="muted-copy">
            {status?.retrievable === false
              ? 'This older link still works until it expires, but its address cannot be shown again. Replace it to get a reusable link.'
              : 'Loading the current link…'}
          </p> : null}
          {originNotice && !ended ? <p className="product-inline-note">{originNotice}</p> : null}
          <p className="muted-copy">
            Participants wait for the host to let them in. The room’s email restrictions still apply.
          </p>
          {error ? <p className="error-banner" role="alert">{error}</p> : null}
          {notice ? <p className="muted-copy" role="status">{notice}</p> : null}
          {currentConfirmation ? (
            <div className="invite-confirmation" role="group" aria-label="Confirm link change">
              <p>{currentConfirmation.action === 'revoke'
                ? 'Revoke this link? People who already joined keep their access.'
                : 'Regenerate the link? Older invitation links will stop working.'}</p>
              <div className="form-actions">
                <button type="button" className="btn btn-danger-soft" disabled={busy}
                  onClick={() => void manage(currentConfirmation.action)}>
                  {currentConfirmation.action === 'revoke' ? 'Confirm revoke' : 'Confirm regeneration'}
                </button>
                <button type="button" className="btn btn-secondary"
                  onClick={() => setConfirmation(null)}>Cancel</button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="dialog-footer">
          {status && !ended && !currentConfirmation ? <>
            <button type="button" className={live ? 'btn btn-secondary' : 'btn btn-primary'}
              disabled={busy} onClick={() => void manage(managementAction)}>
              {live ? 'Regenerate link' : 'Create link'}
            </button>
            {live ? <button type="button" className="btn btn-ghost" disabled={busy}
              onClick={() => void manage('revoke')}>Revoke link</button> : null}
          </> : null}
          {!status && error ? <button type="button" className="btn btn-secondary" disabled={busy}
            onClick={() => { setBusy(true); setError(''); setReload((value) => value + 1) }}>Retry</button> : null}
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>Done</button>
        </div>
      </div>
    </dialog>
  )
}
