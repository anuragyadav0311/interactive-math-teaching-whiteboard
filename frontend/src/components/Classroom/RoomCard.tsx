import { RouterLink } from '../../router/Link.tsx'
import type { ClassroomRoom } from '../../types/classroom.ts'
import { IconMenu, type MenuItem } from '../ui/IconMenu.tsx'

interface RoomCardProps {
  room: ClassroomRoom
  owned: boolean
  busy?: boolean
  onOpen: () => void
  onShare: () => void
  onAccess: () => void
  onEnd: () => void
  onDelete: () => void
}

export function RoomCard({ room, owned, busy = false, onOpen, onShare, onAccess, onEnd, onDelete }: RoomCardProps) {
  const waiting = room.members.filter((member) => member.admissionStatus === 'WAITING').length
  const actions: MenuItem[] = owned
    ? [
        ...(room.active ? [
          { id: 'open', label: 'Open room' },
          { id: 'share', label: 'Share invitation', icon: 'share' as const },
          { id: 'access', label: 'Room access', icon: 'people' as const },
          { id: 'end', label: 'End session', icon: 'warning' as const },
        ] : []),
        {
          id: 'delete',
          label: 'Delete permanently',
          icon: 'trash' as const,
          danger: true,
          separatorBefore: true,
          disabled: busy,
        },
      ]
    : []

  const handleAction = (id: string) => {
    if (id === 'open') onOpen()
    else if (id === 'share') onShare()
    else if (id === 'access') onAccess()
    else if (id === 'end') onEnd()
    else if (id === 'delete') onDelete()
  }

  return (
    <li className="product-list-row">
      <div className="product-row-main">
        <h3>{room.name}</h3>
        <p className="muted-copy">{owned ? 'Hosted by you' : `Hosted by ${room.ownerName}`} · {room.roomCode}
          {room.subject ? ` · ${room.subject}` : ''}
          {owned && room.active && waiting > 0 ? ` · ${waiting} waiting` : ''}</p>
      </div>
      <span className={room.active ? 'room-status-pill' : 'room-status-pill room-status-ended'}>
        {room.active ? 'Active' : 'Ended'}
      </span>
      <div className="product-row-actions">
        {owned ? (
          <IconMenu
            triggerLabel={`Room actions for ${room.name}`}
            items={actions}
            onSelect={handleAction}
          />
        ) : room.active ? (
          <RouterLink to={`/classroom/${encodeURIComponent(room.roomCode)}`} className="btn btn-secondary">
            Open room
          </RouterLink>
        ) : null}
      </div>
    </li>
  )
}
