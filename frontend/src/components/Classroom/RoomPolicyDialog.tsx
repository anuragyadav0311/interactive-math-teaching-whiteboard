import { useEffect, useId, useRef, useState } from 'react'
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
}

/**
 * Who may join, editable after the room exists.
 *
 * Two things this deliberately does not do. It does not eject anyone: the
 * people already in the room were admitted under the rule that applied then, and
 * ending someone's session because a setting changed is a worse outcome than the
 * mismatch it would fix. And it does not pretend: if the server cannot confirm
 * an address, the restriction is offered as unavailable rather than stored and
 * silently ignored.
 */
export function RoomPolicyDialog({ room, open, onClose }: RoomPolicyDialogProps) {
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

  useEffect(() => {
    if (!open || !room) return
    let active = true
    // Feedback is cleared when the dialog closes, not here: setting state
    // synchronously inside an effect starts a render for a value the render
    // already knows is stale.
    fetchRoomPolicy(room.id)
      .then((loaded) => {
        if (!active) return
        setPolicy(loaded)
        setChoice(loaded.joinDomainPolicy)
        setDomainInput(loaded.allowedDomains.join('\n'))
        setError('')
        setStatus('')
      })
      .catch(() => {
        if (!active) return
        // Fall back to what the room record already says, so the dialog is still
        // usable if the policy endpoint is unreachable.
        setPolicy({
          joinDomainPolicy: room.joinDomainPolicy,
          allowedDomains: room.allowedDomains,
          enforcementAvailable: true,
          admittedOutsidePolicy: 0,
        })
        setChoice(room.joinDomainPolicy)
        setDomainInput(room.allowedDomains.join('\n'))
      })
    return () => {
      active = false
    }
  }, [open, room])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && room) {
      if (!dialog.open) dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open, room])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const handleClose = () => {
      dialog.returnValue = ''
      setStatus('')
      setError('')
      onClose()
    }
    dialog.addEventListener('close', handleClose)
    return () => dialog.removeEventListener('close', handleClose)
  }, [onClose])

  const parsedDomains = parseDomainList(domainInput)
  const enforcementAvailable = policy?.enforcementAvailable ?? false
  const incomplete = choice === 'EMAIL_DOMAIN' && parsedDomains.length === 0

  const save = async () => {
    if (!room) return
    setSaving(true)
    setError('')
    setStatus('')
    try {
      const updated = await updateRoomPolicy(room.id, {
        joinDomainPolicy: choice,
        allowedDomains: choice === 'EMAIL_DOMAIN' ? parsedDomains : [],
      })
      setPolicy(updated)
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
      setSaving(false)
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
          <h1 id={titleId}>Who can join this room</h1>
          <p className="muted-copy">
            {room
              ? `${room.name} currently: ${describeJoinPolicy(
                  policy?.joinDomainPolicy ?? room.joinDomainPolicy,
                  policy?.allowedDomains ?? room.allowedDomains,
                ).toLowerCase()}.`
              : ''}
          </p>
        </div>

        <div className="dialog-body">
          <fieldset className="field-group policy-fieldset">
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
                  No email confirmation needed. You still admit each person from the
                  roster.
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
                  Confirming an address proves the person can read mail there. It does
                  not prove they are enrolled anywhere.
                </span>
              </span>
            </label>
            {!enforcementAvailable ? (
              <p className="field-hint">
                This server cannot confirm email addresses, so a domain restriction
                could not be enforced and is unavailable here.
              </p>
            ) : null}
          </fieldset>

          {choice === 'EMAIL_DOMAIN' && enforcementAvailable ? (
            <div className="field-group">
              <label htmlFor={domainsId}>Allowed email domains</label>
              <span id={domainsHintId} className="field-hint">
                One per line or comma-separated. An address must end in one of these
                exactly.
              </span>
              <textarea
                id={domainsId}
                rows={3}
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
            disabled={saving || incomplete || !enforcementAvailable && choice === 'EMAIL_DOMAIN'}
          >
            {saving ? 'Saving…' : 'Save policy'}
          </button>
          <form method="dialog">
            <button type="submit" value="close" className="btn btn-secondary">
              Done
            </button>
          </form>
        </div>
      </div>
    </dialog>
  )
}
