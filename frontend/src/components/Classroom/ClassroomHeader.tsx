import type { RefObject } from 'react'
import { RouterLink } from '../../router/Link.tsx'
import { ROUTE_PATHS } from '../../router/routePaths.ts'
import type { SocketConnectionStatus } from '../../services/websocket.ts'
import { countOnlineAdmittedMembers } from '../../store/presence.ts'
import type { LessonSaveState } from '../../store/lessonPersistence.ts'
import type { ClassroomRoom } from '../../types/classroom.ts'
import { ThemeToggle } from '../ThemeToggle.tsx'
import { Icon } from '../ui/Icon.tsx'
import { LessonSaveStatus } from './LessonSaveStatus.tsx'

interface ClassroomHeaderProps {
  room: ClassroomRoom
  isHostViewer: boolean
  canViewerWrite: boolean
  isAuthenticated: boolean
  connectionStatus: SocketConnectionStatus
  isSidebarOpen: boolean
  sidebarId: string
  /** Lets the page return focus here after the roster panel is dismissed. */
  sidebarToggleRef?: RefObject<HTMLButtonElement | null>
  onToggleSidebar: () => void
  onInvite: () => void
  onLeaveRoom: () => void
  onReconnect: () => void
  /** True when the credential was refused; retrying requires a fresh sign-in. */
  authRequired?: boolean
  onSignInAgain?: () => void
  /** Students only: raise or cancel a request for help / board access. */
  canRaiseHand: boolean
  myRequestPending: boolean
  onRaiseHand: () => void
  onLowerHand: () => void
  /** Host only: how many people are waiting on a decision. */
  pendingRequestCount: number
  /**
   * Host only: the durable-copy status. Absent for participants and for anyone
   * who cannot write the saved lesson.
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
  isHostViewer,
  canViewerWrite,
  isAuthenticated,
  connectionStatus,
  isSidebarOpen,
  sidebarId,
  sidebarToggleRef,
  onToggleSidebar,
  onInvite,
  onLeaveRoom,
  onReconnect,
  authRequired = false,
  onSignInAgain,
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
        <RouterLink to={ROUTE_PATHS.dashboard} className="brand-link" aria-label="Back to classrooms">
          <span className="brand-mark" aria-hidden="true">
            ∑
          </span>
          <span className="brand-text-compact">InkPlot</span>
        </RouterLink>

        <div className="room-title-meta">
          <span className="room-code-chip">{room.roomCode}</span>
          <h1 className="room-header-title">{room.name}</h1>
        </div>
      </div>

      <div className="classroom-header-right">
        {/* Save state and socket state are two halves of one question — "is my
            work safe and is everyone seeing it?" — so they share one compact
            cluster instead of two competing pills. */}
        <div className="header-status" role="group" aria-label="Save and sync status">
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
          {isAuthenticated && connectionStatus !== 'connected' ? (
            authRequired ? (
              <RouterLink
                to={ROUTE_PATHS.login}
                className="btn btn-secondary btn-sm sync-reconnect-btn"
                onClick={onSignInAgain}
              >
                Sign in again
              </RouterLink>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm sync-reconnect-btn"
                onClick={onReconnect}
              >
                Reconnect
              </button>
            )
          ) : null}
        </div>

        <span
          className={
            canViewerWrite ? 'access-badge access-badge-write' : 'access-badge access-badge-view'
          }
        >
          {isHostViewer
            ? 'Host · Full board'
            : canViewerWrite
              ? 'Participant · Can edit'
              : 'Participant · View only'}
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
            <Icon name="hand" size={14} />
            {myRequestPending ? 'Hand raised · Cancel' : 'Raise hand'}
          </button>
        ) : null}

        <button
          ref={sidebarToggleRef}
          type="button"
          className={isSidebarOpen ? 'btn btn-secondary btn-sm is-open' : 'btn btn-secondary btn-sm'}
          aria-expanded={isSidebarOpen}
          aria-controls={sidebarId}
          onClick={onToggleSidebar}
        >
          <Icon name="people" size={14} />
          <span className="roster-toggle-label">
            People ({onlineCount}/{admittedMembers.length})
          </span>
          {isHostViewer && pendingRequestCount > 0 ? (
            <span className="request-alert-chip">
              {pendingRequestCount} request{pendingRequestCount === 1 ? '' : 's'}
            </span>
          ) : null}
          {isHostViewer && waitingCount > 0 ? (
            <span className="waiting-alert-chip">{waitingCount} waiting</span>
          ) : null}
          <Icon name="chevronDown" size={14} className="roster-toggle-chevron" />
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-sm header-invite-btn"
          onClick={onInvite}
          aria-label={`Invite people to ${room.name}`}
        >
          <Icon name="share" size={14} />
          Invite
        </button>

        <ThemeToggle />

        <button type="button" className="btn btn-ghost btn-sm" onClick={onLeaveRoom}>
          Leave
        </button>
      </div>
    </header>
  )
}
