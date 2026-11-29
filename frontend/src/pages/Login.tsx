import { useState, type FormEvent } from 'react'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { useAccessibleForm } from '../hooks/useAccessibleForm.ts'
import { navigateTo } from '../router/routes.ts'
import { useClassroom } from '../store/useClassroom.ts'
import type { UserRole } from '../types/permissions.ts'

export function LoginPage() {
  const {
    currentUser,
    isAuthenticated,
    registerAccount,
    loginAccount,
    logoutAccount,
    resetDemoWorkspace,
  } = useClassroom()

  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [role, setRole] = useState<UserRole>('EDUCATOR')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [apiError, setApiError] = useState('')
  const [statusMessage, setStatusMessage] = useState('')

  const { validateFormOnSubmit, getFieldProps, resetValidation } = useAccessibleForm()

  const nameField = getFieldProps('displayName', 'auth-name-hint', 'auth-name-error')
  const emailField = getFieldProps('email', 'auth-email-hint', 'auth-email-error')
  const passwordField = getFieldProps(
    'password',
    'auth-password-hint',
    'auth-password-error',
  )

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode)
    setApiError('')
    setStatusMessage('')
    resetValidation()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setApiError('')
    setStatusMessage('')
    if (!validateFormOnSubmit(event.currentTarget)) return

    setIsSubmitting(true)
    try {
      if (mode === 'register') {
        await registerAccount({ name, email, password, role })
      } else {
        await loginAccount({ email, password })
      }
      navigateTo('/dashboard')
    } catch (err) {
      setApiError(
        err instanceof Error ? err.message : 'Unable to authenticate. Please try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleLogout = async () => {
    setIsSubmitting(true)
    try {
      await logoutAccount()
      setStatusMessage('Signed out. Switched back to offline demo mode.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage="login" />

      <main className="page-main narrow-main">
        {isAuthenticated ? (
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Authenticated Session</p>
              <h1>{currentUser.name}</h1>
              <p className="muted-copy">
                Signed in as <strong>{currentUser.email}</strong> (
                {currentUser.role === 'EDUCATOR' ? 'Educator' : 'Student'}) with live
                FastAPI + JWT verification.
              </p>
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => navigateTo('/dashboard')}
              >
                Go to Classrooms
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isSubmitting}
                onClick={() => void handleLogout()}
              >
                Sign Out
              </button>
            </div>
          </section>
        ) : (
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Backend Authentication</p>
              <h1>{mode === 'login' ? 'Sign In' : 'Create Account'}</h1>
              <p className="muted-copy">
                Sign in or register to create persistent classrooms, join via shareable
                links, and enforce permissions on the server.
              </p>
            </div>

            <div className="auth-mode-tabs" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={mode === 'login' ? 'chip-btn is-active' : 'chip-btn'}
                onClick={() => switchMode('login')}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={mode === 'register' ? 'chip-btn is-active' : 'chip-btn'}
                onClick={() => switchMode('register')}
              >
                Register
              </button>
            </div>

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
                    Shown in classrooms and the student roster.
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
                      <span role="img" aria-label="Error">
                        ⚠
                      </span>{' '}
                      {nameField.error}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="field-group">
                <label htmlFor="auth-email">
                  Email address <span aria-hidden="true">*</span>
                </label>
                <span id="auth-email-hint" className="field-hint">
                  Format: you@school.edu
                </span>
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
                    <span role="img" aria-label="Error">
                      ⚠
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
                    <span role="img" aria-label="Error">
                      ⚠
                    </span>{' '}
                    {passwordField.error}
                  </p>
                ) : null}
              </div>

              {mode === 'register' ? (
                <fieldset className="role-fieldset">
                  <legend>Account role</legend>
                  <div className="radio-row">
                    <div className="radio-option">
                      <input
                        id="role-educator"
                        name="role"
                        type="radio"
                        value="EDUCATOR"
                        checked={role === 'EDUCATOR'}
                        onChange={() => setRole('EDUCATOR')}
                      />
                      <label htmlFor="role-educator">
                        <strong>Educator</strong> — create classrooms &amp; manage student
                        write permissions
                      </label>
                    </div>

                    <div className="radio-option">
                      <input
                        id="role-student"
                        name="role"
                        type="radio"
                        value="STUDENT"
                        checked={role === 'STUDENT'}
                        onChange={() => setRole('STUDENT')}
                      />
                      <label htmlFor="role-student">
                        <strong>Student</strong> — join rooms in view-only mode by default
                      </label>
                    </div>
                  </div>
                </fieldset>
              ) : null}

              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
                  {isSubmitting
                    ? 'Please wait…'
                    : mode === 'login'
                      ? 'Sign In'
                      : 'Create Account'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    resetDemoWorkspace()
                    setStatusMessage('Offline demo rooms restored.')
                  }}
                >
                  Reset Offline Demo
                </button>
              </div>

              {statusMessage ? (
                <p role="status" className="status-banner">
                  {statusMessage}
                </p>
              ) : null}
            </form>
          </section>
        )}
      </main>
    </div>
  )
}
