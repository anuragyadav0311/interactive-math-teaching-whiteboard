import { RouterLink } from '../router/Link.tsx'
import { ROUTE_PATHS } from '../router/routePaths.ts'
import { loginPath } from '../router/authJourney.ts'
import { useClassroom } from '../store/useClassroom.ts'
import { Icon } from './ui/Icon.tsx'
import { InteractiveParabolaHero } from './InteractiveParabolaHero.tsx'

interface ProductHeroProps {
  /** Heading level: the landing page owns the h1, a page that already has one uses h2. */
  headingLevel?: 1 | 2
  headingId?: string
  joinPath?: string
}

const FEATURES = [
  {
    icon: 'pen' as const,
    title: 'Draw freely',
    description: 'Sketch a diagram, underline a step, or work out an idea by hand.',
  },
  {
    icon: 'graph' as const,
    title: 'Explore mathematics',
    description: 'Typeset equations, plot curves and explore how a changing bound affects an integral.',
  },
  {
    icon: 'people' as const,
    title: 'Work together',
    description: 'Invite people to your board, choose who can edit, and return to saved work.',
  },
] as const

/**
 * The product's opening statement and lightweight interactive illustration.
 */
export function ProductHero({ headingLevel = 1, headingId, joinPath = '/join' }: ProductHeroProps) {
  const { isAuthenticated } = useClassroom()
  const title = 'A shared space for mathematics.'
  const id = headingId ?? 'product-hero-title'

  return (
    <div className="home-stack">
      <section className="product-hero" aria-labelledby={id}>
        <div className="product-hero-copy">
          <p className="home-eyebrow">The collaborative math workspace</p>
          {headingLevel === 1
            ? <h1 id={id}>{title}</h1>
            : <h2 id={id}>{title}</h2>}
          <p>
            Write equations. Explore graphs. Solve problems together.
          </p>
          <div className="product-actions">
            <RouterLink
              className="btn btn-primary"
              to={isAuthenticated ? ROUTE_PATHS.create : loginPath(ROUTE_PATHS.create)}
            >
              Create a room
            </RouterLink>
            <RouterLink className="btn btn-secondary" to={joinPath}>
              Join a room
            </RouterLink>
          </div>
          {!isAuthenticated && headingLevel === 1 ? (
            <RouterLink className="text-link home-register-link" to={`${ROUTE_PATHS.login}?mode=register`}>
              Create an account
            </RouterLink>
          ) : null}
        </div>
        <InteractiveParabolaHero />
      </section>

      <section className="home-features" aria-label="Core capabilities">
        {FEATURES.map((feature) => (
          <div key={feature.title} className="home-feature-item">
            <span className="home-feature-icon" aria-hidden="true">
              <Icon name={feature.icon} size={18} />
            </span>
            <h2>{feature.title}</h2>
            <p>{feature.description}</p>
          </div>
        ))}
      </section>
    </div>
  )
}
