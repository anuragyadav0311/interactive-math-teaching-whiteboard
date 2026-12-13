export type VerificationOutcome =
  | 'pending'
  | 'verified'
  | 'already_verified'
  | 'expired'
  | 'invalid'
  | 'unavailable'

export interface OutcomeCopy {
  heading: string
  body: string
  tone: 'success' | 'warning' | 'error'
}

/**
 * What each outcome says, in one place so the wording cannot drift from the
 * states the API can actually return.
 */
export function describeVerificationOutcome(outcome: VerificationOutcome): OutcomeCopy {
  switch (outcome) {
    case 'pending':
      return {
        heading: 'Confirming your address…',
        body: 'One moment while we check the link.',
        tone: 'warning',
      }
    case 'verified':
      return {
        heading: 'Address confirmed',
        body: 'This address is now confirmed on your account. You can close this tab and carry on.',
        tone: 'success',
      }
    case 'already_verified':
      return {
        heading: 'Already confirmed',
        body: 'This address was confirmed earlier, so there was nothing left to do.',
        tone: 'success',
      }
    case 'expired':
      return {
        heading: 'This link has expired',
        body: 'Verification links are valid for 24 hours. Ask for a fresh one from account settings.',
        tone: 'warning',
      }
    case 'unavailable':
      return {
        heading: 'Could not check the link',
        body: 'Check your connection and try again, or check your verification status in account settings.',
        tone: 'error',
      }
    case 'invalid':
    default:
      return {
        heading: 'This link is not valid',
        body: 'It may have been used already, replaced by a newer link, or typed incompletely. Ask for a fresh one from account settings.',
        tone: 'error',
      }
  }
}
