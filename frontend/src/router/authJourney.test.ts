import { describe, expect, it } from 'vitest'
import { loginPath, safeContinuation } from './authJourney.ts'
import { ROUTE_PATHS } from './routePaths.ts'

const ORIGIN = 'https://inkplot.test'

describe('safeContinuation', () => {
  it('keeps a same-origin path with its query and hash', () => {
    expect(safeContinuation('/create', '/dashboard', ORIGIN)).toBe('/create')
    expect(safeContinuation('/join/abc?x=1#top', '/dashboard', ORIGIN)).toBe('/join/abc?x=1#top')
  })

  it('falls back for absolute and protocol-relative URLs', () => {
    expect(safeContinuation('https://evil.test/steal', '/dashboard', ORIGIN)).toBe('/dashboard')
    expect(safeContinuation('//evil.test/steal', '/dashboard', ORIGIN)).toBe('/dashboard')
    expect(safeContinuation('/\\evil.test', '/dashboard', ORIGIN)).toBe('/dashboard')
  })

  it('falls back for the login page itself so sign-in cannot loop', () => {
    expect(safeContinuation('/login', '/dashboard', ORIGIN)).toBe('/dashboard')
    expect(safeContinuation('/login?next=%2Fcreate', '/dashboard', ORIGIN)).toBe('/dashboard')
  })

  it('falls back for junk input', () => {
    expect(safeContinuation(null, '/dashboard', ORIGIN)).toBe('/dashboard')
    expect(safeContinuation('', '/dashboard', ORIGIN)).toBe('/dashboard')
    expect(safeContinuation('not-a-path', '/dashboard', ORIGIN)).toBe('/dashboard')
  })
})

describe('loginPath', () => {
  it('encodes the continuation into the central sign-in route', () => {
    expect(loginPath(ROUTE_PATHS.create)).toBe(`/login?next=${encodeURIComponent('/create')}`)
    expect(loginPath('/join/tok/en')).toBe(`/login?next=${encodeURIComponent('/join/tok/en')}`)
  })
})
