import { useState, type FormEvent } from 'react'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { useAccessibleForm } from '../hooks/useAccessibleForm.ts'
import { navigateTo } from '../router/routes.ts'
import { useClassroom } from '../store/useClassroom.ts'
import type { UserRole } from '../types/permissions.ts'

export function LoginPage() {
  const { currentUser, updateSession, resetDemoWorkspace } = useClassroom()
  const [name, setName] = useState(currentUser.name)
  const [email, setEmail] = useState(currentUser.email)
  const [role, setRole] = useState<UserRole>(currentUser.role)
  const [statusMessage, setStatusMessage] = useState('')
  const { validateFormOnSubmit, getFieldProps } = useAccessibleForm()

  const nameField = getFieldProps('displayName', 'login-name-hint', 'login-name-error')
  const emailField = getFieldProps('email', 'login-email-hint', 'login-email-error')

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!validateFormOnSubmit(event.currentTarget)) return

    updateSession({ name, email, role })
    setStatusMessage(`Signed in locally as ${name.trim()} (${role.toLowerCase()}).`)
    navigateTo('/dashboard')
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage="login" />

      <main className="page-main narrow-main">
        <section className="card surface-card">
          <div className="card-header">
            <p className="eyebrow">Local Profile Preview</p>
            <h1>Classroom Profile &amp; Role</h1>
            <p className="muted-copy">
              Set your display name and classroom role to preview educator and student
              workflows before backend authentication is connected.
            </p>
          </div>

          <form className="stacked-form" onSubmit={handleSubmit} noValidate>
            <div className="field-group">
              <label htmlFor="login-name">
                Full name <span aria-hidden="true">*</span>
              </label>
              <span id="login-name-hint" className="field-hint">
                Shown in the classroom header and student roster.
              </span>
              <input
                id="login-name"
                name="displayName"
                type="text"
                autoComplete="name"
                required
                minLength={2}
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-missing-msg="Please enter your display name."
                data-short-msg="Enter at least 2 characters for your name."
                aria-invalid={nameField['aria-invalid']}
                aria-describedby={nameField['aria-describedby']}
                onBlur={nameField.onBlur}
                onInput={nameField.onInput}
                className={nameField.className}
              />
              {nameField.error ? (
                <p id="login-name-error" className="field-error">
                  <span role="img" aria-label="Error">
                    ⚠
                  </span>{' '}
                  {nameField.error}
                </p>
              ) : null}
            </div>

            <div className="field-group">
              <label htmlFor="login-email">Email (optional)</label>
              <span id="login-email-hint" className="field-hint">
                Format: name@school.edu
              </span>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                data-format-msg="Enter a valid email address such as name@school.edu."
                aria-invalid={emailField['aria-invalid']}
                aria-describedby={emailField['aria-describedby']}
                onBlur={emailField.onBlur}
                onInput={emailField.onInput}
                className={emailField.className}
              />
              {emailField.error ? (
                <p id="login-email-error" className="field-error">
                  <span role="img" aria-label="Error">
                    ⚠
                  </span>{' '}
                  {emailField.error}
                </p>
              ) : null}
            </div>

            <fieldset className="role-fieldset">
              <legend>Classroom role</legend>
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
                    <strong>Educator</strong> — create rooms &amp; manage student write access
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

            <div className="form-actions">
              <button type="submit" className="btn btn-primary">
                Save Profile &amp; Continue
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  resetDemoWorkspace()
                  setStatusMessage('Demo classroom rooms and sample students restored.')
                }}
              >
                Reset Sample Rooms
              </button>
            </div>

            {statusMessage ? (
              <p role="status" className="status-banner">
                {statusMessage}
              </p>
            ) : null}
          </form>
        </section>
      </main>
    </div>
  )
}
