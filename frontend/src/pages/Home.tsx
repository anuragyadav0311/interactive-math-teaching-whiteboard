import { useState, type FormEvent } from 'react'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { useAccessibleForm } from '../hooks/useAccessibleForm.ts'
import { RouterLink } from '../router/Link.tsx'
import { navigateTo } from '../router/routes.ts'
import { normalizeRoomCode } from '../store/classroomStore.ts'
import { useClassroom } from '../store/useClassroom.ts'

interface HomePageProps {
  prefillJoinCode?: string
  isJoinLanding?: boolean
}

export function HomePage({ prefillJoinCode = '', isJoinLanding = false }: HomePageProps) {
  const { currentUser, isAuthenticated, rooms, createRoom, joinRoom } = useClassroom()

  const [roomTitle, setRoomTitle] = useState('')
  const [subject, setSubject] = useState('Multivariable Calculus')
  const [joinCodeInput, setJoinCodeInput] = useState(prefillJoinCode)
  const [joinName, setJoinName] = useState(currentUser.name)
  const [createError, setCreateError] = useState('')
  const [joinError, setJoinError] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [isJoining, setIsJoining] = useState(false)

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

    setIsCreating(true)
    try {
      const created = await createRoom({ name: roomTitle, subject })
      navigateTo(`/classroom/${encodeURIComponent(created.roomCode)}`)
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Unable to create classroom.',
      )
    } finally {
      setIsCreating(false)
    }
  }

  const handleJoinSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setJoinError('')
    if (!joinForm.validateFormOnSubmit(event.currentTarget)) return

    setIsJoining(true)
    try {
      const normalized = normalizeRoomCode(joinCodeInput)
      const { room } = await joinRoom({
        roomCodeOrLink: normalized,
        displayName: joinName,
        role: isJoinLanding ? 'STUDENT' : currentUser.role,
      })
      navigateTo(`/classroom/${encodeURIComponent(room.roomCode)}`)
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to join classroom.')
    } finally {
      setIsJoining(false)
    }
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage={isJoinLanding ? 'join' : 'home'} />

      <main className="page-main">
        <section className="hero-panel">
          <div className="hero-copy">
            <p className="eyebrow">Interactive Mathematics Teaching Platform</p>
            <h1>
              {isJoinLanding
                ? `Join Classroom ${normalizeRoomCode(prefillJoinCode)}`
                : 'Teach Mathematics Live on a Controlled Board'}
            </h1>
            <p className="hero-lead">
              Create a classroom room, share an invite link with students, manage
              read-only vs. write permissions, and teach on an embedded Excalidraw
              canvas.
            </p>
          </div>
          <div className="hero-badge-row" aria-label="Platform capabilities">
            <span className="pill-badge pill-active">Excalidraw 2D Board Ready</span>
            <span className="pill-badge pill-active">Classroom &amp; Permissions UI</span>
            <span className={isAuthenticated ? 'pill-badge pill-active' : 'pill-badge'}>
              {isAuthenticated
                ? 'Backend Connected (FastAPI + JWT)'
                : 'Offline Demo Mode — Sign In for Backend Persistence'}
            </span>
          </div>
        </section>

        <section className="two-col-grid" aria-label="Create or join a classroom">
          {!isJoinLanding && currentUser.role === 'EDUCATOR' ? (
            <article className="card surface-card">
              <div className="card-header">
                <h2 id="create-room-heading">Create a Classroom</h2>
                <p className="muted-copy">
                  {isAuthenticated && currentUser.role !== 'EDUCATOR'
                    ? 'Only educator accounts can create rooms on the backend.'
                    : 'Start a new teaching room as an educator and receive a shareable room code and invite link.'}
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
                    Classroom title <span aria-hidden="true">*</span>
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
                    data-missing-msg="Enter a classroom title to create a room."
                    data-short-msg="Classroom title must be at least 3 characters."
                    aria-invalid={titleProps['aria-invalid']}
                    aria-describedby={titleProps['aria-describedby']}
                    onBlur={titleProps.onBlur}
                    onInput={titleProps.onInput}
                    className={titleProps.className}
                  />
                  {titleProps.error ? (
                    <p id="create-title-error" className="field-error">
                      <span role="img" aria-label="Error">
                        ⚠
                      </span>{' '}
                      {titleProps.error}
                    </p>
                  ) : null}
                </div>

                <div className="field-group">
                  <label htmlFor="room-subject">Topic or course</label>
                  <input
                    id="room-subject"
                    name="subject"
                    type="text"
                    maxLength={50}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="field-input"
                  />
                </div>

                <div className="form-actions">
                  <button type="submit" className="btn btn-primary" disabled={isCreating}>
                    {isCreating ? 'Creating…' : 'Create & Enter Classroom'}
                  </button>
                </div>
              </form>
            </article>
          ) : null}

          <article className="card surface-card">
            <div className="card-header">
              <h2 id="join-room-heading">Join a Classroom</h2>
              <p className="muted-copy">
                Enter a room code (like <code>MATH-401</code>) or paste a full invite
                link shared by your educator.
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
                  data-missing-msg="Enter a room code or paste a classroom invite link."
                  data-short-msg="Room code must be at least 3 characters."
                  aria-invalid={joinCodeProps['aria-invalid']}
                  aria-describedby={joinCodeProps['aria-describedby']}
                  onBlur={joinCodeProps.onBlur}
                  onInput={joinCodeProps.onInput}
                  className={joinCodeProps.className}
                />
                {joinCodeProps.error ? (
                  <p id="join-code-error" className="field-error">
                    <span role="img" aria-label="Error">
                      ⚠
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
                    Visible in the classroom student list.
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
                    data-missing-msg="Enter your name before joining the classroom."
                    data-short-msg="Enter at least 2 characters for your name."
                    aria-invalid={joinNameProps['aria-invalid']}
                    aria-describedby={joinNameProps['aria-describedby']}
                    onBlur={joinNameProps.onBlur}
                    onInput={joinNameProps.onInput}
                    className={joinNameProps.className}
                  />
                  {joinNameProps.error ? (
                    <p id="join-name-error" className="field-error">
                      <span role="img" aria-label="Error">
                        ⚠
                      </span>{' '}
                      {joinNameProps.error}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={isJoining}>
                  {isJoining ? 'Joining…' : 'Join Classroom'}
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

        <section className="rooms-preview-section" aria-labelledby="active-rooms-heading">
          <div className="section-heading-row">
            <h2 id="active-rooms-heading">
              {isAuthenticated ? 'Your Classrooms' : 'Sample Classrooms (Offline Demo)'}
            </h2>
            <RouterLink to="/dashboard" className="text-link">
              View all in Dashboard →
            </RouterLink>
          </div>

          <ul className="room-cards-grid">
            {rooms.map((room) => {
              const onlineCount = room.members.filter((m) => m.status === 'online').length
              return (
                <li key={room.roomCode} className="card room-card">
                  <div className="room-card-top">
                    <span className="room-code-chip">{room.roomCode}</span>
                    <span className="presence-chip">
                      <span className="status-dot status-dot-online" aria-hidden="true" />
                      {onlineCount} online
                    </span>
                  </div>
                  <h3>{room.name}</h3>
                  <p className="muted-copy">
                    {room.subject} · Host: {room.ownerName}
                  </p>
                  <div className="room-card-actions">
                    <RouterLink
                      to={`/classroom/${encodeURIComponent(room.roomCode)}`}
                      className="btn btn-secondary"
                    >
                      Open Room
                    </RouterLink>
                    <RouterLink
                      to={`/join/${encodeURIComponent(room.roomCode)}`}
                      className="btn btn-ghost"
                    >
                      Join Link
                    </RouterLink>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      </main>
    </div>
  )
}
