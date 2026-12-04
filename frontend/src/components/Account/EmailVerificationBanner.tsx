import { useState } from 'react'
import { ApiError } from '../../services/api.ts'
import { requestEmailVerification, type DeliveryMode } from '../../services/auth.ts'
import { useClassroom } from '../../store/useClassroom.ts'

type BannerState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'sent'; delivery: DeliveryMode }
  | { kind: 'unavailable'; message: string }
  | { kind: 'error'; message: string }

/**
 * Ask the account holder to confirm their address — only when it can matter.
 *
 * Verification is not a gate on the product: an unverified account signs in,
 * hosts rooms and joins unrestricted ones. It only decides entry to a room whose
 * host chose a domain restriction. So this banner is quiet, dismissible, and
 * absent entirely when the server cannot send mail at all — telling someone to
 * verify an address on a deployment that cannot verify one would be a dead end.
 */
export function EmailVerificationBanner() {
  const { currentUser, isAuthenticated, refreshAccount } = useClassroom()
  const [state, setState] = useState<BannerState>({ kind: 'idle' })
  const [dismissed, setDismissed] = useState(false)

  if (!isAuthenticated) return null
  if (currentUser.emailVerified) return null
  if (!currentUser.emailVerificationAvailable) return null
  if (dismissed) return null

  const send = async () => {
    setState({ kind: 'sending' })
    try {
      const result = await requestEmailVerification()
      setState({ kind: 'sent', delivery: result.delivery })
    } catch (error) {
      if (error instanceof ApiError && error.status === 503) {
        setState({ kind: 'unavailable', message: error.message })
        return
      }
      setState({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Could not send the verification email.',
      })
    }
  }

  return (
    <section className="card verify-banner" aria-labelledby="verify-banner-heading">
      <div className="verify-banner-copy">
        <h2 id="verify-banner-heading">Confirm your email address</h2>
        <p className="muted-copy">
          Confirming proves you can read mail at <strong>{currentUser.email}</strong>.
          It is optional: rooms that anyone can join work either way. A room whose
          host limits entry to an institution needs it.
        </p>

        {state.kind === 'sent' ? (
          <p role="status" className="field-hint">
            {state.delivery === 'console'
              ? 'Link sent. This development server prints the link to its own console — copy it from there.'
              : `Link sent. Check the inbox for ${currentUser.email}. It expires in 24 hours.`}
          </p>
        ) : null}
        {state.kind === 'unavailable' ? (
          <p role="alert" className="error-banner">
            {state.message}
          </p>
        ) : null}
        {state.kind === 'error' ? (
          <p role="alert" className="error-banner">
            {state.message}
          </p>
        ) : null}
      </div>

      <div className="verify-banner-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void send()}
          disabled={state.kind === 'sending'}
        >
          {state.kind === 'sending' ? 'Sending…' : 'Send verification link'}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void refreshAccount()}
        >
          I have confirmed
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setDismissed(true)}
        >
          Not now
        </button>
      </div>
    </section>
  )
}
