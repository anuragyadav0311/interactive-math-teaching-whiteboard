import { RouterLink } from '../../router/Link.tsx'
import type { ClassroomRoom } from '../../types/classroom.ts'
import { IconMenu, type MenuItem } from '../ui/IconMenu.tsx'

interface RoomCardProps {
  room: ClassroomRoom
  viewerId: string
  busy?: boolean
  onShare: () => void
  onAccess: () => void
  onEnd: () => void
  onDelete: () => void
}

export function RoomCard({ room, viewerId, busy = false, onShare, onAccess, onEnd, onDelete }: RoomCardProps) {
  const owned = room.ownerId === viewerId
  const awaitingAdmission = room.active && !owned && room.members.some(
    member => member.userId === viewerId && member.admissionStatus === 'WAITING',
  )
  const waiting = room.members.filter((member) => member.admissionStatus === 'WAITING').length
  const classroomHref = `/classroom/${encodeURIComponent(room.roomCode)}`
  const actions: MenuItem[] = owned
    ? [
        ...(room.active ? [
          { id: 'share', label: 'Share invitation', icon: 'share' as const },
          { id: 'access', label: 'Room access', icon: 'people' as const },
          { id: 'end', label: 'End session', icon: 'warning' as const },
        ] : []),
        {
          id: 'delete',
          label: 'Delete permanently',
          icon: 'trash' as const,
          danger: true,
          separatorBefore: room.active,
          disabled: busy,
        },
      ]
    : []

  const handleAction = (id: string) => {
    if (id === 'share') onShare()
    else if (id === 'access') onAccess()
    else if (id === 'end') onEnd()
    else if (id === 'delete') onDelete()
  }

  return (
    <li className={room.active ? 'product-list-row' : 'product-list-row is-ended'}>
      <div className="product-row-main">
        <h3>{room.name}</h3>
        <p className="muted-copy">
          {owned ? 'Hosted by you' : `Hosted by ${room.ownerName}`} · {room.roomCode}
          {room.subject ? ` · ${room.subject}` : ''}
        </p>
      </div>
      <div className="product-row-status">
        <span className={awaitingAdmission ? 'room-status-pill room-status-waiting' : room.active ? 'room-status-pill' : 'room-status-pill room-status-ended'}>
          {awaitingAdmission ? 'Waiting for host' : room.active ? 'Active' : 'Ended'}
        </span>
        {owned && room.active && waiting > 0 ? (
          <span className="room-status-pill room-status-waiting">
            {waiting} waiting
          </span>
        ) : null}
      </div>
      <div className="product-row-actions">
        {room.active ? (
          <RouterLink
            to={classroomHref}
            className={owned ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
          >
            {awaitingAdmission ? 'Open waiting room' : 'Open room'}
          </RouterLink>
        ) : owned ? (
          <RouterLink to={classroomHref} className="btn btn-secondary btn-sm">
            View board
          </RouterLink>
        ) : null}
        {owned ? (
          <IconMenu
            triggerLabel={`Room actions for ${room.name}`}
            items={actions}
            onSelect={handleAction}
          />
        ) : null}
      </div>
    </li>
  )
}
