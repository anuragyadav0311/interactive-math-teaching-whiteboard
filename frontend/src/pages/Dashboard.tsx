import { useState } from 'react'
import { EmailVerificationBanner } from '../components/Account/EmailVerificationBanner.tsx'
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
  // Any signed-in account can host rooms, and only hosts have a durable lesson
  // to list (the API returns nothing for rooms the caller does not own).
  const showSavedLessons = authReady && isAuthenticated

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
      setDeleteError('Could not delete that room. Try again.')
    }
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage="dashboard" />

      <main id="main-content" tabIndex={-1} className="page-main">
        <div className="dashboard-header-row">
          <div>
            <p className="eyebrow">Room Directory</p>
            <h1>Your Rooms</h1>
            <p className="muted-copy">
              Signed in as <strong>{currentUser.name}</strong>.
            </p>
          </div>
          {rooms.length > 0 ? (
            <div className="dashboard-actions">
              <RouterLink to="/" className="btn btn-primary">
                + Create or Join a Room
              </RouterLink>
            </div>
          ) : null}
        </div>

        {deleteError ? (
          <p role="alert" className="error-banner">
            {deleteError}
          </p>
        ) : null}

        {!loading ? <EmailVerificationBanner /> : null}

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
            {/* One empty state for everyone: creating a room is open to any
                account, so there is no separate "ask your teacher" path. */}
            <h2 id="first-run-heading">Create or join a room</h2>
            <p className="muted-copy">
              A room is one live board with one invite link. Anyone you invite joins
              through the link and waits until you let them in.
            </p>
            <ol className="first-run-steps">
              <li>Create a room and give it a name.</li>
              <li>Share the invite link with the people you want in it.</li>
              <li>Let people in from the roster and decide who can edit the board.</li>
            </ol>
            <div className="form-actions">
              <RouterLink to="/" className="btn btn-primary">
                Create a room
              </RouterLink>
            </div>
            <p className="muted-copy">
              Joining someone else&rsquo;s room? Open the invite link they sent you.
            </p>
          </section>
        ) : (
          <>
            <search className="room-search-bar">
              <label htmlFor="room-filter-input" className="visually-hidden">
                Filter rooms by title, subject, or room code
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
                <h2>No matching rooms</h2>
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
