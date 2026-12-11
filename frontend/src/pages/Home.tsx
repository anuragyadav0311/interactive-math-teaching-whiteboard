import { useState, type FormEvent } from 'react'
import { RoomCard } from '../components/Classroom/RoomCard.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { useAccessibleForm } from '../hooks/useAccessibleForm.ts'
import { RouterLink } from '../router/Link.tsx'
import { navigateTo } from '../router/routes.ts'
import { extractInviteToken } from '../store/classroomStore.ts'
import { parseDomainList } from '../store/joinPolicy.ts'
import type { JoinDomainPolicy } from '../types/classroom.ts'
import { useClassroom } from '../store/useClassroom.ts'
import { Icon } from '../components/ui/Icon.tsx'

interface HomePageProps {
  prefillJoinCode?: string
  isJoinLanding?: boolean
}

export function HomePage({ prefillJoinCode = '', isJoinLanding = false }: HomePageProps) {
  const { currentUser, isAuthenticated, rooms, createRoom, joinRoom } = useClassroom()

  const [roomTitle, setRoomTitle] = useState('')
  const [joinCodeInput, setJoinCodeInput] = useState(prefillJoinCode)
  const [joinName, setJoinName] = useState(currentUser.name)
  const [createError, setCreateError] = useState('')
  const [joinError, setJoinError] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  // ``OPEN`` is the default: a room is for whoever the host invites, and
  // verification is never required to use the product.
  const [joinPolicy, setJoinPolicy] = useState<JoinDomainPolicy>('OPEN')
  const [domainInput, setDomainInput] = useState('')
  const parsedDomains = parseDomainList(domainInput)
  const restrictionPossible = currentUser.emailVerificationAvailable === true
  const restrictionIncomplete = joinPolicy === 'EMAIL_DOMAIN' && parsedDomains.length === 0
  const [isJoining, setIsJoining] = useState(false)
  const [shareRoomCode, setShareRoomCode] = useState<string | null>(null)

  const selectedShareRoom = rooms.find((r) => r.roomCode === shareRoomCode) ?? null

  const createForm = useAccessibleForm()
  const joinForm = useAccessibleForm()

  const titleProps = createForm.getFieldProps(
    'roomTitle',
    'create-title-hint',
    'create-title-error',
  )
  const joinCodeProps = joinForm.getFieldProps(
    'roomCode',
    'join-code-hint',
    'join-code-error',
  )
  const joinNameProps = joinForm.getFieldProps(
    'joinDisplayName',
    'join-name-hint',
    'join-name-error',
  )

  const handleCreateSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setCreateError('')
    if (!createForm.validateFormOnSubmit(event.currentTarget)) return

    // Creating a classroom needs a real account: without one this used to fall
    // through to a local-only stub room that existed nowhere.
    if (!isAuthenticated) {
      navigateTo('/login?next=%2F')
      return
    }

    if (restrictionIncomplete) {
      setCreateError('Add at least one email domain, or let anyone with a link join.')
      return
    }

    setIsCreating(true)
    try {
      // No subject field: a classroom name is enough.
      const created = await createRoom({
        name: roomTitle,
        joinDomainPolicy: joinPolicy,
        allowedDomains: joinPolicy === 'EMAIL_DOMAIN' ? parsedDomains : [],
      })
      navigateTo(`/classroom/${encodeURIComponent(created.roomCode)}`)
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Unable to create room.',
      )
    } finally {
      setIsCreating(false)
    }
  }

  const handleJoinSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setJoinError('')
    if (!joinForm.validateFormOnSubmit(event.currentTarget)) return

    // An invited student who is not signed in must authenticate first. Sending
    // them straight into joinRoom() used to create a local stub classroom
    // instead of joining the real one, which is the broken invite link.
    if (!isAuthenticated) {
      const token = extractInviteToken(joinCodeInput.trim())
      navigateTo(`/login?next=${encodeURIComponent(`/join/${token}`)}`)
      return
    }

    setIsJoining(true)
    try {
      // Invitation tokens are case-sensitive secrets. They must never pass
      // through normalizeRoomCode(), which upper-cases its input and would
      // corrupt every token. joinRoom() extracts the token from a raw value or
      // a pasted link.
      const credential = joinCodeInput.trim()
      const { room } = await joinRoom({
        roomCodeOrLink: credential,
        displayName: joinName,
      })
      navigateTo(`/classroom/${encodeURIComponent(room.roomCode)}`)
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to join room.')
    } finally {
      setIsJoining(false)
    }
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage={isJoinLanding ? 'join' : 'home'} />

      <main id="main-content" tabIndex={-1} className="page-main">
        <section className="hero-panel">
          <div className="hero-copy">
            <p className="eyebrow">Interactive Mathematics Teaching Whiteboard</p>
            <h1>
              {isJoinLanding
                ? 'Join a Room'
                : 'Do Mathematics Together on a Controlled Board'}
            </h1>
            <p className="hero-lead">
              Create a room, share an invite link, decide who can edit the board,
              and work together on an embedded Excalidraw canvas.
            </p>
            {!isJoinLanding ? (
              <p className="hero-lead">
                <RouterLink to="/dashboard" className="text-link">
                  Your Rooms →
                </RouterLink>
              </p>
            ) : null}
          </div>
          <div className="hero-badge-row" aria-label="Platform capabilities">
            <span className="pill-badge pill-active">Excalidraw 2D Board Ready</span>
            <span className="pill-badge pill-active">Rooms &amp; Permissions UI</span>
            {isAuthenticated ? (
              <span className="pill-badge pill-active">Signed in</span>
            ) : null}
          </div>
        </section>

        <section className="two-col-grid" aria-label="Create or join a room">
          {!isJoinLanding ? (
            <article className="card surface-card">
              <div className="card-header">
                <h2 id="create-room-heading">Create a Room</h2>
                <p className="muted-copy">
                  Anyone with an account can host. You get a room code and an invite
                  link to share.
                </p>
              </div>

              {createError ? (
                <p role="alert" className="error-banner">
                  {createError}
                </p>
              ) : null}

              <form
                className="stacked-form"
                aria-labelledby="create-room-heading"
                onSubmit={(e) => void handleCreateSubmit(e)}
                noValidate
              >
                <div className="field-group">
                  <label htmlFor="room-title">
                    Room name <span aria-hidden="true">*</span>
                  </label>
                  <span id="create-title-hint" className="field-hint">
                    Example: Calculus III — Tangent Planes
                  </span>
                  <input
                    id="room-title"
                    name="roomTitle"
                    type="text"
                    required
                    minLength={3}
                    maxLength={80}
                    value={roomTitle}
                    onChange={(e) => setRoomTitle(e.target.value)}
                    data-missing-msg="Enter a title for the room."
                    data-short-msg="Classroom title must be at least 3 characters."
                    aria-invalid={titleProps['aria-invalid']}
                    aria-describedby={titleProps['aria-describedby']}
                    onBlur={titleProps.onBlur}
                    onInput={titleProps.onInput}
                    className={titleProps.className}
                  />
                  {titleProps.error ? (
                    <p id="create-title-error" className="field-error">
                      <span className="field-error-icon">
                        <Icon name="warning" size={14} title="Error" />
                      </span>{' '}
                      {titleProps.error}
                    </p>
                  ) : null}
                </div>

                <fieldset className="field-group policy-fieldset">
                  <legend>Who can join?</legend>
                  <label className="policy-option">
                    <input
                      type="radio"
                      name="joinPolicy"
                      value="OPEN"
                      checked={joinPolicy === 'OPEN'}
                      onChange={() => setJoinPolicy('OPEN')}
                    />
                    <span>
                      <strong>Anyone with an invite link</strong>
                      <span className="field-hint">
                        You still let each person in from the roster.
                      </span>
                    </span>
                  </label>
                  <label className="policy-option">
                    <input
                      type="radio"
                      name="joinPolicy"
                      value="EMAIL_DOMAIN"
                      checked={joinPolicy === 'EMAIL_DOMAIN'}
                      disabled={!restrictionPossible}
                      onChange={() => setJoinPolicy('EMAIL_DOMAIN')}
                    />
                    <span>
                      <strong>Only verified addresses at chosen domains</strong>
                      <span className="field-hint">
                        Everyone else is refused when they open the invite link.
                      </span>
                    </span>
                  </label>
                  {!restrictionPossible ? (
                    <p className="field-hint">
                      This server cannot confirm email addresses, so a domain
                      restriction could not be enforced and is unavailable here.
                    </p>
                  ) : null}
                </fieldset>

                {joinPolicy === 'EMAIL_DOMAIN' && restrictionPossible ? (
                  <div className="field-group">
                    <label htmlFor="room-domains">Allowed email domains</label>
                    <span id="room-domains-hint" className="field-hint">
                      One per line or comma-separated. An address must end in one of
                      these exactly — a lookalike such as <code>school.edu.example</code>{' '}
                      does not match.
                    </span>
                    <textarea
                      id="room-domains"
                      name="roomDomains"
                      rows={3}
                      value={domainInput}
                      onChange={(e) => setDomainInput(e.target.value)}
                      aria-describedby="room-domains-hint"
                      className="field-input"
                      placeholder="mathclass.edu"
                    />
                    {parsedDomains.length > 0 ? (
                      <p className="field-hint">
                        Will allow: {parsedDomains.join(', ')}
                      </p>
                    ) : (
                      <p className="field-hint">
                        Add at least one domain, or choose the open option above.
                      </p>
                    )}
                  </div>
                ) : null}

                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={isCreating || restrictionIncomplete}
                  >
                    {isCreating ? 'Creating…' : 'Create & Enter Room'}
                  </button>
                </div>
              </form>
            </article>
          ) : null}

          <article className="card surface-card">
            <div className="card-header">
              <h2 id="join-room-heading">Join a Room</h2>
              <p className="muted-copy">
                Enter a room code (like <code>MATH-401</code>) or paste a full invite
                link shared by the host.
              </p>
            </div>

            {joinError ? (
              <p role="alert" className="error-banner">
                {joinError}
              </p>
            ) : null}

            <form
              className="stacked-form"
              aria-labelledby="join-room-heading"
              onSubmit={(e) => void handleJoinSubmit(e)}
              noValidate
            >
              <div className="field-group">
                <label htmlFor="join-room-code">
                  Room code or invite link <span aria-hidden="true">*</span>
                </label>
                <span id="join-code-hint" className="field-hint">
                  3–60 characters, e.g. MATH-401 or /join/MATH-401
                </span>
                <input
                  id="join-room-code"
                  name="roomCode"
                  type="text"
                  required
                  minLength={3}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value)}
                  data-missing-msg="Enter a room code or paste an invite link."
                  data-short-msg="Room code must be at least 3 characters."
                  aria-invalid={joinCodeProps['aria-invalid']}
                  aria-describedby={joinCodeProps['aria-describedby']}
                  onBlur={joinCodeProps.onBlur}
                  onInput={joinCodeProps.onInput}
                  className={joinCodeProps.className}
                />
                {joinCodeProps.error ? (
                  <p id="join-code-error" className="field-error">
                    <span className="field-error-icon">
                      <Icon name="warning" size={14} title="Error" />
                    </span>{' '}
                    {joinCodeProps.error}
                  </p>
                ) : null}
              </div>

              {!isAuthenticated ? (
                <div className="field-group">
                  <label htmlFor="join-display-name">
                    Your display name <span aria-hidden="true">*</span>
                  </label>
                  <span id="join-name-hint" className="field-hint">
                    Shown on the room roster.
                  </span>
                  <input
                    id="join-display-name"
                    name="joinDisplayName"
                    type="text"
                    autoComplete="name"
                    required
                    minLength={2}
                    maxLength={60}
                    enterKeyHint="done"
                    value={joinName}
                    onChange={(e) => setJoinName(e.target.value)}
                    data-missing-msg="Enter your name before joining the room."
                    data-short-msg="Enter at least 2 characters for your name."
                    aria-invalid={joinNameProps['aria-invalid']}
                    aria-describedby={joinNameProps['aria-describedby']}
                    onBlur={joinNameProps.onBlur}
                    onInput={joinNameProps.onInput}
                    className={joinNameProps.className}
                  />
                  {joinNameProps.error ? (
                    <p id="join-name-error" className="field-error">
                      <span className="field-error-icon">
                        <Icon name="warning" size={14} title="Error" />
                      </span>{' '}
                      {joinNameProps.error}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={isJoining}>
                  {isJoining ? 'Joining…' : 'Join Room'}
                </button>
                {isJoinLanding ? (
                  <RouterLink to="/" className="btn btn-secondary">
                    Back to Home
                  </RouterLink>
                ) : null}
              </div>
            </form>
          </article>
        </section>

        {rooms.length > 0 ? (
        <section className="rooms-preview-section" aria-labelledby="active-rooms-heading">
          <div className="section-heading-row">
            <h2 id="active-rooms-heading">Your Classrooms</h2>
            <RouterLink to="/dashboard" className="text-link">
              View all in Dashboard →
            </RouterLink>
          </div>

          <ul className="room-cards-grid">
            {rooms.map((room) => (
              <RoomCard
                key={room.roomCode}
                room={room}
                headingLevel={3}
                onShare={(code) => setShareRoomCode(code)}
              />
            ))}
          </ul>
        </section>
        ) : null}
      </main>

      <ShareRoomDialog
        room={selectedShareRoom}
        open={selectedShareRoom !== null}
        onClose={() => setShareRoomCode(null)}
      />
    </div>
  )
}
