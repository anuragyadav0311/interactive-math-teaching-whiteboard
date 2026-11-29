import { useState } from 'react'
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

      <main className="page-main">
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
              Try clearing your filter or create a new mathematics classroom from Home.
            </p>
            <RouterLink to="/" className="btn btn-primary">
              Go to Create / Join
            </RouterLink>
          </section>
        ) : (
          <ul className="room-cards-grid">
            {filteredRooms.map((room) => {
              const studentCount = room.members.filter((m) => m.role === 'STUDENT').length
              const writersCount = room.members.filter(
                (m) => m.role === 'STUDENT' && m.permissions.canWrite,
              ).length

              return (
                <li key={room.roomCode} className="card room-card">
                  <div className="room-card-top">
                    <span className="room-code-chip">{room.roomCode}</span>
                    <span
                      className={
                        room.active
                          ? 'room-status-pill'
                          : 'room-status-pill room-status-ended'
                      }
                    >
                      {room.active ? 'Active' : 'Ended'}
                    </span>
                  </div>
                  <h2>{room.name}</h2>
                  <p className="muted-copy">
                    {room.subject} · Host: {room.ownerName}
                  </p>
                  <p className="room-stats-line">
                    {studentCount} {studentCount === 1 ? 'student' : 'students'} ·{' '}
                    {writersCount} with write access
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
                          onClick={() => setShareRoomCode(room.roomCode)}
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
            })}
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
