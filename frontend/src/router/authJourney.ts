import { ROUTE_PATHS } from './routePaths.ts'

/**
 * Accept only a same-origin path as the post-authentication destination.
 * Anything else (absolute URLs, protocol-relative paths, backslash tricks,
 * the login page itself) falls back so it can never redirect off-site or loop.
 */
export function safeContinuation(raw: string | null, fallback: string, origin: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback
  try {
    const url = new URL(raw, origin)
    if (url.origin !== origin) return fallback
    if (url.pathname.startsWith('//') || url.pathname === ROUTE_PATHS.login || url.pathname === `${ROUTE_PATHS.login}/`) {
      return fallback
    }
    return url.pathname + url.search + url.hash
  } catch {
    return fallback
  }
}

/** The one central sign-in/register page, carrying a validated continuation. */
export function loginPath(next: string): string {
  return `${ROUTE_PATHS.login}?next=${encodeURIComponent(next)}`
}
