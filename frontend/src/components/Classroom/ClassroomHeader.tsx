import type { RefObject } from 'react'
import { RouterLink } from '../../router/Link.tsx'
import type { SocketConnectionStatus } from '../../services/websocket.ts'
import { countOnlineAdmittedMembers } from '../../store/presence.ts'
import type { LessonSaveState } from '../../store/lessonPersistence.ts'
import type { ClassroomRoom } from '../../types/classroom.ts'
import type { UserRole } from '../../types/permissions.ts'
import { ThemeToggle } from '../ThemeToggle.tsx'
import { LessonSaveStatus } from './LessonSaveStatus.tsx'

interface ClassroomHeaderProps {
  room: ClassroomRoom
  viewerRole: UserRole
  canViewerWrite: boolean
  isAuthenticated: boolean
  connectionStatus: SocketConnectionStatus
  isSidebarOpen: boolean
  sidebarId: string
  /** Lets the page return focus here after the roster panel is dismissed. */
  sidebarToggleRef?: RefObject<HTMLButtonElement | null>
  onToggleSidebar: () => void
  onLeaveRoom: () => void
  /** Students only: raise or cancel a request for help / board access. */
  canRaiseHand: boolean
  myRequestPending: boolean
  onRaiseHand: () => void
  onLowerHand: () => void
  /** Educators only: how many students are waiting on a decision. */
  pendingRequestCount: number
  /**
   * Owner-educators only: the durable-copy status. Absent for students and for
   * anyone who cannot write the saved lesson.
   */
  lessonSave?: { state: LessonSaveState; onSaveNow: () => void } | null
}

function getSyncLabel(
  isAuthenticated: boolean,
  status: SocketConnectionStatus,
): { text: string; dotClass: string } {
  if (!isAuthenticated) {
    return { text: 'Not signed in', dotClass: 'sync-dot-off' }
  }
  if (status === 'connected') {
    return { text: 'Live Sync', dotClass: 'sync-dot-live' }
  }
  if (status === 'reconnecting' || status === 'connecting') {
    return {
      text: status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…',
      dotClass: 'sync-dot-warn',
    }
  }
  return { text: 'Disconnected', dotClass: 'sync-dot-off' }
}

export function ClassroomHeader({
  room,
  viewerRole,
  canViewerWrite,
  isAuthenticated,
  connectionStatus,
  isSidebarOpen,
  sidebarId,
  sidebarToggleRef,
  onToggleSidebar,
  onLeaveRoom,
  canRaiseHand,
  myRequestPending,
  onRaiseHand,
  onLowerHand,
  pendingRequestCount,
  lessonSave = null,
}: ClassroomHeaderProps) {
  const admittedMembers = room.members.filter(
    (member) => member.admissionStatus === 'ADMITTED',
  )
  const waitingCount = room.members.filter(
    (member) => member.admissionStatus !== 'ADMITTED',
  ).length
  // Shared with the presence reducer so the number the educator reads is the
  // same one the regression tests assert on.
  const onlineCount = countOnlineAdmittedMembers(room)
  const syncMeta = getSyncLabel(isAuthenticated, connectionStatus)

  return (
    <header className="classroom-header">
      <div className="classroom-header-left">
        <RouterLink to="/dashboard" className="brand-link" aria-label="Back to classrooms">
          <span className="brand-mark" aria-hidden="true">
            ∑
          </span>
          <span className="brand-text-compact">Mathematics Classroom</span>
        </RouterLink>

        <div className="room-title-meta">
          <span className="room-code-chip">{room.roomCode}</span>
          <h1 className="room-header-title">{room.name}</h1>
        </div>
      </div>

      <div className="classroom-header-right">
        {lessonSave ? (
          <LessonSaveStatus
            state={lessonSave.state}
            onSaveNow={lessonSave.onSaveNow}
          />
        ) : null}

        <span className="sync-status-pill" role="status">
          <span className={`status-dot ${syncMeta.dotClass}`} aria-hidden="true" />
          {syncMeta.text}
        </span>

        <span
          className={
            canViewerWrite ? 'access-badge access-badge-write' : 'access-badge access-badge-view'
          }
        >
          {viewerRole === 'EDUCATOR'
            ? 'Educator · Full Board'
            : canViewerWrite
              ? 'Student · Write Enabled'
              : 'Student · View Only'}
        </span>


        {canRaiseHand ? (
          <button
            type="button"
            className={
              myRequestPending
                ? 'btn btn-request is-pending btn-sm'
                : 'btn btn-secondary btn-sm'
            }
            aria-pressed={myRequestPending}
            onClick={myRequestPending ? onLowerHand : onRaiseHand}
          >
            {myRequestPending ? 'Hand raised · Cancel' : 'Raise hand'}
          </button>
        ) : null}

        <button
          ref={sidebarToggleRef}
          type="button"
          className="btn btn-secondary btn-sm"
          aria-expanded={isSidebarOpen}
          aria-controls={sidebarId}
          onClick={onToggleSidebar}
        >
          Students ({onlineCount}/{admittedMembers.length})
          {viewerRole === 'EDUCATOR' && pendingRequestCount > 0 ? (
            <span className="request-alert-chip">
              {pendingRequestCount} request{pendingRequestCount === 1 ? '' : 's'}
            </span>
          ) : null}
          {viewerRole === 'EDUCATOR' && waitingCount > 0 ? (
            <span className="waiting-alert-chip">{waitingCount} waiting</span>
          ) : null}
        </button>

        <ThemeToggle />

        <button type="button" className="btn btn-ghost btn-sm" onClick={onLeaveRoom}>
          Leave
        </button>
      </div>
    </header>
  )
}
