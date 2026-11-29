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
  isMicOn: boolean
  isMicBusy: boolean
  isSpeakerMuted: boolean
  isSidebarOpen: boolean
  sidebarId: string
  onToggleMic: () => void
  onToggleSpeaker: () => void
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
  isMicOn,
  isMicBusy,
  isSpeakerMuted,
  isSidebarOpen,
  sidebarId,
  onToggleMic,
  onToggleSpeaker,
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

        <button
          type="button"
          className={isMicOn ? 'btn btn-admit btn-sm' : 'btn btn-secondary btn-sm'}
          aria-pressed={isMicOn}
          disabled={isMicBusy}
          onClick={onToggleMic}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            {isMicOn ? (
              <path
                fill="currentColor"
                d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"
              />
            ) : (
              <path
                fill="currentColor"
                d="M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23c.56-.98.9-2.09.9-3.28Zm-4.02.17c0-.06.02-.11.02-.17V5a3 3 0 0 0-5.88-.82l5.86 5.99ZM4.27 3 3 4.27l6.01 6.01V11a3 3 0 0 0 4.86 2.34l1.97 1.97c-.91.57-1.97.96-3.12 1.09V21h2v-3.08c1.14-.14 2.2-.53 3.13-1.12l2.9 2.9L20 18.43 4.27 3Z"
              />
            )}
          </svg>
          <span>{isMicBusy ? 'Connecting…' : isMicOn ? 'Mic Live' : 'Mic Off'}</span>
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          aria-pressed={!isSpeakerMuted}
          onClick={onToggleSpeaker}
        >
          {isSpeakerMuted ? 'Audio Muted' : 'Audio On'}
        </button>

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
