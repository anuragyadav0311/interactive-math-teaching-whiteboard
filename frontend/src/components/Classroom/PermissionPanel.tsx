import type { ReactNode } from 'react'
import type { HandRequest } from '../../services/websocket.ts'
import type { ClassroomRoom, RoomMember, UserSession } from '../../types/classroom.ts'
import { StudentList } from './StudentList.tsx'

interface PermissionPanelProps {
  id: string
  room: ClassroomRoom
  currentUser: UserSession
  currentMember: RoomMember | undefined
  isHostView: boolean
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
  /** Pending hand raises, oldest first. Empty for students. */
  handRequests: readonly HandRequest[]
  onGrantWrite: (userId: string) => void
  onGrantHighlight: (userId: string) => void
  onDismissRequest: (userId: string) => void
  /** Educators only: end the live session (the confirmation lives in a dialog). */
  onEndSession: () => void
  /** Owner-educators only: the PDF export control, rendered by the page. */
  exportAction?: ReactNode
  /**
   * Host only: the control that opens the join-policy dialog. Rendered by the
   * page so this panel stays a view of state it is given.
   */
  joinPolicyAction?: ReactNode
}

export function PermissionPanel({
  id,
  room,
  currentUser,
  currentMember,
  isHostView,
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
  handRequests,
  onGrantWrite,
  onGrantHighlight,
  onDismissRequest,
  onEndSession,
  exportAction = null,
  joinPolicyAction = null,
}: PermissionPanelProps) {
  const activeWritersCount = room.members.filter(
    (m) =>
      !m.isHost &&
      m.admissionStatus === 'ADMITTED' &&
      m.permissions.canWrite,
  ).length

  return (
    <aside id={id} className="classroom-sidebar" aria-label="Room participants and permissions">
      <div className="sidebar-header">
        <div>
          <h2>Room Roster</h2>
          <p className="sidebar-subtitle">
            {isHostView
              ? 'Admit people who are waiting and manage board permissions'
              : 'Live participant list & your access'}
          </p>
        </div>
        <button
          type="button"
          className="sidebar-close-btn"
          onClick={onClose}
          aria-label="Close participant panel"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
            <path
              d="M2.5 2.5l9 9M11.5 2.5l-9 9"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>

      {/* Pending requests sit above the roster so the educator cannot miss them.
          Granting is explicit: nothing here changes access on its own. */}
      {isHostView && handRequests.length > 0 ? (
        <section className="request-queue" aria-labelledby={`${id}-requests`}>
          <div className="request-queue-header">
            <h3 id={`${id}-requests`} className="request-queue-title">
              Requests ({handRequests.length})
            </h3>
            <p className="request-queue-hint">Asking for help or board access</p>
          </div>
          <ul className="request-list">
            {handRequests.map((request) => (
              <li key={request.userId} className="request-card">
                <div className="request-identity">
                  <span className="status-dot status-dot-waiting" aria-hidden="true" />
                  <div className="member-text">
                    <span className="member-name">{request.userName}</span>
                    <span className="member-subtext">Wants to write or highlight</span>
                  </div>
                </div>
                <div className="request-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    onClick={() => onGrantWrite(request.userId)}
                  >
                    Allow writing
                    <span className="visually-hidden"> for {request.userName}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => onGrantHighlight(request.userId)}
                  >
                    Laser/highlight only
                    <span className="visually-hidden"> for {request.userName}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => onDismissRequest(request.userId)}
                  >
                    Dismiss
                    <span className="visually-hidden"> request from {request.userName}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!isHostView && currentMember ? (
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
          isHostView={isHostView}
          onAdmitMember={onAdmitMember}
          onAdmitAllWaiting={onAdmitAllWaiting}
          onToggleWrite={onToggleWrite}
          onToggleHighlight={onToggleHighlight}
          onRemoveMember={onRemoveMember}
        />
      </div>

      <div className="sidebar-footer">
        {isHostView ? (
          <div className="sidebar-footer-actions">
            {!isAuthenticated ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onAddDemoStudent}
              >
                + Add Demo Participant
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
            {room.active ? (
              <button
                type="button"
                className="btn btn-danger-soft btn-sm"
                onClick={onEndSession}
              >
                End session
              </button>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          className="btn btn-primary btn-sm full-width-btn"
          onClick={onOpenShare}
        >
          Share Invite Link ({room.roomCode})
        </button>

        {joinPolicyAction}

        {exportAction}
      </div>
    </aside>
  )
}
