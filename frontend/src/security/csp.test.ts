import { describe, expect, it } from 'vitest'
import { buildContentSecurityPolicy } from './csp.ts'

/**
 * These assertions encode the measurements taken from the production bundle, so
 * a future "tighten the CSP" change that removes a required allowance fails here
 * instead of breaking the board in production.
 */
describe('buildContentSecurityPolicy', () => {
  const policy = buildContentSecurityPolicy({ apiUrl: 'http://localhost:8000' })

  it('never allows eval (the bundle has no eval or new Function)', () => {
    // `wasm-unsafe-eval` is present for Excalidraw's image codec and is not JS
    // eval, so match the quoted token rather than the substring.
    expect(policy).not.toContain("'unsafe-eval'")
    expect(policy).toContain("'wasm-unsafe-eval'")
  })

  it('allows blob workers for Excalidraw', () => {
    expect(policy).toContain('worker-src')
    expect(policy).toContain('blob:')
  })

  it('allows data: workers, MathLive fonts, and the Excalidraw font CDN', () => {
    expect(policy).toContain('data:')
    expect(policy).toMatch(/font-src[^;]*'self'/)
    // Verified in a browser: Excalidraw always resolves its fonts to esm.sh.
    expect(policy).toMatch(/font-src[^;]*https:\/\/esm\.sh/)
  })

  it('allows runtime style injection', () => {
    // Excalidraw injects <style> elements; there is no nonce path.
    expect(policy).toMatch(/style-src[^;]*'unsafe-inline'/)
  })

  it('denies object and base-uri, and restricts form targets', () => {
    expect(policy).toContain("object-src 'none'")
    expect(policy).toContain("base-uri 'none'")
    expect(policy).toContain("form-action 'self'")
  })

  it('derives the websocket origin from the API origin', () => {
    expect(policy).toContain('connect-src')
    expect(policy).toContain('http://localhost:8000')
    expect(policy).toContain('ws://localhost:8000')
  })

  it('uses wss when the API is served over https', () => {
    const secure = buildContentSecurityPolicy({ apiUrl: 'https://api.example.edu' })
    expect(secure).toContain('https://api.example.edu')
    expect(secure).toContain('wss://api.example.edu')
    expect(secure).not.toContain('ws://api.example.edu')
  })

  it('falls back safely when the API URL is unparseable', () => {
    expect(() => buildContentSecurityPolicy({ apiUrl: 'not a url' })).not.toThrow()
  })
})

describe('local companion opt-in CSP',()=>{
  it('allows only the fixed loopback companion in connect-src when explicitly enabled',()=>{
    const base=buildContentSecurityPolicy({apiUrl:'https://inkplot.example'})
    expect(buildContentSecurityPolicy({apiUrl:'https://inkplot.example',localCompanion:true})).toBe(base.replace('wss://inkplot.example;','wss://inkplot.example http://127.0.0.1:17643;'))
    expect(base).not.toContain('17643')
  })
})
