import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { RouterLink } from '../../router/Link.tsx'
import type { SocketConnectionStatus } from '../../services/websocket.ts'
import { countOnlineAdmittedMembers } from '../../store/presence.ts'
import type { ClassroomRoom } from '../../types/classroom.ts'
import type { UserRole } from '../../types/permissions.ts'
import { ThemeToggle } from '../ThemeToggle.tsx'
import { buildSessionActions } from './classroomChrome.ts'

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
  onOpenShare: () => void
  onLeaveRoom: () => void
  onEndSession: () => void
  /** Students only: raise or cancel a request for help / board access. */
  canRaiseHand: boolean
  myRequestPending: boolean
  onRaiseHand: () => void
  onLowerHand: () => void
  /** Educators only: how many students are waiting on a decision. */
  pendingRequestCount: number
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
  onOpenShare,
  onLeaveRoom,
  onEndSession,
  canRaiseHand,
  myRequestPending,
  onRaiseHand,
  onLowerHand,
  pendingRequestCount,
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

  // Session controls are teacher-only and disclosed from a labelled panel rather
  // than sitting as peers of the primary classroom controls (roadmap M4:
  // progressive disclosure, teacher-only controls visibly distinct).
  const sessionActions = buildSessionActions({ viewerRole, roomActive: room.active })
  const [isSessionMenuOpen, setIsSessionMenuOpen] = useState(false)
  const menuWrapperRef = useRef<HTMLDivElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const sessionMenuId = useId()

  useEffect(() => {
    if (!isSessionMenuOpen) return

    const close = (returnFocus: boolean) => {
      setIsSessionMenuOpen(false)
      if (returnFocus) menuButtonRef.current?.focus()
    }

    const onPointerDown = (event: PointerEvent) => {
      if (menuWrapperRef.current?.contains(event.target as Node)) return
      close(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // A modal dialog owns Escape while it is open.
      if (document.querySelector('dialog[open]')) return
      event.stopPropagation()
      close(true)
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [isSessionMenuOpen])

  const runSessionAction = (id: string) => {
    setIsSessionMenuOpen(false)
    if (id === 'share') onOpenShare()
    else if (id === 'end-session') onEndSession()
  }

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

        {sessionActions.length > 0 ? (
          <div className="header-menu" ref={menuWrapperRef}>
            <button
              ref={menuButtonRef}
              type="button"
              className="btn btn-secondary btn-sm"
              aria-expanded={isSessionMenuOpen}
              aria-controls={sessionMenuId}
              aria-haspopup="true"
              onClick={() => setIsSessionMenuOpen((open) => !open)}
            >
              Session
            </button>
            {isSessionMenuOpen ? (
              <div
                id={sessionMenuId}
                className="header-menu-panel"
                role="group"
                aria-label="Session actions"
              >
                {sessionActions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className={
                      action.id === 'end-session'
                        ? 'header-menu-item header-menu-item-danger'
                        : 'header-menu-item'
                    }
                    onClick={() => runSessionAction(action.id)}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <ThemeToggle />

        <button type="button" className="btn btn-ghost btn-sm" onClick={onLeaveRoom}>
          Leave
        </button>
      </div>
    </header>
  )
}
