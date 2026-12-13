import { RouterLink } from '../../router/Link.tsx'
import { routePath } from '../../router/routes.ts'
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
        <RouterLink className="brand-link" to={routePath('home')} aria-current={currentPage === 'home' ? 'page' : undefined}>
          <span className="brand-mark" aria-hidden="true">∑</span>
          <span className="brand-text">InkPlot</span>
        </RouterLink>

        <nav className="site-nav" aria-label="Primary">
          <ul className="site-nav-list">
            {isAuthenticated ? <li><RouterLink to={routePath('dashboard')} className="nav-link"
              aria-current={currentPage === 'dashboard' ? 'page' : undefined}>Dashboard</RouterLink></li> : null}
            <li><RouterLink to={routePath('join')} className="nav-link"
              aria-current={currentPage === 'join' ? 'page' : undefined}>Join room</RouterLink></li>
            {authReady ? <li><RouterLink to={routePath(isAuthenticated ? 'account' : 'login')} className="nav-link"
              aria-current={currentPage === (isAuthenticated ? 'account' : 'login') ? 'page' : undefined}>
              {isAuthenticated ? 'Account' : 'Sign in'}
            </RouterLink></li> : null}
          </ul>
        </nav>

        <ThemeToggle />
      </div>
    </header>
  )
}
