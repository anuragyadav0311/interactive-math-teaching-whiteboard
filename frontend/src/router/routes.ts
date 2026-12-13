export type ParsedRoute =
  | { name: 'home'; prefillJoinCode?: string }
  | { name: 'login' }
  | { name: 'dashboard' }
  | { name: 'account' }
  | { name: 'create' }
  | { name: 'classroom'; roomId: string }
  | { name: 'join'; roomId?: string }
  | { name: 'verifyEmail'; token: string }

export type RouteName = ParsedRoute['name']

export interface RouteDefinition {
  name: RouteName
  /** Canonical URL path. Static pages use the exact target of their links. */
  path: string
  matches: (cleanPath: string) => boolean
}

// One table for every page the app can render. Internal links use these paths
// verbatim, so a target is either declared here or it does not exist.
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

export function parseRoute(pathname: string, search = ''): ParsedRoute {
  const cleanPath = pathname.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(search)
  const prefillJoinCode = params.get('room') ?? undefined

  const definition = ROUTE_DEFINITIONS.find((route) => route.matches(cleanPath))

  switch (definition?.name) {
    case 'login':
      return { name: 'login' }
    case 'dashboard':
      return { name: 'dashboard' }
    case 'account':
      return { name: 'account' }
    case 'create':
      return { name: 'create' }
    case 'verifyEmail':
      // The token is read from the query string and never put in the path: a
      // path segment ends up in history and in any screenshot of the address bar.
      return { name: 'verifyEmail', token: params.get('token') ?? '' }
    case 'classroom':
      return {
        name: 'classroom',
        roomId: decodeSegment(cleanPath.split('/')[2] ?? ''),
      }
    case 'join':
      return {
        name: 'join',
        roomId: decodeSegment(cleanPath.split('/')[2] ?? '') || undefined,
      }
    default:
      return { name: 'home', prefillJoinCode }
  }
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export function navigateTo(path: string, replace = false): void {
  if (typeof window === 'undefined') return
  if (replace) {
    window.history.replaceState(null, '', path)
  } else {
    window.history.pushState(null, '', path)
  }
  window.dispatchEvent(new PopStateEvent('popstate'))
}
