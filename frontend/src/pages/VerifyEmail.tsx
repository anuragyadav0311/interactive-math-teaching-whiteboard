import { useEffect, useRef, useState } from 'react'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import {
  confirmEmailVerification,
  type VerificationConfirmResult,
} from '../services/auth.ts'
import { useClassroom } from '../store/useClassroom.ts'
import {
  describeVerificationOutcome,
  type VerificationOutcome,
} from '../store/verificationOutcome.ts'

/**
 * One redemption per token per page load.
 *
 * A link is single-use on the server, and React may run an effect more than once
 * (StrictMode in development remounts, and a re-render can re-key the effect).
 * Without this the second attempt would consume an already-consumed token and
 * report "invalid" over the success the person just achieved.
 */
const confirmations = new Map<string, Promise<VerificationConfirmResult>>()

function confirmOnce(token: string): Promise<VerificationConfirmResult> {
  const cached = confirmations.get(token)
  if (cached) return cached
  const pending = confirmEmailVerification(token).catch((error: unknown) => {
    confirmations.delete(token)
    throw error
  })
  confirmations.set(token, pending)
  return pending
}

export function VerifyEmailPage({ token }: { token: string }) {
  const { authReady, isAuthenticated, refreshAccount } = useClassroom()
  const [result, setResult] = useState<VerificationOutcome | null>(null)
  const [attempt, setAttempt] = useState(0)
  const refreshedRef = useRef(false)

  useEffect(() => {
    // A verification link can be the first page after a full navigation.
    // Complete account hydration before redemption so a pre-verification
    // /auth/me result cannot overwrite the confirmed identity.
    if (!token || !authReady) return
    let active = true
    confirmOnce(token)
      .then(async (outcome) => {
        if (!active) return
        const succeeded =
          outcome.status === 'verified' || outcome.status === 'already_verified'
        if (succeeded && !refreshedRef.current && isAuthenticated) {
          // The only thing that changed is the account itself.
          refreshedRef.current = true
          await refreshAccount().catch(() => {})
        }
        if (active) setResult(outcome.status)
      })
      .catch(() => {
        if (active) setResult('unavailable')
      })
    return () => {
      active = false
    }
  }, [token, authReady, isAuthenticated, refreshAccount, attempt])

  // Derived during render rather than assigned in an effect: a link with no
  // token is unusable before anything is requested, so there is nothing to wait
  // for and nothing to set.
  const outcome: VerificationOutcome = token ? (result ?? 'pending') : 'invalid'
  const copy = describeVerificationOutcome(outcome)

  return (
    <div className="page-shell">
      <SiteHeader currentPage="verifyEmail" />

      <main id="main-content" tabIndex={-1} className="page-main">
        <section
          className="card empty-state-card verify-outcome-card"
          aria-labelledby="verify-outcome-heading"
        >
          <h1 id="verify-outcome-heading">Verify your email</h1>
          <p role={copy.tone === 'error' ? 'alert' : 'status'} className="muted-copy">
            <strong>{copy.heading}</strong> {copy.body}
          </p>
          <div className="form-actions">
            {outcome === 'unavailable' ? <button type="button" className="btn btn-secondary"
              onClick={() => { setResult(null); setAttempt((value) => value + 1) }}>Try again</button> : null}
            <RouterLink to="/account" className="btn btn-primary">
              Go to account settings
            </RouterLink>
          </div>
        </section>
      </main>
    </div>
  )
}
