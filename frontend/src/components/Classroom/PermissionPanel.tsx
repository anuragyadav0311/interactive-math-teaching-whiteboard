import type { ClassroomRoom, RoomMember, UserSession } from '../../types/classroom.ts'
import { StudentList } from './StudentList.tsx'

interface PermissionPanelProps {
  id: string
  room: ClassroomRoom
  currentUser: UserSession
  currentMember: RoomMember | undefined
  isEducatorView: boolean
  isAuthenticated: boolean
  onAdmitMember: (userId: string) => void
  onAdmitAllWaiting: () => void
  onToggleWrite: (userId: string, canWrite: boolean) => void
  onToggleHighlight: (userId: string, canHighlight: boolean) => void
  onRevokeAllWrite: () => void
  onAddDemoStudent: () => void
  onRemoveMember: (userId: string) => void
  onOpenShare: () => void
  /** Dismiss the panel. Required so the roster is never a dead end on narrow screens. */
  onClose: () => void
}

export function PermissionPanel({
  id,
  room,
  currentUser,
  currentMember,
  isEducatorView,
  isAuthenticated,
  onAdmitMember,
  onAdmitAllWaiting,
  onToggleWrite,
  onToggleHighlight,
  onRevokeAllWrite,
  onAddDemoStudent,
  onRemoveMember,
  onOpenShare,
  onClose,
}: PermissionPanelProps) {
  const activeWritersCount = room.members.filter(
    (m) =>
      m.role === 'STUDENT' &&
      m.admissionStatus === 'ADMITTED' &&
      m.permissions.canWrite,
  ).length

  return (
    <aside id={id} className="classroom-sidebar" aria-label="Classroom participants and permissions">
      <div className="sidebar-header">
        <div>
          <h2>Classroom Roster</h2>
          <p className="sidebar-subtitle">
            {isEducatorView
              ? 'Admit waiting students & manage board permissions'
              : 'Live participant list & your access'}
          </p>
        </div>
        <button
          type="button"
          className="sidebar-close-btn"
          onClick={onClose}
          aria-label="Close participant panel"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>

      {!isEducatorView && currentMember ? (
        <section className="self-permission-card" aria-label="Your board permissions">
          <div className="self-permission-row">
            <span>View board</span>
            <strong>Allowed</strong>
          </div>
          <div className="self-permission-row">
            <span>Personal highlight layer</span>
            <strong>{currentMember.permissions.canHighlight ? 'Allowed' : 'Disabled'}</strong>
          </div>
          <div className="self-permission-row">
            <span>Edit main board</span>
            <strong>{currentMember.permissions.canWrite ? 'Granted' : 'View only'}</strong>
          </div>
        </section>
      ) : null}

      <div className="sidebar-scroll-region">
        <StudentList
          members={room.members}
          currentUser={currentUser}
          isEducatorView={isEducatorView}
          onAdmitMember={onAdmitMember}
          onAdmitAllWaiting={onAdmitAllWaiting}
          onToggleWrite={onToggleWrite}
          onToggleHighlight={onToggleHighlight}
          onRemoveMember={onRemoveMember}
        />
      </div>

      <div className="sidebar-footer">
        {isEducatorView ? (
          <div className="sidebar-footer-actions">
            {!isAuthenticated ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onAddDemoStudent}
              >
                + Add Demo Student
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={activeWritersCount === 0}
              onClick={onRevokeAllWrite}
            >
              Revoke All Write ({activeWritersCount})
            </button>
          </div>
        ) : null}

        <button
          type="button"
          className="btn btn-primary btn-sm full-width-btn"
          onClick={onOpenShare}
        >
          Share Invite Link ({room.roomCode})
        </button>
      </div>
    </aside>
  )
}
