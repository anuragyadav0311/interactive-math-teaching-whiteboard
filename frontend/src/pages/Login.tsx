import { useEffect, useRef, useState, type FormEvent } from 'react'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { useAccessibleForm } from '../hooks/useAccessibleForm.ts'
import { ROUTE_PATHS } from '../router/routePaths.ts'
import { safeContinuation } from '../router/authJourney.ts'
import { navigateTo } from '../router/routes.ts'
import { useClassroom } from '../store/useClassroom.ts'
import { Icon } from '../components/ui/Icon.tsx'

export function returnPath(fallback: string, origin = window.location.origin): string {
  const next = new URLSearchParams(window.location.search).get('next')
  return safeContinuation(next, fallback, origin)
}

/** True when ?next= came from the join page, so the sign-in is part of an invitation. */
export function isJoinInvitation(): boolean {
  const next = returnPath('')
  return next === '/join' || next.startsWith('/join/') || next.startsWith('/join?')
}

/** True when ?next= came from Create room. */
export function isCreateRoom(): boolean {
  return returnPath('') === ROUTE_PATHS.create
}

type AuthMode = 'login' | 'register'

function readModeFromUrl(): AuthMode {
  if (typeof window === 'undefined') return 'login'
  return new URLSearchParams(window.location.search).get('mode') === 'register'
    ? 'register'
    : 'login'
}

