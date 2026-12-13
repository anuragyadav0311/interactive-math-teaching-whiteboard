import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  fetchRoomPolicy,
  updateRoomPolicy,
  type RoomPolicy,
} from '../../services/rooms.ts'
import { describeJoinPolicy, parseDomainList } from '../../store/joinPolicy.ts'
import type { ClassroomRoom, JoinDomainPolicy } from '../../types/classroom.ts'

interface RoomPolicyDialogProps {
  room: ClassroomRoom | null
  open: boolean
  onClose: () => void
  onSaved: () => void
}

export function RoomPolicyDialog({ room, open, onClose, onSaved }: RoomPolicyDialogProps) {
  return open && room ? <PolicyDialog key={room.id} room={room} onClose={onClose} onSaved={onSaved} /> : null
}

function PolicyDialog({ room, onClose, onSaved }: {
  room: ClassroomRoom
  onClose: () => void
  onSaved: () => void
}) {
  const roomId = room.id
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const domainsId = useId()
  const domainsHintId = useId()

  const [policy, setPolicy] = useState<RoomPolicy | null>(null)
  const [choice, setChoice] = useState<JoinDomainPolicy>('OPEN')
  const [domainInput, setDomainInput] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)

  const [reload, setReload] = useState(0)
  const savingRef = useRef(false)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  useEffect(() => {
    let active = true
    fetchRoomPolicy(roomId)
      .then((loaded) => {
        if (!active) return
        setPolicy(loaded)
        setChoice(loaded.joinDomainPolicy)
        setDomainInput(loaded.allowedDomains.join('\n'))
        setError('')
      })
      .catch(() => {
        if (active) setError('Could not load room access settings.')
      })
    return () => { active = false }
  }, [roomId, reload])

  const parsedDomains = parseDomainList(domainInput)
  const enforcementAvailable = policy?.enforcementAvailable ?? false
  const incomplete = choice === 'EMAIL_DOMAIN' && parsedDomains.length === 0

  const save = async () => {
    if (!policy || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError('')
    setStatus('')
    try {
      const updated = await updateRoomPolicy(roomId, {
        joinDomainPolicy: choice,
        allowedDomains: choice === 'EMAIL_DOMAIN' ? parsedDomains : [],
      })
      setPolicy(updated)
      onSaved()
      setStatus(
        updated.admittedOutsidePolicy > 0
          ? `Saved. ${updated.admittedOutsidePolicy} ${
              updated.admittedOutsidePolicy === 1 ? 'person' : 'people'
            } already in the room would not match this rule; they keep their access until you remove them.`
          : 'Saved.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the join policy.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="classroom-dialog product-policy-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="dialog-surface">
        <div className="dialog-header">
          <h1 id={titleId}>Who can join this room</h1>
          <p className="muted-copy invite-room-name">{room.name} · {room.roomCode}</p>
          {policy ? <p className="muted-copy">{describeJoinPolicy(policy.joinDomainPolicy, policy.allowedDomains)}.</p> : null}
        </div>

        <div className="dialog-body">
          {!policy && !error ? <p role="status" className="muted-copy">Loading room access…</p> : null}
          {policy ? <fieldset className="field-group policy-fieldset" disabled={saving}>
            <legend className="visually-hidden">Join policy</legend>
            <label className="policy-option">
              <input
                type="radio"
                name="policyChoice"
                value="OPEN"
                checked={choice === 'OPEN'}
                onChange={() => setChoice('OPEN')}
              />
              <span>
                <strong>Anyone with an invite link</strong>
                <span className="field-hint">
                  You still admit each participant from the roster.
                </span>
              </span>
            </label>
            <label className="policy-option">
              <input
                type="radio"
                name="policyChoice"
                value="EMAIL_DOMAIN"
                checked={choice === 'EMAIL_DOMAIN'}
                disabled={!enforcementAvailable}
                onChange={() => setChoice('EMAIL_DOMAIN')}
              />
              <span>
                <strong>Only verified addresses at chosen domains</strong>
                <span className="field-hint">
                  Participants need a verified email from one of the allowed domains.
                </span>
              </span>
            </label>
            {!enforcementAvailable ? (
              <p className="field-hint">
                Email verification is unavailable here.
              </p>
            ) : null}
          </fieldset> : null}

          {choice === 'EMAIL_DOMAIN' && enforcementAvailable ? (
            <div className="field-group">
              <label htmlFor={domainsId}>Allowed email domains</label>
              <span id={domainsHintId} className="field-hint">
                Separate exact domains with commas or new lines.
              </span>
              <textarea
                id={domainsId}
                rows={2}
                disabled={saving}
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                aria-describedby={domainsHintId}
                className="field-input"
                placeholder="mathclass.edu"
              />
              {parsedDomains.length > 0 ? (
                <p className="field-hint">Will allow: {parsedDomains.join(', ')}</p>
              ) : (
                <p className="field-hint">Add at least one domain.</p>
              )}
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="error-banner">
              {error}
            </p>
          ) : null}
          <p role="status" className="dialog-status-line">
            {status}
          </p>
        </div>

        <div className="dialog-footer">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void save()}
            disabled={!policy || saving || incomplete || (!enforcementAvailable && choice === 'EMAIL_DOMAIN')}
          >
            {saving ? 'Saving…' : 'Save policy'}
          </button>
          {!policy && error ? <button type="button" className="btn btn-secondary"
            onClick={() => { setError(''); setReload((value) => value + 1) }}>Retry</button> : null}
          <button type="button" className="btn btn-secondary" onClick={onClose}>Done</button>
        </div>
      </div>
    </dialog>
  )
}
