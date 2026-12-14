import { ProductHero } from '../components/ProductHero.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'

export function HomePage({ prefillJoinCode }: { prefillJoinCode?: string }) {
  const joinPath = prefillJoinCode ? `/join/${encodeURIComponent(prefillJoinCode)}` : '/join'

  return (
    <div className="page-shell">
      <SiteHeader currentPage="home" />
      <main id="main-content" tabIndex={-1} className="page-main home-main">
        <ProductHero headingId="home-title" joinPath={joinPath} />
      </main>
    </div>
  )
}
