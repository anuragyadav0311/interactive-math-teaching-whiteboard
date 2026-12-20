import { BrandMark } from './BrandMark.tsx'
import { RouterLink } from '../../router/Link.tsx'
import { ROUTE_PATHS } from '../../router/routePaths.ts'
import { ThemeToggle } from '../ThemeToggle.tsx'
import { useClassroom } from '../../store/useClassroom.ts'

interface SiteHeaderProps {
  currentPage: 'home' | 'dashboard' | 'login' | 'join' | 'create' | 'account' | 'verifyEmail'
}

export function SiteHeader({ currentPage }: SiteHeaderProps) {
  const { isAuthenticated, authReady } = useClassroom()

  return (
    <header className="site-header product-header">
      <div className="site-header-inner">
        <RouterLink
          className="brand-link"
          to={ROUTE_PATHS.home}
          aria-current={currentPage === 'home' ? 'page' : undefined}
        >
          <BrandMark />
          <span className="brand-text">InkPlot</span>
        </RouterLink>

        <nav className="site-nav" aria-label="Primary">
          <ul className="site-nav-list">
            {isAuthenticated ? (
              <li>
                <RouterLink
                  to={ROUTE_PATHS.dashboard}
                  className="nav-link"
                  aria-current={currentPage === 'dashboard' ? 'page' : undefined}
                >
                  Dashboard
                </RouterLink>
              </li>
            ) : null}
            <li>
              <RouterLink
                to={ROUTE_PATHS.join}
                className="nav-link"
                aria-current={currentPage === 'join' ? 'page' : undefined}
              >
                Join
              </RouterLink>
            </li>
            {authReady ? (
              <li>
                <RouterLink
                  to={isAuthenticated ? ROUTE_PATHS.account : ROUTE_PATHS.login}
                  className="nav-link"
                  aria-current={currentPage === (isAuthenticated ? 'account' : 'login') ? 'page' : undefined}
                >
                  {isAuthenticated ? 'Account' : 'Sign in'}
                </RouterLink>
              </li>
            ) : null}
          </ul>
        </nav>

        <ThemeToggle />
      </div>
    </header>
  )
}
