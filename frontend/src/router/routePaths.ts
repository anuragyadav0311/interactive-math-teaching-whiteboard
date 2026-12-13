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
    path: ROUTE_PATHS.home,
    matches: (cleanPath) => cleanPath === ROUTE_PATHS.home,
  },
  {
    name: 'login',
    path: ROUTE_PATHS.login,
    matches: (cleanPath) => cleanPath === ROUTE_PATHS.login,
  },
  {
    name: 'dashboard',
    path: ROUTE_PATHS.dashboard,
    matches: (cleanPath) => cleanPath === ROUTE_PATHS.dashboard,
  },
  {
    name: 'account',
    path: ROUTE_PATHS.account,
    matches: (cleanPath) => cleanPath === ROUTE_PATHS.account,
  },
  {
    name: 'create',
    path: ROUTE_PATHS.create,
    matches: (cleanPath) => cleanPath === ROUTE_PATHS.create,
  },
  {
    name: 'join',
    path: ROUTE_PATHS.join,
    matches: (cleanPath) => cleanPath === ROUTE_PATHS.join,
  },
  {
    name: 'verifyEmail',
    path: ROUTE_PATHS.verifyEmail,
    matches: (cleanPath) => cleanPath === ROUTE_PATHS.verifyEmail,
  },
  {
    name: 'classroom',
    path: '/classroom/:roomId',
    matches: (cleanPath) => /^\/classroom\/[^/]+$/.test(cleanPath),
  },
  {
    name: 'join',
    path: `${ROUTE_PATHS.join}/:roomId`,
    matches: (cleanPath) => /^\/join\/[^/]+$/.test(cleanPath),
  },
]
