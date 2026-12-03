import { useState } from 'react'
import { RoomCard } from '../components/Classroom/RoomCard.tsx'
import { SavedLessonsPanel } from '../components/Classroom/SavedLessonsPanel.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import { useClassroom } from '../store/useClassroom.ts'

export function DashboardPage() {
  const { rooms, currentUser, authReady, isAuthenticated, deleteRoom } = useClassroom()
  const [shareRoomCode, setShareRoomCode] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  // Deleting is irreversible, so the button arms first and acts on a second click.
  const [armedDelete, setArmedDelete] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState('')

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
  const loading = !authReady
  const isEducator = currentUser.role === 'EDUCATOR'
  // Only a signed-in educator owns classrooms, and only owners have a durable
  // lesson to list (the API returns nothing for students).
  const showSavedLessons = authReady && isAuthenticated && isEducator

  const handleDelete = async (roomCode: string) => {
    if (armedDelete !== roomCode) {
      setArmedDelete(roomCode)
      return
    }
    setArmedDelete(null)
    setDeleteError('')
    try {
      await deleteRoom(roomCode)
    } catch {
      setDeleteError('Could not delete that classroom. Try again.')
    }
  }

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
              {currentUser.role === 'EDUCATOR' ? 'Educator' : 'Student'}).
            </p>
          </div>
          {rooms.length > 0 ? (
            <div className="dashboard-actions">
              <RouterLink to="/" className="btn btn-primary">
                {currentUser.role === 'EDUCATOR'
                  ? '+ Create or Join Room'
                  : 'Join a Classroom'}
              </RouterLink>
            </div>
          ) : null}
        </div>

        {deleteError ? (
          <p role="alert" className="error-banner">
            {deleteError}
          </p>
        ) : null}

        {!loading && showSavedLessons ? <SavedLessonsPanel /> : null}

        {loading ? (
          <ul className="room-cards-grid" aria-hidden="true">
            {[0, 1, 2].map((index) => (
              <li key={index} className="card room-card room-card-skeleton">
                <span className="skeleton-line skeleton-line-sm" />
                <span className="skeleton-line skeleton-line-lg" />
                <span className="skeleton-line" />
              </li>
            ))}
          </ul>
        ) : rooms.length === 0 ? (
          <section className="card empty-state-card first-run-card" aria-labelledby="first-run-heading">
            {isEducator ? (
              <>
                <h2 id="first-run-heading">Create your first classroom</h2>
                <p className="muted-copy">
                  A classroom is one live board with one invite link. Students join through
                  the link and wait until you admit them.
                </p>
                <ol className="first-run-steps">
                  <li>Create a classroom and give it a name.</li>
                  <li>Share the invite link with your class.</li>
                  <li>Admit students from the roster and hand out write access.</li>
                </ol>
                <div className="form-actions">
                  <RouterLink to="/" className="btn btn-primary">
                    Create a classroom
                  </RouterLink>
                </div>
              </>
            ) : (
              <>
                <h2 id="first-run-heading">No classrooms yet</h2>
                <p className="muted-copy">
                  Ask your teacher for the invite link, then open it to join the session.
                </p>
                <div className="form-actions">
                  <RouterLink to="/" className="btn btn-primary">
                    Join a classroom
                  </RouterLink>
                </div>
              </>
            )}
          </section>
        ) : (
          <>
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
                <p className="muted-copy">Try clearing the filter.</p>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setSearchQuery('')}
                >
                  Clear filter
                </button>
              </section>
            ) : (
              <ul className="room-cards-grid">
                {filteredRooms.map((room) => (
                  <RoomCard
                    key={room.roomCode}
                    room={room}
                    headingLevel={2}
                    onShare={(code) => setShareRoomCode(code)}
                    onDelete={
                      !room.active && room.ownerId === currentUser.id ? handleDelete : undefined
                    }
                    deleteArmed={armedDelete === room.roomCode}
                  />
                ))}
              </ul>
            )}
          </>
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
