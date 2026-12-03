import { useEffect } from 'react'
import { ClassroomPage } from './pages/ClassroomPage.tsx'
import { DashboardPage } from './pages/Dashboard.tsx'
import { HomePage } from './pages/Home.tsx'
import { LoginPage } from './pages/Login.tsx'
import { useRouter } from './router/useRouter.ts'
import { normalizeRoomCode } from './store/classroomStore.ts'
import { useClassroom } from './store/useClassroom.ts'
import './App.css'

function App() {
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
      document.title = `Profile & Role | ${baseTitle}`
    } else if (route.name === 'dashboard') {
      document.title = `Classrooms | ${baseTitle}`
    } else if (route.name === 'join') {
      // Never put the invitation token in the document title: titles leak into
      // history, tab strips, and screenshots.
      document.title = `Join | ${baseTitle}`
    } else if (route.name === 'classroom') {
      document.title = `${activeClassroomTitle} | ${baseTitle}`
    }
  }, [route, activeClassroomTitle])

  if (route.name === 'login') {
    return <LoginPage />
  }

  if (route.name === 'dashboard') {
    return <DashboardPage />
  }

  if (route.name === 'classroom') {
    return <ClassroomPage roomId={route.roomId} />
  }

  if (route.name === 'join') {
    return <HomePage prefillJoinCode={route.roomId} isJoinLanding />
  }

  return <HomePage prefillJoinCode={route.prefillJoinCode} />
}

export default App
