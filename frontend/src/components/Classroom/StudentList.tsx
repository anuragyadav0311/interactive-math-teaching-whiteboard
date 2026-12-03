import type { RoomMember, UserSession } from '../../types/classroom.ts'
import { StudentRowMenu } from './StudentRowMenu.tsx'

interface StudentListProps {
  members: RoomMember[]
  currentUser: UserSession
  isEducatorView: boolean
  onAdmitMember: (userId: string) => void
  onAdmitAllWaiting: () => void
  onToggleWrite: (userId: string, canWrite: boolean) => void
  onToggleHighlight: (userId: string, canHighlight: boolean) => void
  onRemoveMember: (userId: string) => void
}

export function StudentList({
  members,
  currentUser,
  isEducatorView,
  onAdmitMember,
  onAdmitAllWaiting,
  onToggleWrite,
  onToggleHighlight,
  onRemoveMember,
}: StudentListProps) {
  const educators = members.filter(
    (member) => member.role === 'EDUCATOR' && member.admissionStatus === 'ADMITTED',
  )
  const waitingStudents = members.filter(
    (member) => member.role === 'STUDENT' && member.admissionStatus !== 'ADMITTED',
  )
  const admittedStudents = members.filter(
    (member) => member.role === 'STUDENT' && member.admissionStatus === 'ADMITTED',
  )

  return (
    <div className="roster-sections">
      {isEducatorView && waitingStudents.length > 0 ? (
        <section aria-labelledby="waiting-roster-heading" className="roster-group">
          <div className="roster-heading-row">
            <h3 id="waiting-roster-heading" className="roster-heading waiting-heading">
              Waiting Room ({waitingStudents.length})
            </h3>
            <p className="roster-hint">
              Admitted students can point with the laser but cannot edit until you
              allow writing. You can turn the laser off from the row menu.
            </p>
            {waitingStudents.length > 1 ? (
              <button
                type="button"
                className="btn btn-admit btn-xs"
                onClick={onAdmitAllWaiting}
              >
                Admit All
              </button>
            ) : null}
          </div>

          <ul className="member-list">
            {waitingStudents.map((candidate) => (
              <li key={candidate.id} className="member-row waiting-member-row">
                <div className="member-identity">
                  <span className="status-dot status-dot-waiting" aria-hidden="true" />
                  <div className="member-text">
                    <span className="member-name">{candidate.name}</span>
                    <span className="member-subtext">Waiting for host approval</span>
                  </div>
                </div>

                <div className="member-control-actions">
                  <button
                    type="button"
                    className="btn btn-admit btn-xs"
                    onClick={() => onAdmitMember(candidate.userId)}
                  >
                    Admit
                    <span className="visually-hidden"> {candidate.name}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-soft btn-xs"
                    onClick={() => onRemoveMember(candidate.userId)}
                  >
                    Decline
                    <span className="visually-hidden"> {candidate.name}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="educator-roster-heading" className="roster-group">
        <h3 id="educator-roster-heading" className="roster-heading">
          Educator ({educators.length})
        </h3>
        <ul className="member-list">
          {educators.map((educator) => {
            return (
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
                    <span className="member-subtext">
                      {educator.status === 'online' ? 'Online' : 'Away'}
                    </span>
                  </div>
                </div>
                <span className="perm-tag perm-tag-educator">Host</span>
              </li>
            )
          })}
        </ul>
      </section>

      <section aria-labelledby="student-roster-heading" className="roster-group">
        <h3 id="student-roster-heading" className="roster-heading">
          Students ({admittedStudents.length})
        </h3>

        {admittedStudents.length === 0 ? (
          <p className="empty-roster-copy">
            No students in this session yet. Share the invite link or admit waiting
            students above.
          </p>
        ) : (
          <ul className="member-list">
            {admittedStudents.map((student) => {
              const isSelf = student.userId === currentUser.id
              return (
                <li key={student.id} className="member-row">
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

                  <div className="member-perms-row">
                    <span
                      className={
                        student.permissions.canHighlight
                          ? 'perm-tag perm-tag-highlight'
                          : 'perm-tag perm-tag-muted'
                      }
                      title="Laser and highlighting permission"
                    >
                      Laser: {student.permissions.canHighlight ? 'On' : 'Off'}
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
                    <StudentRowMenu
                      studentName={student.name}
                      canWrite={student.permissions.canWrite}
                      canHighlight={student.permissions.canHighlight}
                      onToggleWrite={() =>
                        onToggleWrite(student.userId, !student.permissions.canWrite)
                      }
                      onToggleHighlight={() =>
                        onToggleHighlight(student.userId, !student.permissions.canHighlight)
                      }
                      onRemove={() => onRemoveMember(student.userId)}
                    />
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
