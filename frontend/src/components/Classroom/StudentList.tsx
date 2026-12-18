import type { RoomMember, UserSession } from '../../types/classroom.ts'
import { StudentRowMenu } from './StudentRowMenu.tsx'

interface StudentListProps {
  members: RoomMember[]
  currentUser: UserSession
  isHostView: boolean
  onAdmitMember: (userId: string) => void
  onAdmitAllWaiting: () => void
  onToggleWrite: (userId: string, canWrite: boolean) => void
  onToggleHighlight: (userId: string, canHighlight: boolean) => void
  onRemoveMember: (userId: string) => void
}

export function StudentList({
  members,
  currentUser,
  isHostView,
  onAdmitMember,
  onAdmitAllWaiting,
  onToggleWrite,
  onToggleHighlight,
  onRemoveMember,
}: StudentListProps) {
  const hosts = members.filter(
    (member) => member.isHost && member.admissionStatus === 'ADMITTED',
  )
  const waitingParticipants = members.filter(
    (member) => !member.isHost && member.admissionStatus !== 'ADMITTED',
  )
  const admittedParticipants = members.filter(
    (member) => !member.isHost && member.admissionStatus === 'ADMITTED',
  )

  return (
    <div className="roster-sections">
      {isHostView && waitingParticipants.length > 0 ? (
        <section aria-labelledby="waiting-roster-heading" className="roster-group">
          <div className="roster-heading-row">
            <h3 id="waiting-roster-heading" className="roster-heading waiting-heading">
              Waiting Room ({waitingParticipants.length})
            </h3>
            <p className="roster-hint">
              Admitted participants can point with the laser but cannot edit until
              you allow writing. You can turn the laser off from the row menu.
            </p>
            {waitingParticipants.length > 1 ? (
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
            {waitingParticipants.map((candidate) => (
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

      <section aria-labelledby="host-roster-heading" className="roster-group">
        <h3 id="host-roster-heading" className="roster-heading">
          Host ({hosts.length})
        </h3>
        <ul className="member-list">
          {hosts.map((educator) => {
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

      <section aria-labelledby="participant-roster-heading" className="roster-group">
        <h3 id="participant-roster-heading" className="roster-heading">
          Participants ({admittedParticipants.length})
        </h3>

        {admittedParticipants.length === 0 ? (
          <p className="empty-roster-copy">
            Nobody has joined yet. Share the invite link, then admit people from
            the waiting room above.
          </p>
        ) : (
          <ul className="member-list">
            {admittedParticipants.map((student) => {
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
                          ? 'Can edit'
                          : student.permissions.canHighlight ? 'Can highlight' : 'View only'}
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

                  {isHostView ? (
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
