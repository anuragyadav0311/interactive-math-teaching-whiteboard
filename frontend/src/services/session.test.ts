import { afterEach, describe, expect, it, vi } from 'vitest'

const KEY = 'math-classroom-auth-token-v1'

async function context({ failWrites = false } = {}) {
  vi.resetModules()
  const values = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem(key: string, value: string) {
      if (failWrites) throw new Error('QuotaExceededError')
      values.set(key, value)
    },
    removeItem(key: string) {
      if (failWrites) throw new Error('SecurityError')
      values.delete(key)
    },
  }
  let inbound: ((event: { data: unknown }) => void) | undefined
  let snapshotMessage: unknown
  vi.stubGlobal('window', { localStorage, addEventListener() {} })
  vi.stubGlobal('BroadcastChannel', class {
    set onmessage(handler: typeof inbound) { inbound = handler }
    postMessage(message: unknown) { snapshotMessage = message }
  })
  return { values, session: await import('./session.ts'), deliver: (data: unknown) => inbound?.({ data }), message: () => snapshotMessage }
}

afterEach(() => vi.unstubAllGlobals())

describe('browser session fallback and cancellation', () => {
  it('keeps an in-memory account and clears it when writes fail but stale storage reads work', async () => {
    const { values, session, message } = await context({ failWrites: true })
    values.set(KEY, 'sample-stale-account')
    const initial = session.getSessionSnapshot()
    const obsolete = session.getSessionAbortSignal(initial.generation)
    session.setStoredAuthToken('sample-signed-in-account')
    expect(obsolete.aborted).toBe(true)
    expect(session.getStoredAuthToken()).toBe('sample-signed-in-account')
    expect(message()).toMatchObject({ stored: false })
    session.clearStoredAuthToken()
    expect(session.getStoredAuthToken()).toBeNull()
  })

  it('ignores a delayed persisted notice for another account after a newer login', async () => {
    const { session, deliver } = await context()
    session.setStoredAuthToken('sample-current-account')
    deliver({ type: 'session-changed', stored: true, token: 'sample-out-of-order-account' })
    expect(session.getStoredAuthToken()).toBe('sample-current-account')
  })
})
