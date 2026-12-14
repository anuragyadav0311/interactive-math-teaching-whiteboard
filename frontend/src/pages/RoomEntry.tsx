import { useRef, useState, type FormEvent } from 'react'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import { navigateTo } from '../router/routes.ts'
import { ROUTE_PATHS } from '../router/routePaths.ts'
import { extractInviteToken } from '../store/classroomStore.ts'
import { parseDomainList } from '../store/joinPolicy.ts'
import { useClassroom } from '../store/useClassroom.ts'

export function RoomEntryPage({ mode, invite = '' }: { mode: 'create' | 'join'; invite?: string }) {
  const { authReady, currentUser, isAuthenticated, createRoom, joinRoom } = useClassroom()
  const creating = mode === 'create'
  const [value, setValue] = useState(invite)
  const [restrict, setRestrict] = useState(false)
  const [domains, setDomains] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const available = currentUser.emailVerificationAvailable === true
  const allowedDomains = parseDomainList(domains)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!authReady || submitting.current) return
    setError('')
    const cleaned = value.trim()
    if (creating && cleaned.length < 3) {
      setError('Enter a room name with at least 3 characters.')
      return
    }
    const token = creating ? '' : extractInviteToken(cleaned)
    if (!creating && !/^[A-Za-z0-9_-]{8,200}$/.test(token)) {
      setError('Paste the invitation link shared by the host.')
      return
    }
    if (!isAuthenticated) {
      const next = creating ? ROUTE_PATHS.create : `${ROUTE_PATHS.join}/${encodeURIComponent(token)}`
      navigateTo(`${ROUTE_PATHS.login}?next=${encodeURIComponent(next)}`)
      return
    }
    if (creating && restrict && allowedDomains.length === 0) {
      setError('Add at least one email domain.')
      return
    }

    submitting.current = true
    setBusy(true)
    try {
      const room = creating
        ? await createRoom({
          name: cleaned,
          joinDomainPolicy: restrict ? 'EMAIL_DOMAIN' : 'OPEN',
          allowedDomains: restrict ? allowedDomains : [],
        })
        : (await joinRoom({ roomCodeOrLink: token })).room
      navigateTo(`/classroom/${encodeURIComponent(room.roomCode)}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open the room. Try again.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage={creating ? 'create' : 'join'} />
      <main id="main-content" tabIndex={-1} className="page-main product-form-main">
        <section className="card surface-card product-form-card">
          <div className="card-header">
            <h1>{creating ? 'Create a room' : 'Join a room'}</h1>
            <p className="muted-copy">{creating
              ? 'Start a shared board. You can invite people once the room opens.'
              : 'Use the invitation link from your host. They’ll let you in when you arrive.'}</p>
          </div>
          {!authReady ? <p role="status" className="muted-copy">Loading your account…</p>
            : creating && !isAuthenticated ? <div className="product-actions">
              <RouterLink to={`${ROUTE_PATHS.login}?next=${encodeURIComponent(ROUTE_PATHS.create)}`} className="btn btn-primary">Sign in to create a room</RouterLink>
              <RouterLink to={`${ROUTE_PATHS.login}?mode=register&next=${encodeURIComponent(ROUTE_PATHS.create)}`} className="btn btn-secondary">Create an account</RouterLink>
            </div> : (
            <form className="stacked-form" onSubmit={(event) => void submit(event)}>
              <div className="field-group">
                <label htmlFor={creating ? 'room-title' : 'join-room-code'}>{creating ? 'Room name' : 'Invitation link'}</label>
                <input id={creating ? 'room-title' : 'join-room-code'} className="field-input"
                  required minLength={creating ? 3 : undefined} maxLength={creating ? 80 : 1000}
                  placeholder={creating ? 'e.g. Quadratic functions' : 'Paste invitation link'}
                  autoCapitalize={creating ? undefined : 'none'}
                  spellCheck={creating} value={value} onChange={(event) => setValue(event.target.value)} />
                {!creating && !isAuthenticated ? (
                  <p className="field-hint">You’ll join classroom after signing in — the host admits you when you arrive.</p>
                ) : null}
              </div>
              {creating ? (
                <fieldset className="field-group policy-fieldset">
                  <legend>Who can ask to join?</legend>
                  <label className="policy-option">
                    <input type="radio" name="joinPolicy" value="OPEN" checked={!restrict} onChange={() => setRestrict(false)} />
                    <span>Anyone with an invitation link</span>
                  </label>
                  <label className="policy-option">
                    <input type="radio" name="joinPolicy" value="EMAIL_DOMAIN" checked={restrict}
                      onChange={() => setRestrict(true)} disabled={!available} />
                    <span>People with a verified email at specific domains</span>
                  </label>
                  {!available ? <p className="field-hint">Email verification is unavailable here.</p> : null}
                  {restrict ? <div className="field-group">
                    <label htmlFor="room-domains">Allowed email domains</label>
                    <textarea id="room-domains" className="field-input" rows={2} required
                      placeholder="school.edu" aria-describedby="domains-hint"
                      value={domains} onChange={(event) => setDomains(event.target.value)} />
                    <p id="domains-hint" className="field-hint">Separate exact domains with commas or new lines.</p>
                  </div> : null}
                </fieldset>
              ) : null}
              {error ? <p className="error-banner" role="alert">{error}</p> : null}
              <div className="product-actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? (creating ? 'Creating…' : 'Joining…') : creating ? 'Create & Enter Room'
                    : isAuthenticated ? 'Join Room' : 'Continue to sign in'}
                </button>
                <RouterLink to={isAuthenticated ? ROUTE_PATHS.dashboard : ROUTE_PATHS.home} className="btn btn-ghost">Cancel</RouterLink>
              </div>
            </form>
          )}
        </section>
      </main>
    </div>
  )
}
