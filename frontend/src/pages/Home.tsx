import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import { routePath } from '../router/routes.ts'
import { useClassroom } from '../store/useClassroom.ts'
import { useTheme } from '../store/useTheme.ts'

export function HomePage({ prefillJoinCode }: { prefillJoinCode?: string }) {
  const { isAuthenticated } = useClassroom()
  const { theme } = useTheme()
  const joinPath = prefillJoinCode ? `${routePath('join')}/${encodeURIComponent(prefillJoinCode)}` : routePath('join')

  return (
    <div className="page-shell">
      <SiteHeader currentPage="home" />
      <main id="main-content" tabIndex={-1} className="page-main home-main">
        <section className="product-hero" aria-labelledby="home-title">
          <div className="product-hero-copy">
            <h1 id="home-title">Work through math together.</h1>
            <p>Draw, graph, and explore equations on a shared whiteboard. Invite others into a room and pick up from your saved board anytime.</p>
            <div className="product-actions">
              <RouterLink className="btn btn-primary" to={routePath('create')}>Create room</RouterLink>
              <RouterLink className="btn btn-secondary" to={joinPath}>Join room</RouterLink>
            </div>
            {!isAuthenticated ? <RouterLink className="text-link" to="/login?mode=register">Create an account</RouterLink> : null}
          </div>
          <figure className="product-preview">
            <img src={theme === 'dark' ? '/workspace-preview-dark.webp' : '/workspace-preview.webp'}
              alt="An InkPlot board with a plotted parabola and a math equation" width="1100" height="625" />
            <figcaption>A shared board in InkPlot</figcaption>
          </figure>
        </section>
      </main>
    </div>
  )
}
