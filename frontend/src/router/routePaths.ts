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

// One table for every page the app can render. Internal links use these paths
// verbatim, so a target is either declared here or it does not exist. Kept free
// of DOM APIs: the Vite config imports it to emit one page per static route.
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
  { name: 'account', path: '/account', matches: (path) => path === '/account' },
  { name: 'create', path: '/create', matches: (path) => path === '/create' },
  { name: 'join', path: '/join', matches: (path) => path === '/join' },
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
