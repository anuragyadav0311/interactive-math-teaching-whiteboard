import { describe, expect, it } from 'vitest'
import { parseRoute, ROUTE_DEFINITIONS } from './routes.ts'

describe('parseRoute', () => {
  it('reads the verification token from the query string', () => {
    expect(parseRoute('/verify-email', '?token=abc123')).toEqual({
      name: 'verifyEmail',
      token: 'abc123',
    })
  })

  it('keeps the token out of the path', () => {
    // A path segment ends up in history and in screenshots of the address bar.
    // The route exists at /verify-email regardless of what follows the query.
    expect(parseRoute('/verify-email/abc123')).toEqual({
      name: 'home',
      prefillJoinCode: undefined,
    })
  })

  it('tolerates a link with no token instead of throwing', () => {
    expect(parseRoute('/verify-email')).toEqual({ name: 'verifyEmail', token: '' })
  })

  it('still resolves the routes that existed before', () => {
    expect(parseRoute('/')).toEqual({ name: 'home', prefillJoinCode: undefined })
    expect(parseRoute('/login')).toEqual({ name: 'login' })
    expect(parseRoute('/dashboard')).toEqual({ name: 'dashboard' })
    expect(parseRoute('/join/ABC')).toEqual({ name: 'join', roomId: 'ABC' })
    expect(parseRoute('/classroom/MATH-123')).toEqual({
      name: 'classroom',
      roomId: 'MATH-123',
    })
  })

  it('declares a unique literal path for every route it serves', () => {
    const paths = ROUTE_DEFINITIONS.map((definition) => definition.path)
    expect(new Set(paths).size).toBe(paths.length)
    expect(paths).toEqual(expect.arrayContaining(['/', '/login', '/dashboard']))
  })

  it('resolves account settings and separate create and join pages', () => {
    expect(parseRoute('/account')).toEqual({ name: 'account' })
    expect(parseRoute('/create')).toEqual({ name: 'create' })
    expect(parseRoute('/join')).toEqual({ name: 'join', roomId: undefined })
    expect(parseRoute('/join/a%2')).toEqual({ name: 'join', roomId: 'a%2' })
  })

  it('parses the concrete form of every declared route path', () => {
    for (const definition of ROUTE_DEFINITIONS) {
      const concrete = definition.path.replace(':roomId', 'ABC')
      expect(parseRoute(concrete).name, concrete).toBe(definition.name)
    }
  })
})