export function LoginPage() {
  const {
    authReady,
    isAuthenticated,
    registerAccount,
    loginAccount,
  } = useClassroom()

  const [mode, setMode] = useState<AuthMode>(readModeFromUrl)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const completedSubmitRef = useRef(false)
  const [apiError, setApiError] = useState('')
  const invitation = isJoinInvitation()
  const creatingRoom = isCreateRoom()

  const { validateFormOnSubmit, getFieldProps, resetValidation } = useAccessibleForm()

  const nameField = getFieldProps('displayName', 'auth-name-hint', 'auth-name-error')
  const emailField = getFieldProps('email', undefined, 'auth-email-error')
  const passwordField = getFieldProps(
    'password',
    'auth-password-hint',
    'auth-password-error',
  )

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode)
    setApiError('')
    resetValidation()
    const params = new URLSearchParams(window.location.search)
    if (nextMode === 'register') params.set('mode', 'register')
    else params.delete('mode')
    const query = params.toString()
    const target = query ? `/login?${query}` : '/login'
    if (`${window.location.pathname}${window.location.search}` !== target) {
      navigateTo(target, true)
    }
  }

  useEffect(() => {
    const syncModeFromUrl = () => setMode(readModeFromUrl())
    window.addEventListener('popstate', syncModeFromUrl)
    return () => window.removeEventListener('popstate', syncModeFromUrl)
  }, [])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setApiError('')
    if (!validateFormOnSubmit(event.currentTarget)) return

    setIsSubmitting(true)
    try {
      if (mode === 'register') {
        await registerAccount({ name, email, password })
      } else {
        await loginAccount({ email, password })
      }
      // Honour a pending invite (or any other deep link) captured by ?next=.
      // Mark the submission done first so the already-authenticated effect
      // below cannot replace this destination with the dashboard fallback.
      completedSubmitRef.current = true
      navigateTo(returnPath('/dashboard'), true)
    } catch (err) {
      setApiError(
        err instanceof Error ? err.message : 'Unable to authenticate. Please try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  useEffect(() => {
    if (authReady && isAuthenticated && !isSubmitting && !completedSubmitRef.current) {
      navigateTo(returnPath('/dashboard'), true)
    }
  }, [authReady, isAuthenticated, isSubmitting])

  return (
    <div className="page-shell">
      <SiteHeader currentPage="login" />

      <main id="main-content" tabIndex={-1} className="page-main product-form-main">
        {!authReady || isAuthenticated ? <p role="status">Loading your account…</p> : (
          <section className="card surface-card product-form-card">
            <div className="card-header">
              {invitation ? <p className="eyebrow">Invitation to a classroom</p> : null}
              {creatingRoom ? <p className="eyebrow">Create a room</p> : null}
              <h1>{mode === 'login' ? 'Sign in' : 'Create an account'}</h1>
              <p className="muted-copy">{invitation
                ? 'Sign in or register and we’ll take you back to the invitation. The host admits you when you arrive.'
                : creatingRoom
                  ? 'Sign in or register and we’ll take you straight to the room setup.'
                  : mode === 'login'
                    ? 'Open your rooms and saved boards.'
                    : 'Create rooms and join shared boards with one account.'}</p>
            </div>

            <div className="auth-mode-tabs" role="tablist" aria-label="Authentication mode"
              onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                event.preventDefault()
                const next = event.key === 'Home' ? 'login' : event.key === 'End' ? 'register'
                  : mode === 'login' ? 'register' : 'login'
                switchMode(next)
                event.currentTarget.querySelector<HTMLButtonElement>(`#auth-tab-${next}`)?.focus()
              }}>
              <button
                type="button"
                role="tab"
                id="auth-tab-login"
                aria-controls="auth-panel"
                tabIndex={mode === 'login' ? 0 : -1}
                aria-selected={mode === 'login'}
                className={mode === 'login' ? 'chip-btn is-active' : 'chip-btn'}
                onClick={() => switchMode('login')}
              >
                Sign in to your account
              </button>
              <button
                type="button"
                role="tab"
                id="auth-tab-register"
                aria-controls="auth-panel"
                tabIndex={mode === 'register' ? 0 : -1}
                aria-selected={mode === 'register'}
                className={mode === 'register' ? 'chip-btn is-active' : 'chip-btn'}
                onClick={() => switchMode('register')}
              >
                Register
              </button>
            </div>

            <div id="auth-panel" role="tabpanel" aria-labelledby={`auth-tab-${mode}`}>
              {new URLSearchParams(window.location.search).get('signedOut') === 'local' ? (
                <p role="status" className="product-inline-note">Signed out on this device. Sign-out on other devices could not be confirmed.</p>
              ) : null}
              {apiError ? (
                <p role="alert" className="error-banner">
                  {apiError}
                </p>
              ) : null}

              <form
                className="stacked-form"
                method="POST"
                onSubmit={(e) => void handleSubmit(e)}
                noValidate
              >
                {mode === 'register' ? (
                  <div className="field-group">
                    <label htmlFor="auth-name">
                      Full name <span aria-hidden="true">*</span>
                    </label>
                    <span id="auth-name-hint" className="field-hint">
                      Shown in rooms and on the participant roster.
                    </span>
                    <input
                      id="auth-name"
                      name="displayName"
                      type="text"
                      autoComplete="name"
                      required
                      minLength={2}
                      maxLength={80}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      data-missing-msg="Please enter your full name."
                      data-short-msg="Enter at least 2 characters for your name."
                      aria-invalid={nameField['aria-invalid']}
                      aria-describedby={nameField['aria-describedby']}
                      onBlur={nameField.onBlur}
                      onInput={nameField.onInput}
                      className={nameField.className}
                    />
                    {nameField.error ? (
                      <p id="auth-name-error" className="field-error">
                        <span className="field-error-icon">
                          <Icon name="warning" size={14} title="Error" />
                        </span>{' '}
                        {nameField.error}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <div className="field-group">
                  <label htmlFor="auth-email">
                    Email <span aria-hidden="true">*</span>
                  </label>
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    autoComplete={mode === 'register' ? 'email' : 'username'}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    data-missing-msg="Please enter your email address."
                    data-format-msg="Enter a valid email address such as you@school.edu."
                    aria-invalid={emailField['aria-invalid']}
                    aria-describedby={emailField['aria-describedby']}
                    onBlur={emailField.onBlur}
                    onInput={emailField.onInput}
                    className={emailField.className}
                  />
                  {emailField.error ? (
                    <p id="auth-email-error" className="field-error">
                      <span className="field-error-icon">
                        <Icon name="warning" size={14} title="Error" />
                      </span>{' '}
                      {emailField.error}
                    </p>
                  ) : null}
                </div>

                <div className="field-group">
                  <div className="label-row">
                    <label htmlFor="auth-password">
                      Password <span aria-hidden="true">*</span>
                    </label>
                    <button
                      type="button"
                      className="btn-inline-link"
                      aria-pressed={showPassword}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((prev) => !prev)}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <span id="auth-password-hint" className="field-hint">
                    {mode === 'register'
                      ? 'Use at least 8 characters.'
                      : 'Enter your account password.'}
                  </span>
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    required
                    minLength={mode === 'register' ? 8 : 1}
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    data-missing-msg="Please enter your password."
                    data-short-msg="Password must be at least 8 characters."
                    aria-invalid={passwordField['aria-invalid']}
                    aria-describedby={passwordField['aria-describedby']}
                    onBlur={passwordField.onBlur}
                    onInput={passwordField.onInput}
                    className={passwordField.className}
                  />
                  {passwordField.error ? (
                    <p id="auth-password-error" className="field-error">
                      <span className="field-error-icon">
                        <Icon name="warning" size={14} title="Error" />
                      </span>{' '}
                      {passwordField.error}
                    </p>
                  ) : null}
                </div>

                <div className="form-actions auth-submit">
                  <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
                    {isSubmitting
                      ? 'Please wait…'
                      : mode === 'login'
                        ? 'Sign In'
                        : 'Create Account'}
                  </button>
                </div>

              </form>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
