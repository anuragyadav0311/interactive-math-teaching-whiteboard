import { useState } from 'react'
import { RoomCard } from '../components/Classroom/RoomCard.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import { useClassroom } from '../store/useClassroom.ts'

export function DashboardPage() {
  const { rooms, currentUser } = useClassroom()
  const [shareRoomCode, setShareRoomCode] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  const filteredRooms = rooms.filter((room) => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return true
    return (
      room.name.toLowerCase().includes(q) ||
      room.roomCode.toLowerCase().includes(q) ||
      room.subject.toLowerCase().includes(q)
    )
  })

  const selectedShareRoom = rooms.find((r) => r.roomCode === shareRoomCode) ?? null

  return (
    <div className="page-shell">
      <SiteHeader currentPage="dashboard" />

      <main id="main-content" tabIndex={-1} className="page-main">
        <div className="dashboard-header-row">
          <div>
            <p className="eyebrow">Classroom Directory</p>
            <h1>Your Classrooms</h1>
            <p className="muted-copy">
              Signed in as <strong>{currentUser.name}</strong> (
              {currentUser.role === 'EDUCATOR' ? 'Educator' : 'Student'}). Open a
              teaching room or share an invite link.
            </p>
          </div>
          <div className="dashboard-actions">
            <RouterLink to="/" className="btn btn-primary">
              {currentUser.role === 'EDUCATOR'
                ? '+ Create or Join Room'
                : 'Join a Classroom'}
            </RouterLink>
          </div>
        </div>

        <search className="room-search-bar">
          <label htmlFor="room-filter-input" className="visually-hidden">
            Filter classrooms by title, subject, or room code
          </label>
          <input
            id="room-filter-input"
            type="search"
            className="field-input"
            placeholder="Filter by room code, title, or subject…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </search>

        {filteredRooms.length === 0 ? (
          <section className="card empty-state-card">
            <h2>No matching classrooms</h2>
            <p className="muted-copy">
              Try clearing your filter or join a mathematics classroom from Home.
            </p>
            <RouterLink to="/" className="btn btn-primary">
              Go to Home
            </RouterLink>
          </section>
        ) : (
          <ul className="room-cards-grid">
            {filteredRooms.map((room) => (
              <RoomCard
                key={room.roomCode}
                room={room}
                headingLevel={2}
                onShare={(code) => setShareRoomCode(code)}
              />
            ))}
          </ul>
        )}
      </main>

      <ShareRoomDialog
        room={selectedShareRoom}
        open={selectedShareRoom !== null}
        onClose={() => setShareRoomCode(null)}
      />
    </div>
  )
}
