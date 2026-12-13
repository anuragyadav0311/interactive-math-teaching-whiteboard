import { RouterLink } from '../../router/Link.tsx'
import type { ClassroomRoom } from '../../types/classroom.ts'

interface RoomCardProps {
  room: ClassroomRoom
  owned: boolean
  onShare: () => void
  onDelete: () => void
  onCancelDelete: () => void
  deleteArmed: boolean
  deleting: boolean
}

export function RoomCard({ room, owned, onShare, onDelete, onCancelDelete, deleteArmed, deleting }: RoomCardProps) {
  const waiting = room.members.filter((member) => member.admissionStatus === 'WAITING').length
  return (
    <li className="product-list-row">
      <div className="product-row-main">
        <h3>{room.name}</h3>
        <p className="muted-copy">{owned ? 'You host' : `Host ${room.ownerName}`} · {room.roomCode}
          {room.subject ? ` · ${room.subject}` : ''}
          {owned && room.active && waiting > 0 ? ` · ${waiting} waiting` : ''}</p>
      </div>
      <span className={room.active ? 'room-status-pill' : 'room-status-pill room-status-ended'}>
        {room.active ? 'Active' : 'Ended'}
      </span>
      <div className="product-row-actions">
        {room.active ? <>
          <RouterLink to={`/classroom/${encodeURIComponent(room.roomCode)}`} className="btn btn-secondary">
            Open room
          </RouterLink>
          {owned ? <button type="button" className="btn btn-ghost" onClick={onShare}>Share link</button> : null}
        </> : owned ? <>
          <button type="button" className="btn btn-danger-soft" onClick={onDelete} disabled={deleting}
            aria-label={deleteArmed ? `Confirm deleting ${room.name}` : `Delete ${room.name}`}>
            {deleting ? 'Deleting…' : deleteArmed ? 'Confirm delete' : 'Delete'}
          </button>
          {deleteArmed && !deleting ? <button type="button" className="btn btn-ghost" onClick={onCancelDelete}>Cancel</button> : null}
        </> : null}
      </div>
    </li>
  )
}
