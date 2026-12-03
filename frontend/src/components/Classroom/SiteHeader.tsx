import { RouterLink } from '../../router/Link.tsx'
import { ThemeToggle } from '../ThemeToggle.tsx'
import { useClassroom } from '../../store/useClassroom.ts'

interface SiteHeaderProps {
  currentPage: 'home' | 'dashboard' | 'login' | 'join'
}

export function SiteHeader({ currentPage }: SiteHeaderProps) {
  const { currentUser, isAuthenticated } = useClassroom()

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <RouterLink className="brand-link" to="/">
          <span className="brand-mark" aria-hidden="true">
            ∑
          </span>
          <span className="brand-text">Mathematics Classroom</span>
        </RouterLink>

        <nav className="site-nav" aria-label="Primary">
          <ul className="site-nav-list">
            <li>
              <RouterLink
                to="/"
                className="nav-link"
                aria-current={currentPage === 'home' ? 'page' : undefined}
              >
                Home
              </RouterLink>
            </li>
            <li>
              <RouterLink
                to="/dashboard"
                className="nav-link"
                aria-current={currentPage === 'dashboard' ? 'page' : undefined}
              >
                Classrooms
              </RouterLink>
            </li>
            <li>
              <RouterLink
                to="/login"
                className="nav-link"
                aria-current={currentPage === 'login' ? 'page' : undefined}
              >
                {isAuthenticated ? 'Account' : 'Sign In'}
              </RouterLink>
            </li>
          </ul>
        </nav>

        <ThemeToggle />

        <div className="user-pill" aria-label="Signed in user">
          <span className="user-avatar" aria-hidden="true">
            {currentUser.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="user-meta">
            <span className="user-name">{currentUser.name}</span>
            <span className="user-role-tag">
              {isAuthenticated
                ? currentUser.role === 'EDUCATOR'
                  ? 'Educator'
                  : 'Student'
                : 'Not signed in'}
            </span>
          </span>
        </div>
      </div>
    </header>
  )
}
