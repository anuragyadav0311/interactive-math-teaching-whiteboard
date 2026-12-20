import { useRef, useState, type FormEvent } from 'react'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import { navigateTo } from '../router/routes.ts'
import { requestEmailVerification } from '../services/auth.ts'
import { useClassroom } from '../store/useClassroom.ts'
import { useTheme } from '../store/useTheme.ts'
import type { UserSession } from '../types/classroom.ts'

export function AccountPage() {
  const { authReady, isAuthenticated, currentUser } = useClassroom()

  return (
    <div className="page-shell">
      <SiteHeader currentPage="account" />
      <main id="main-content" tabIndex={-1} className="page-main account-main">
        <h1>Account settings</h1>
        {!authReady ? <p role="status">Loading your account…</p> : isAuthenticated
          ? <AccountSettings key={currentUser.id} user={currentUser} />
          : <section className="card product-state">
            <h2>Sign in to manage your account</h2>
            <RouterLink className="btn btn-primary" to="/login?next=%2Faccount">Sign in</RouterLink>
          </section>}
      </main>
    </div>
  )
}

function AccountSettings({ user }: { user: UserSession }) {
  const { updateProfileName, refreshAccount, logoutAccount } = useClassroom()
  const { theme, toggleTheme } = useTheme()
  const [draft, setDraft] = useState<string | null>(null)
  const [profileNotice, setProfileNotice] = useState('')
  const [profileError, setProfileError] = useState('')
  const [saving, setSaving] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verificationNotice, setVerificationNotice] = useState('')
  const [verificationError, setVerificationError] = useState('')
  const [sent, setSent] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const profilePending = useRef(false)
  const verificationPending = useRef(false)
  const name = draft ?? user.name

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (profilePending.current || signingOut) return
    setProfileNotice('')
    setProfileError('')
    const trimmed = name.trim()
    if (trimmed.length < 2 || trimmed.length > 80) {
      setProfileError('Enter a display name between 2 and 80 characters.')
      return
    }
    if (trimmed === user.name) return
    profilePending.current = true
    setSaving(true)
    try {
      await updateProfileName(trimmed)
      setDraft(null)
      setProfileNotice('Display name saved.')
    } catch (cause) {
      setProfileError(cause instanceof Error ? cause.message : 'Could not save your name. Try again.')
    } finally {
      profilePending.current = false
      setSaving(false)
    }
  }

  const verify = async (send: boolean) => {
    if (verificationPending.current || signingOut) return
    verificationPending.current = true
    setVerifying(true)
    setVerificationError('')
    setVerificationNotice('')
    try {
      if (send) {
        const result = await requestEmailVerification()
        if (result.status === 'sent') {
          setSent(true)
          setVerificationNotice(result.delivery === 'console'
            ? 'Verification link created. In this local preview the link appears on the computer running InkPlot instead of an inbox.'
            : 'Check your inbox for a verification link.')
          return
        }
      }
      await refreshAccount()
      setVerificationNotice('Verification status refreshed.')
    } catch (cause) {
      setVerificationError(cause instanceof Error ? cause.message : 'Could not check verification. Try again.')
    } finally {
      verificationPending.current = false
      setVerifying(false)
    }
  }

  const signOut = async () => {
    setSigningOut(true)
    const signedOutEverywhere = await logoutAccount()
    navigateTo(signedOutEverywhere ? '/login' : '/login?signedOut=local', true)
  }

  return (
    <div className="card account-settings">
      <section className="account-section" aria-labelledby="profile-heading">
        <div>
          <h2 id="profile-heading">Profile</h2>
          <p className="muted-copy">Your name appears in rooms you host or join.</p>
        </div>
        <form className="stacked-form" onSubmit={(event) => void save(event)} noValidate>
          <div className="field-group">
            <label htmlFor="profile-name">Display name</label>
            <input id="profile-name" className="field-input" value={name} autoComplete="name"
              required minLength={2} maxLength={80} disabled={saving || signingOut}
              aria-invalid={profileError ? true : undefined} aria-describedby={profileError ? 'profile-error' : undefined}
              onChange={(event) => { setDraft(event.target.value); setProfileNotice(''); setProfileError('') }} />
          </div>
          {profileError ? <p id="profile-error" className="error-banner" role="alert">{profileError}</p> : null}
          {profileNotice ? <p className="muted-copy" role="status">{profileNotice}</p> : null}
          <div className="product-actions">
            <button type="submit" className="btn btn-primary"
              disabled={saving || signingOut || name.trim() === user.name}>{saving ? 'Saving…' : 'Save name'}</button>
          </div>
        </form>
      </section>

      <section className="account-section" aria-labelledby="email-heading">
        <div>
          <h2 id="email-heading">Email address</h2>
          <p className="muted-copy">Some rooms require a verified email.</p>
        </div>
        <div className="account-controls">
          <div className="account-email">
            <strong>{user.email}</strong>
            <span className={user.emailVerified ? 'room-status-pill' : 'room-status-pill room-status-ended'}>
              {user.emailVerified ? 'Verified' : 'Unverified'}
            </span>
          </div>
          {!user.emailVerified && !user.emailVerificationAvailable
            ? <p className="muted-copy">Email verification is unavailable here.</p> : null}
          {!user.emailVerified && user.emailVerificationAvailable ? <div className="product-actions">
            <button type="button" className="btn btn-secondary" disabled={verifying || signingOut}
              onClick={() => void verify(true)}>{sent ? 'Resend verification link' : 'Send verification link'}</button>
            <button type="button" className="btn btn-ghost" disabled={verifying || signingOut}
              onClick={() => void verify(false)}>Refresh status</button>
          </div> : null}
          {verificationError ? <p className="error-banner" role="alert">{verificationError}</p> : null}
          {verifying || verificationNotice ? <p className="muted-copy" role="status">
            {verifying ? 'Working…' : verificationNotice}
          </p> : null}
        </div>
      </section>

      <section className="account-section" aria-labelledby="appearance-heading">
        <div>
          <h2 id="appearance-heading">Appearance</h2>
          <p className="muted-copy">Saved on this device.</p>
        </div>
        <fieldset className="account-theme">
          <legend className="visually-hidden">Color theme</legend>
          {(['light', 'dark'] as const).map((choice) => <label key={choice} className="account-theme-choice">
            <input type="radio" name="account-theme" checked={theme === choice}
              onChange={(event) => toggleTheme(event.currentTarget)} />
            {choice === 'light' ? 'Light' : 'Dark'}
          </label>)}
        </fieldset>
      </section>

      <section className="account-section" aria-labelledby="sign-out-heading">
        <div>
          <h2 id="sign-out-heading">Sign out</h2>
          <p className="muted-copy">Clears this browser session and signs your account out on all devices.</p>
        </div>
        <div className="product-actions">
          <button type="button" className="btn btn-secondary" disabled={saving || signingOut}
            onClick={() => void signOut()}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
        </div>
      </section>
    </div>
  )
}
