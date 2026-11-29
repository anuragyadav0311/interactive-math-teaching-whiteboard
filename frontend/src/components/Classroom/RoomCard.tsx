import { RouterLink } from '../../router/Link.tsx'
import type { ClassroomRoom } from '../../types/classroom.ts'

interface RoomCardProps {
  room: ClassroomRoom
  headingLevel?: 2 | 3
  onShare: (roomCode: string) => void
}

export function RoomCard({ room, headingLevel = 2, onShare }: RoomCardProps) {
  const studentCount = room.members.filter(
    (m) => m.role === 'STUDENT' && m.admissionStatus === 'ADMITTED',
  ).length
  const waitingCount = room.members.filter(
    (m) => m.role === 'STUDENT' && m.admissionStatus !== 'ADMITTED',
  ).length
  const writersCount = room.members.filter(
    (m) =>
      m.role === 'STUDENT' &&
      m.admissionStatus === 'ADMITTED' &&
      m.permissions.canWrite,
  ).length

  const HeadingTag = headingLevel === 3 ? 'h3' : 'h2'

  return (
    <li className="card room-card">
      <div className="room-card-top">
        <span className="room-code-chip">{room.roomCode}</span>
        <span
          className={
            room.active ? 'room-status-pill' : 'room-status-pill room-status-ended'
          }
        >
          {room.active ? 'Active' : 'Ended'}
        </span>
      </div>

      <HeadingTag>{room.name}</HeadingTag>

      <p className="muted-copy">
        {room.subject} · Host: {room.ownerName}
      </p>

      <p className="room-stats-line">
        {studentCount} {studentCount === 1 ? 'student' : 'students'} · {writersCount} with
        write access{waitingCount > 0 ? ` · ${waitingCount} waiting` : ''}
      </p>

      <div className="room-card-actions">
        {room.active ? (
          <>
            <RouterLink
              to={`/classroom/${encodeURIComponent(room.roomCode)}`}
              className="btn btn-primary"
            >
              Enter Classroom
            </RouterLink>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onShare(room.roomCode)}
            >
              Share Link
            </button>
          </>
        ) : (
          <span className="muted-copy">Session ended by educator</span>
        )}
      </div>
    </li>
  )
}
