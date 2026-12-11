import { useEffect } from 'react'
import { PageBackdrop } from './components/Backdrop/PageBackdrop.tsx'
import { SkipLink } from './components/SkipLink.tsx'
import { ClassroomPage } from './pages/ClassroomPage.tsx'
import { DrawingToolsProvider } from './tools/DrawingToolsProvider.tsx'
import { DashboardPage } from './pages/Dashboard.tsx'
import { HomePage } from './pages/Home.tsx'
import { LoginPage } from './pages/Login.tsx'
import { VerifyEmailPage } from './pages/VerifyEmail.tsx'
import { useRouter } from './router/useRouter.ts'
import { normalizeRoomCode } from './store/classroomStore.ts'
import { ThemeProvider } from './store/ThemeProvider.tsx'
import { useClassroom } from './store/useClassroom.ts'
import './App.css'

function AppRoutes() {
  const route = useRouter()
  const { getRoomByCode } = useClassroom()

  const activeClassroomTitle =
    route.name === 'classroom'
      ? getRoomByCode(normalizeRoomCode(route.roomId))?.name ??
        `Room ${normalizeRoomCode(route.roomId)}`
      : ''

  useEffect(() => {
    const baseTitle = 'Mathematics Classroom'
    if (route.name === 'home') {
      document.title = `Home | ${baseTitle}`
    } else if (route.name === 'login') {
      // The tab names the page you are on. The nav calls it "Log in" and the page
      // heading is "Sign In"; a title saying "Profile & Role" matched neither.
      document.title = `Sign In | ${baseTitle}`
    } else if (route.name === 'dashboard') {
      document.title = `Classrooms | ${baseTitle}`
    } else if (route.name === 'join') {
      // Never put the invitation token in the document title: titles leak into
      // history, tab strips, and screenshots.
      document.title = `Join | ${baseTitle}`
    } else if (route.name === 'verifyEmail') {
      // No token in the title, for the same reason it is not in the path.
      document.title = `Verify email | ${baseTitle}`
    } else if (route.name === 'classroom') {
      document.title = `${activeClassroomTitle} | ${baseTitle}`
    }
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
        <DashboardPage />
      </>
    )
  }

  if (route.name === 'verifyEmail') {
    return (
      <>
        <SkipLink />
        <VerifyEmailPage token={route.token} />
      </>
    )
  }

  if (route.name === 'classroom') {
    return (
      <>
        <SkipLink />
        <DrawingToolsProvider>
          <ClassroomPage roomId={route.roomId} />
        </DrawingToolsProvider>
      </>
    )
  }

  if (route.name === 'join') {
    return (
      <>
        <SkipLink />
        <HomePage prefillJoinCode={route.roomId} isJoinLanding />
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

export default function App() {
  return (
    <ThemeProvider>
      {/* One backdrop for every page. Mounting it per page would mean several
          WebGL contexts and several animation loops, and the pages would drift. */}
      <PageBackdrop />
      <AppRoutes />
    </ThemeProvider>
  )
}
