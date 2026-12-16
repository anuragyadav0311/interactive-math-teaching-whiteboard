import { useRef, useState, type FormEvent } from 'react'
import { ProductHero } from '../components/ProductHero.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import { navigateTo } from '../router/routes.ts'
import { ROUTE_PATHS } from '../router/routePaths.ts'
import { ApiError } from '../services/api.ts'
import { extractInviteToken, isRoomReferenceNotInvitation } from '../store/classroomStore.ts'
import { parseDomainList } from '../store/joinPolicy.ts'
import { useClassroom } from '../store/useClassroom.ts'

export function RoomEntryPage({ mode, invite = '' }: { mode: 'create' | 'join'; invite?: string }) {
  const { authReady, currentUser, isAuthenticated, createRoom, joinRoom, loginAccount } = useClassroom()
  const creating = mode === 'create'
  const [value, setValue] = useState(invite)
  const [restrict, setRestrict] = useState(false)
  const [domains, setDomains] = useState('')
  const [error, setError] = useState('')
  const [errorKind, setErrorKind] = useState<
    '' | 'network' | 'invitation' | 'session' | 'ended' | 'validation'
  >('')
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const submitting = useRef(false)
  const available = currentUser.emailVerificationAvailable === true
  const allowedDomains = parseDomainList(domains)
  // A guest who opens /create gets the product's own introduction and a way in
  // on the same page, instead of a card that only links somewhere else.
  const guestCreate = creating && authReady && !isAuthenticated

  /**
   * A guest does not have to leave the create page: signing in here is enough,
   * and the room form is then the same form a signed-in teacher sees.
   */
  const signInFirst = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (authBusy) return
    setAuthError('')
    setAuthBusy(true)
    try {
      await loginAccount({ email, password })
      navigateTo(ROUTE_PATHS.create)
    } catch (cause) {
      setAuthError(cause instanceof Error ? cause.message : 'Could not sign in. Check your details and try again.')
    } finally {
      setAuthBusy(false)
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!authReady || submitting.current) return
    setError('')
    setErrorKind('')
    const cleaned = value.trim()
    if (creating && cleaned.length < 3) {
      setError('Enter a room name with at least 3 characters.')
      setErrorKind('validation')
      return
    }
    if (!creating && isRoomReferenceNotInvitation(cleaned)) {
      setError('That is a room code or room address, not an invitation. Open the host’s invitation link instead.')
      setErrorKind('invitation')
      return
    }
    const token = creating ? '' : extractInviteToken(cleaned)
    if (!creating && !/^[A-Za-z0-9_-]{8,200}$/.test(token)) {
      setError('Paste the invitation link shared by the host.')
      setErrorKind('invitation')
      return
    }
    if (!isAuthenticated) {
      const next = creating ? ROUTE_PATHS.create : `${ROUTE_PATHS.join}/${encodeURIComponent(token)}`
      navigateTo(`${ROUTE_PATHS.login}?next=${encodeURIComponent(next)}`)
      return
    }
    if (creating && restrict && allowedDomains.length === 0) {
      setError('Add at least one email domain.')
      setErrorKind('validation')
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
      if (cause instanceof ApiError) {
        if (cause.status === 0) {
          setErrorKind('network')
          setError('Could not reach the classroom server. Check your connection and try again.')
        } else if (cause.status === 401) {
          setErrorKind('session')
          setError('Your session expired. Sign in again to continue.')
        } else if (cause.status === 404 && !creating) {
          setErrorKind('invitation')
          setError('This invitation link is invalid or has expired. Ask the host for a current link.')
        } else if (cause.status === 409 && !creating) {
          setErrorKind('ended')
          setError(cause.message)
        } else {
          setError(cause.message || 'Could not open the room. Try again.')
        }
      } else {
        setError(cause instanceof Error ? cause.message : 'Could not open the room. Try again.')
      }
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage={creating ? 'create' : 'join'} />
      <main id="main-content" tabIndex={-1}
        className={guestCreate ? 'page-main create-entry-main' : 'page-main product-form-main'}>
        {guestCreate ? <ProductHero headingLevel={2} /> : null}
        <section className="card surface-card product-form-card">
          <div className="card-header">
            <h1>{creating ? 'Create a room' : 'Join a room'}</h1>
            <p className="muted-copy">{creating
              ? 'Start a shared board. You can invite people once the room opens.'
              : 'Use the invitation link from your host. They’ll let you in when you arrive.'}</p>
          </div>
          {!authReady ? <p role="status" className="muted-copy">Loading your account…</p>
            : guestCreate ? (
              <form className="stacked-form" noValidate={false} onSubmit={(event) => void signInFirst(event)}>
                <div className="field-group">
                  <label htmlFor="create-email">Email</label>
                  <input id="create-email" className="field-input" type="email" autoComplete="username"
                    required value={email} onChange={(event) => setEmail(event.target.value)} />
                </div>
                <div className="field-group">
                  <label htmlFor="create-password">Password</label>
                  <input id="create-password" className="field-input" type="password" autoComplete="current-password"
                    required value={password} onChange={(event) => setPassword(event.target.value)} />
                </div>
                {authError ? <p className="error-banner" role="alert">{authError}</p> : null}
                <div className="product-actions">
                  <button type="submit" className="btn btn-primary" disabled={authBusy}>
                    {authBusy ? 'Signing in…' : 'Sign in and create'}
                  </button>
                  <RouterLink to={`${ROUTE_PATHS.login}?mode=register&next=${encodeURIComponent(ROUTE_PATHS.create)}`}
                    className="btn btn-secondary">Create an account</RouterLink>
                </div>
                <p className="field-hint">Your room opens as soon as you’re signed in.</p>
              </form>
            ) : (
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
              {error ? (
                <p className="error-banner" role="alert" data-error-kind={errorKind || undefined}>
                  {error}
                </p>
              ) : null}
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
