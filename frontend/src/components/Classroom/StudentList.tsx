import type { RoomMember, UserSession } from '../../types/classroom.ts'

interface StudentListProps {
  members: RoomMember[]
  currentUser: UserSession
  isEducatorView: boolean
  onToggleWrite: (userId: string, canWrite: boolean) => void
  onToggleHighlight: (userId: string, canHighlight: boolean) => void
  onRemoveMember: (userId: string) => void
}

export function StudentList({
  members,
  currentUser,
  isEducatorView,
  onToggleWrite,
  onToggleHighlight,
  onRemoveMember,
}: StudentListProps) {
  const educators = members.filter((member) => member.role === 'EDUCATOR')
  const students = members.filter((member) => member.role === 'STUDENT')

  return (
    <div className="roster-sections">
      <section aria-labelledby="educator-roster-heading" className="roster-group">
        <h3 id="educator-roster-heading" className="roster-heading">
          Educator ({educators.length})
        </h3>
        <ul className="member-list">
          {educators.map((educator) => (
            <li key={educator.id} className="member-row member-row-educator">
              <div className="member-identity">
                <span
                  className={
                    educator.status === 'online'
                      ? 'status-dot status-dot-online'
                      : 'status-dot status-dot-away'
                  }
                  aria-hidden="true"
                />
                <div className="member-text">
                  <span className="member-name">
                    {educator.name}
                    {educator.userId === currentUser.id ? ' (You)' : ''}
                  </span>
                  <span className="member-subtext">Host · Full Write Control</span>
                </div>
              </div>
              <span className="perm-tag perm-tag-educator">Host</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="student-roster-heading" className="roster-group">
        <h3 id="student-roster-heading" className="roster-heading">
          Students ({students.length})
        </h3>

        {students.length === 0 ? (
          <p className="empty-roster-copy">
            No students have joined yet. Share the classroom invite link or add a demo
            student below to preview permission controls.
          </p>
        ) : (
          <ul className="member-list">
            {students.map((student) => {
              const isSelf = student.userId === currentUser.id
              return (
                <li key={student.id} className="member-row">
                  <div className="member-row-header">
                    <div className="member-identity">
                      <span
                        className={
                          student.status === 'online'
                            ? 'status-dot status-dot-online'
                            : 'status-dot status-dot-away'
                        }
                        aria-hidden="true"
                      />
                      <div className="member-text">
                        <span className="member-name">
                          {student.name}
                          {isSelf ? ' (You)' : ''}
                        </span>
                        <span className="member-subtext">
                          {student.status === 'online' ? 'Online' : 'Away'} ·{' '}
                          {student.permissions.canWrite
                            ? 'Can write on board'
                            : 'View only'}
                        </span>
                      </div>
                    </div>

                    {isEducatorView && !isSelf ? (
                      <button
                        type="button"
                        className="icon-remove-btn"
                        aria-label={`Remove ${student.name} from classroom`}
                        onClick={() => onRemoveMember(student.userId)}
                      >
                        ×
                      </button>
                    ) : null}
                  </div>

                  <div className="member-perms-row">
                    <span className="perm-tag perm-tag-neutral">View</span>
                    <span
                      className={
                        student.permissions.canHighlight
                          ? 'perm-tag perm-tag-highlight'
                          : 'perm-tag perm-tag-muted'
                      }
                    >
                      Highlight: {student.permissions.canHighlight ? 'On' : 'Off'}
                    </span>
                    <span
                      className={
                        student.permissions.canWrite
                          ? 'perm-tag perm-tag-write'
                          : 'perm-tag perm-tag-muted'
                      }
                    >
                      Write: {student.permissions.canWrite ? 'Allowed' : 'Locked'}
                    </span>
                  </div>

                  {isEducatorView ? (
                    <div className="member-control-actions">
                      <button
                        type="button"
                        className={
                          student.permissions.canWrite
                            ? 'btn btn-danger-soft btn-xs'
                            : 'btn btn-primary-soft btn-xs'
                        }
                        aria-pressed={student.permissions.canWrite}
                        onClick={() =>
                          onToggleWrite(student.userId, !student.permissions.canWrite)
                        }
                      >
                        {student.permissions.canWrite ? 'Revoke Write' : 'Allow Write'}
                        <span className="visually-hidden"> for {student.name}</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        aria-pressed={student.permissions.canHighlight}
                        onClick={() =>
                          onToggleHighlight(
                            student.userId,
                            !student.permissions.canHighlight,
                          )
                        }
                      >
                        {student.permissions.canHighlight
                          ? 'Disable Highlight'
                          : 'Allow Highlight'}
                        <span className="visually-hidden"> for {student.name}</span>
                      </button>
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
