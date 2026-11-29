export type ParsedRoute =
  | { name: 'home'; prefillJoinCode?: string }
  | { name: 'login' }
  | { name: 'dashboard' }
  | { name: 'classroom'; roomId: string }
  | { name: 'join'; roomId: string }

export function parseRoute(pathname: string, search = ''): ParsedRoute {
  const cleanPath = pathname.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(search)
  const prefillJoinCode = params.get('room') ?? undefined

  if (cleanPath === '/' || cleanPath === '') {
    return { name: 'home', prefillJoinCode }
  }
  if (cleanPath === '/login') {
    return { name: 'login' }
  }
  if (cleanPath === '/dashboard') {
    return { name: 'dashboard' }
  }

  const classroomMatch = cleanPath.match(/^\/classroom\/([^/]+)$/)
  if (classroomMatch) {
    return { name: 'classroom', roomId: decodeURIComponent(classroomMatch[1]) }
  }

  const joinMatch = cleanPath.match(/^\/join\/([^/]+)$/)
  if (joinMatch) {
    return { name: 'join', roomId: decodeURIComponent(joinMatch[1]) }
  }

  return { name: 'home', prefillJoinCode }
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
