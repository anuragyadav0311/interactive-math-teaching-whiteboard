import { useEffect, useState } from 'react'
import { RoomCard } from '../components/Classroom/RoomCard.tsx'
import { SavedLessonsPanel } from '../components/Classroom/SavedLessonsPanel.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import { routePath } from '../router/routes.ts'
import { useClassroom } from '../store/useClassroom.ts'

export function DashboardPage() {
  const { rooms, currentUser, authReady, isAuthenticated, refreshRooms, deleteRoom } = useClassroom()
  const [section, setSection] = useState<'rooms' | 'boards'>('rooms')
  const [shareRoomCode, setShareRoomCode] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [roomFilter, setRoomFilter] = useState('all')
  const [armedDelete, setArmedDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const [roomsStatus, setRoomsStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!authReady || !isAuthenticated) return
    let active = true
    void refreshRooms().then(
      () => { if (active) setRoomsStatus('ready') },
      () => { if (active) setRoomsStatus('error') },
    )
    return () => { active = false }
  }, [authReady, isAuthenticated, refreshRooms, reload])

  const query = searchQuery.trim().toLowerCase()
  const filteredRooms = rooms.filter((room) =>
    (roomFilter === 'all' || room.active === (roomFilter === 'active')) &&
    [room.name, room.roomCode, room.subject, room.ownerName].some((value) => value.toLowerCase().includes(query)),
  )
  const selectedShareRoom = rooms.find((room) => room.roomCode === shareRoomCode && room.ownerId === currentUser.id) ?? null

  const handleDelete = async (roomCode: string) => {
    if (deleting) return
    if (armedDelete !== roomCode) {
      setArmedDelete(roomCode)
      setDeleteError('')
      return
    }
    setDeleting(roomCode)
    try {
      await deleteRoom(roomCode)
      setArmedDelete(null)
    } catch {
      setDeleteError('Could not delete that room. Try again.')
    } finally {
      setDeleting(null)
    }
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage="dashboard" />
      <main id="main-content" tabIndex={-1} className="page-main dashboard-main">
        <div className="dashboard-header-row">
          <div>
            <h1>Dashboard</h1>
            <p className="muted-copy">Pick up where you left off or start a new room.</p>
          </div>
          <div className="product-actions">
            <RouterLink to={routePath('create')} className="btn btn-primary">Create room</RouterLink>
            <RouterLink to={routePath('join')} className="btn btn-secondary">Join room</RouterLink>
          </div>
        </div>
        {!authReady ? <p className="product-state card" role="status">Loading your account…</p>
          : !isAuthenticated ? <section className="product-state card">
            <h2>Sign in to see your work</h2>
            <RouterLink to="/login?next=%2Fdashboard" className="btn btn-primary">Sign in</RouterLink>
          </section> : <>
            {currentUser.emailVerificationAvailable && !currentUser.emailVerified ? (
              <aside className="product-inline-note">
                Some rooms require a verified email. <RouterLink to={routePath('account')} className="text-link">Verify your email</RouterLink>
              </aside>
            ) : null}
            <section className="card dashboard-work" aria-label="Your work">
              <div className="dashboard-toolbar">
                <div className="product-switcher" aria-label="Show work" role="group">
                  <button type="button" aria-pressed={section === 'rooms'} onClick={() => setSection('rooms')}>Recent rooms</button>
                  <button type="button" aria-pressed={section === 'boards'} onClick={() => setSection('boards')}>Saved boards</button>
                </div>
                <div className="dashboard-filters">
                  <label htmlFor="room-filter-input" className="visually-hidden">Search {section === 'rooms' ? 'rooms' : 'boards'}</label>
                  <input id="room-filter-input" type="search" className="field-input"
                    placeholder={section === 'rooms' ? 'Search rooms' : 'Search boards'}
                    value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} />
                  {section === 'rooms' ? <>
                    <label htmlFor="room-status-filter" className="visually-hidden">Room status</label>
                    <select id="room-status-filter" className="field-input" value={roomFilter} onChange={(event) => setRoomFilter(event.target.value)}>
                      <option value="all">All statuses</option>
                      <option value="active">Active</option>
                      <option value="ended">Ended</option>
                    </select>
                  </> : null}
                </div>
              </div>
              {section === 'boards' ? <SavedLessonsPanel query={query}
                onDuplicate={() => refreshRooms().catch(() => setRoomsStatus('error'))} />
                : <section aria-label="Recent rooms">
                  {deleteError ? <p className="error-banner" role="alert">{deleteError}</p> : null}
                  {roomsStatus === 'loading' ? <p className="product-state" role="status">Loading rooms…</p>
                    : roomsStatus === 'error' ? <div className="product-state">
                      <p role="alert">Could not load your rooms.</p>
                      <button type="button" className="btn btn-secondary"
                        onClick={() => { setRoomsStatus('loading'); setReload((value) => value + 1) }}>Retry</button>
                    </div> : filteredRooms.length === 0 ? <div className="product-state">
                      <h2>{rooms.length === 0 ? 'No rooms yet' : 'No matching rooms'}</h2>
                      {rooms.length === 0
                        ? <p className="muted-copy">Create a room or join with an invitation link.</p>
                        : <button type="button" className="btn btn-secondary"
                          onClick={() => { setSearchQuery(''); setRoomFilter('all') }}>Clear filters</button>}
                    </div> : <ul className="product-list">
                      {filteredRooms.map((room) => <RoomCard key={room.roomCode} room={room}
                        owned={room.ownerId === currentUser.id} onShare={() => setShareRoomCode(room.roomCode)}
                        onDelete={() => void handleDelete(room.roomCode)} onCancelDelete={() => setArmedDelete(null)}
                        deleteArmed={armedDelete === room.roomCode} deleting={deleting === room.roomCode} />)}
                    </ul>}
                </section>}
            </section>
          </>}
      </main>
      <ShareRoomDialog room={selectedShareRoom} open={selectedShareRoom !== null} onClose={() => setShareRoomCode(null)} />
    </div>
  )
}
