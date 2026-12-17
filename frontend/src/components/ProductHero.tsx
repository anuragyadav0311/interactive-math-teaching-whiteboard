import { RouterLink } from '../router/Link.tsx'
import { ROUTE_PATHS } from '../router/routePaths.ts'
import { loginPath } from '../router/authJourney.ts'
import { useClassroom } from '../store/useClassroom.ts'
import { useTheme } from '../store/useTheme.ts'

interface ProductHeroProps {
  /** Heading level: the landing page owns the h1, a page that already has one uses h2. */
  headingLevel?: 1 | 2
  headingId?: string
  joinPath?: string
}

/**
 * The product's opening statement. It is shared so that a page reached without
 * an account — the landing page, and the create page a guest lands on — still
 * says what InkPlot is instead of dead-ending on a form.
 */
export function ProductHero({ headingLevel = 1, headingId, joinPath = '/join' }: ProductHeroProps) {
  const { isAuthenticated } = useClassroom()
  const { theme } = useTheme()
  const title = 'Work through math together.'
  return (
    <section className="product-hero" aria-labelledby={headingId ?? 'product-hero-title'}>
      <div className="product-hero-copy">
        {headingLevel === 1
          ? <h1 id={headingId ?? 'product-hero-title'}>{title}</h1>
          : <h2 id={headingId ?? 'product-hero-title'}>{title}</h2>}
        <p>Draw, graph, and explore equations on a shared whiteboard. Create a room for your class. Join a room with an invitation code and pick up from your saved board anytime.</p>
        <div className="product-actions">
          <RouterLink className="btn btn-primary"
            to={isAuthenticated ? ROUTE_PATHS.create : loginPath(ROUTE_PATHS.create)}>Create room</RouterLink>
          <RouterLink className="btn btn-secondary" to={joinPath}>Join a room</RouterLink>
        </div>
        {!isAuthenticated && headingLevel === 1
          ? <RouterLink className="text-link" to={`${ROUTE_PATHS.login}?mode=register`}>Create an account</RouterLink>
          : null}
      </div>
      <figure className="product-preview">
        <img src={theme === 'dark' ? '/workspace-preview-dark.webp' : '/workspace-preview.webp'}
          alt="An InkPlot board with a plotted parabola and a math equation" width="1100" height="625" />
        <figcaption>A shared board in InkPlot</figcaption>
      </figure>
    </section>
  )
}
