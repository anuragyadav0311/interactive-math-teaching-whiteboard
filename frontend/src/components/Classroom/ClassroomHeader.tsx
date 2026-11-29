import { RouterLink } from '../../router/Link.tsx'
import type { SocketConnectionStatus } from '../../services/websocket.ts'
import type { ClassroomRoom } from '../../types/classroom.ts'
import type { UserRole } from '../../types/permissions.ts'

interface ClassroomHeaderProps {
  room: ClassroomRoom
  viewerRole: UserRole
  canViewerWrite: boolean
  isAuthenticated: boolean
  connectionStatus: SocketConnectionStatus
  isSidebarOpen: boolean
  sidebarId: string
  onToggleSidebar: () => void
  onOpenShare: () => void
  onSwitchRolePreview: (role: UserRole) => void
  onLeaveRoom: () => void
  onEndMeeting: () => void
}

function getSyncLabel(
  isAuthenticated: boolean,
  status: SocketConnectionStatus,
): { text: string; dotClass: string } {
  if (!isAuthenticated) {
    return { text: 'Offline Demo', dotClass: 'sync-dot-off' }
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
  onToggleSidebar,
  onOpenShare,
  onSwitchRolePreview,
  onLeaveRoom,
  onEndMeeting,
}: ClassroomHeaderProps) {
  const admittedMembers = room.members.filter(
    (member) => member.admissionStatus === 'ADMITTED',
  )
  const waitingCount = room.members.filter(
    (member) => member.admissionStatus !== 'ADMITTED',
  ).length
  const onlineCount = admittedMembers.filter(
    (member) => member.status === 'online',
  ).length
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

        {!isAuthenticated ? (
          <div className="role-preview-switch" role="group" aria-label="Preview classroom as">
            <button
              type="button"
              className={viewerRole === 'EDUCATOR' ? 'chip-btn is-active' : 'chip-btn'}
              aria-pressed={viewerRole === 'EDUCATOR'}
              onClick={() => onSwitchRolePreview('EDUCATOR')}
            >
              Educator
            </button>
            <button
              type="button"
              className={viewerRole === 'STUDENT' ? 'chip-btn is-active' : 'chip-btn'}
              aria-pressed={viewerRole === 'STUDENT'}
              onClick={() => onSwitchRolePreview('STUDENT')}
            >
              Student
            </button>
          </div>
        ) : null}

        <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenShare}>
          Share Link
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          aria-expanded={isSidebarOpen}
          aria-controls={sidebarId}
          onClick={onToggleSidebar}
        >
          Students ({onlineCount}/{admittedMembers.length})
          {viewerRole === 'EDUCATOR' && waitingCount > 0 ? (
            <span className="waiting-alert-chip">{waitingCount} waiting</span>
          ) : null}
        </button>

        <button type="button" className="btn btn-ghost btn-sm" onClick={onLeaveRoom}>
          Leave
        </button>

        {viewerRole === 'EDUCATOR' && room.active ? (
          <button
            type="button"
            className="btn btn-danger-soft btn-sm"
            onClick={onEndMeeting}
          >
            End Meeting
          </button>
        ) : null}
      </div>
    </header>
  )
}
