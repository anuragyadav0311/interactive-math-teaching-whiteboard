import { RouterLink } from '../../router/Link.tsx'
import type { ClassroomRoom } from '../../types/classroom.ts'
import type { UserRole } from '../../types/permissions.ts'

interface ClassroomHeaderProps {
  room: ClassroomRoom
  viewerRole: UserRole
  canViewerWrite: boolean
  isAuthenticated: boolean
  isSidebarOpen: boolean
  sidebarId: string
  onToggleSidebar: () => void
  onOpenShare: () => void
  onSwitchRolePreview: (role: UserRole) => void
  onLeaveRoom: () => void
}

export function ClassroomHeader({
  room,
  viewerRole,
  canViewerWrite,
  isAuthenticated,
  isSidebarOpen,
  sidebarId,
  onToggleSidebar,
  onOpenShare,
  onSwitchRolePreview,
  onLeaveRoom,
}: ClassroomHeaderProps) {
  const onlineCount = room.members.filter((member) => member.status === 'online').length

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
          Students ({onlineCount}/{room.members.length})
        </button>

        <button type="button" className="btn btn-ghost btn-sm" onClick={onLeaveRoom}>
          Leave
        </button>
      </div>
    </header>
  )
}
