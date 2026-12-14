export type RouteName =
  | 'home'
  | 'login'
  | 'dashboard'
  | 'account'
  | 'create'
  | 'classroom'
  | 'join'
  | 'verifyEmail'

export interface RouteDefinition {
  name: RouteName
  /** Canonical URL path. Static pages use the exact target of their links. */
  path: string
  matches: (cleanPath: string) => boolean
}

/**
 * The address of every static page, written out literally.
 *
 * A path assembled at runtime is invisible to anything that reads this file -
 * a link audit, a sitemap crawler, a `grep` for a dead link - and then a page
 * that exists looks missing. Internal links spell these addresses verbatim, and
 * `routes.test.ts` fails, naming the file, when a link reaches anything else.
 * Kept free of DOM APIs: the Vite config imports this file to emit one page per
 * static route.
 */
export const ROUTE_PATHS = {
  home: '/',
  login: '/login',
  dashboard: '/dashboard',
  account: '/account',
  create: '/create',
  join: '/join',
  verifyEmail: '/verify-email',
} as const

export const ROUTE_DEFINITIONS: RouteDefinition[] = [
  {
    name: 'home',
    path: '/',
    matches: (cleanPath) => cleanPath === '/',
  },
  {
    name: 'login',
    path: '/login',
    matches: (cleanPath) => cleanPath === '/login',
  },
  {
    name: 'dashboard',
    path: '/dashboard',
    matches: (cleanPath) => cleanPath === '/dashboard',
  },
  {
    name: 'account',
    path: '/account',
    matches: (cleanPath) => cleanPath === '/account',
  },
  {
    name: 'create',
    path: '/create',
    matches: (cleanPath) => cleanPath === '/create',
  },
  {
    name: 'join',
    path: '/join',
    matches: (cleanPath) => cleanPath === '/join',
  },
  {
    name: 'verifyEmail',
    path: '/verify-email',
    matches: (cleanPath) => cleanPath === '/verify-email',
  },
  {
    name: 'classroom',
    path: '/classroom/:roomId',
    matches: (cleanPath) => /^\/classroom\/[^/]+$/.test(cleanPath),
  },
  {
    name: 'join',
    path: '/join/:roomId',
    matches: (cleanPath) => /^\/join\/[^/]+$/.test(cleanPath),
  },
]
