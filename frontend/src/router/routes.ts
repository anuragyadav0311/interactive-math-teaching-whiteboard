import {
  ROUTE_DEFINITIONS,
  ROUTE_PATHS,
  type RouteDefinition,
  type RouteName,
} from './routePaths.ts'

export { ROUTE_DEFINITIONS, ROUTE_PATHS, type RouteDefinition, type RouteName }

export type ParsedRoute =
  | { name: 'home'; prefillJoinCode?: string }
  | { name: 'login' }
  | { name: 'dashboard' }
  | { name: 'account' }
  | { name: 'create' }
  | { name: 'classroom'; roomId: string }
  | { name: 'join'; roomId?: string }
  | { name: 'verifyEmail'; token: string }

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
  // A redirect started from a mount effect (for example a signed-out /create
  // visit) runs before the router's own listener is attached. Dispatch on the
  // next task so the route update is never lost.
  window.setTimeout(() => window.dispatchEvent(new PopStateEvent('popstate')), 0)
}
