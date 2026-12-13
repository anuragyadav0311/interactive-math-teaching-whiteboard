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

/** Canonical path for a page segment; `page()` keeps one path format. */
const page = (segment: string): string => `/${segment}`

// One table for every page the app can render. Internal links use these paths
// verbatim, so a target is either declared here or it does not exist. Kept free
// of DOM APIs: the Vite config imports it to emit one page per static route.
export const ROUTE_DEFINITIONS: RouteDefinition[] = [
  {
    name: 'home',
    path: page(''),
    matches: (cleanPath) => cleanPath === '/',
  },
  {
    name: 'login',
    path: page('login'),
    matches: (cleanPath) => cleanPath === page('login'),
  },
  {
    name: 'dashboard',
    path: page('dashboard'),
    matches: (cleanPath) => cleanPath === page('dashboard'),
  },
  { name: 'account', path: page('account'), matches: (path) => path === page('account') },
  { name: 'create', path: page('create'), matches: (path) => path === page('create') },
  { name: 'join', path: page('join'), matches: (path) => path === page('join') },
  {
    name: 'verifyEmail',
    path: page('verify-email'),
    matches: (cleanPath) => cleanPath === page('verify-email'),
  },
  {
    name: 'classroom',
    path: `${page('classroom')}/:roomId`,
    matches: (cleanPath) => /^\/classroom\/[^/]+$/.test(cleanPath),
  },
  {
    name: 'join',
    path: `${page('join')}/:roomId`,
    matches: (cleanPath) => /^\/join\/[^/]+$/.test(cleanPath),
  },
]
