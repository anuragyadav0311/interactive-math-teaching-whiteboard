import { lazy, Suspense, useEffect } from 'react'
import { PageBackdrop } from './components/Backdrop/PageBackdrop.tsx'
import { SkipLink } from './components/SkipLink.tsx'
import { DashboardPage } from './pages/Dashboard.tsx'
import { HomePage } from './pages/Home.tsx'
import { LoginPage } from './pages/Login.tsx'
import { VerifyEmailPage } from './pages/VerifyEmail.tsx'
import { AccountPage } from './pages/Account.tsx'
import { CreateRoomPage } from './pages/Create.tsx'
import { RoomEntryPage } from './pages/RoomEntry.tsx'
import { useRouter } from './router/useRouter.ts'
import { PAGE_META } from './router/pageMeta.ts'
import { normalizeRoomCode } from './store/classroomStore.ts'
import { ThemeProvider } from './store/ThemeProvider.tsx'
import { useClassroom } from './store/useClassroom.ts'
import './App.css'
import './ProductPages.css'

const LazyClassroom = lazy(async () => {
  const [{ ClassroomPage }, { DrawingToolsProvider }] = await Promise.all([
    import('./pages/ClassroomPage.tsx'),
    import('./tools/DrawingToolsProvider.tsx'),
  ])
  return {
    default: function ClassroomRoute({ roomId }: { roomId: string }) {
      return (
        <DrawingToolsProvider>
          <ClassroomPage roomId={roomId} />
        </DrawingToolsProvider>
      )
    },
  }
})

function AppRoutes({ route }: { route: ReturnType<typeof useRouter> }) {
  const { getRoomByCode, currentUser } = useClassroom()

  const activeClassroomTitle =
    route.name === 'classroom'
      ? getRoomByCode(normalizeRoomCode(route.roomId))?.name ??
        `Room ${normalizeRoomCode(route.roomId)}`
      : ''

  useEffect(() => {
    // A room title comes from the lesson, and never carries an invitation token:
    // titles leak into history, tab strips and screenshots. Every other page reads
    // the same title the build wrote into its own document.
    document.title =
      route.name === 'classroom'
        ? `${activeClassroomTitle} | InkPlot`
        : PAGE_META[route.name].title
  }, [route, activeClassroomTitle])

  if (route.name === 'login') {
    return (
      <>
        <SkipLink />
        <LoginPage />
      </>
    )
  }

  if (route.name === 'dashboard') {
    return (
      <>
        <SkipLink />
        <DashboardPage key={currentUser.id} />
      </>
    )
  }

  if (route.name === 'account') {
    return <><SkipLink /><AccountPage /></>
  }

  if (route.name === 'create') {
    return <><SkipLink /><CreateRoomPage key="create" /></>
  }

  if (route.name === 'verifyEmail') {
    return (
      <>
        <SkipLink />
        <VerifyEmailPage key={route.token} token={route.token} />
      </>
    )
  }

  if (route.name === 'classroom') {
    return (
      <>
        <SkipLink />
        <Suspense
          fallback={
            <div className="page-shell">
              <main id="main-content" tabIndex={-1} className="page-main product-form-main">
                <section className="card product-state" role="status" aria-live="polite">
                  <p className="muted-copy">Opening room…</p>
                </section>
              </main>
            </div>
          }
        >
          {/* Do not carry the previous account's live board across a session change. */}
          <LazyClassroom key={currentUser.id} roomId={route.roomId} />
        </Suspense>
      </>
    )
  }

  if (route.name === 'join') {
    return (
      <>
        <SkipLink />
        <RoomEntryPage key={route.roomId ?? 'join'} mode="join" invite={route.roomId} />
      </>
    )
  }

  return (
    <>
      <SkipLink />
      <HomePage prefillJoinCode={route.prefillJoinCode} />
    </>
  )
}

function AppShell() {
  const route = useRouter()
  return (
    <>
      {/* One backdrop for every page. Mounting it per page would mean several
          WebGL contexts and several animation loops, and the pages would drift. */}
      <PageBackdrop />
      <AppRoutes route={route} />
    </>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <AppShell />
    </ThemeProvider>
  )
}
