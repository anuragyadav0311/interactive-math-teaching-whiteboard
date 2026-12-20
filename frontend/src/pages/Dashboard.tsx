import { useEffect, useState } from 'react'
import { DeleteRoomDialog } from '../components/Classroom/DeleteRoomDialog.tsx'
import { EndRoomDialog } from '../components/Classroom/EndRoomDialog.tsx'
import { RoomCard } from '../components/Classroom/RoomCard.tsx'
import { RoomPolicyDialog } from '../components/Classroom/RoomPolicyDialog.tsx'
import { SavedLessonsPanel } from '../components/Classroom/SavedLessonsPanel.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { RouterLink } from '../router/Link.tsx'
import { useClassroom } from '../store/useClassroom.ts'
import type { ClassroomRoom } from '../types/classroom.ts'

export function DashboardPage() {
  const { rooms, currentUser, authReady, isAuthenticated, refreshRooms } = useClassroom()
  const [section, setSection] = useState<'rooms' | 'boards'>('rooms')
  const [shareRoomCode, setShareRoomCode] = useState<string | null>(null)
  const [accessRoomCode, setAccessRoomCode] = useState<string | null>(null)
  const [endRoomCode, setEndRoomCode] = useState<string | null>(null)
  const [deleteRoomCode, setDeleteRoomCode] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [roomFilter, setRoomFilter] = useState('all')
  const [notice, setNotice] = useState('')
  const [roomsStatus, setRoomsStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [reload, setReload] = useState(0)

  const reloadRooms = () => {
    setRoomsStatus('loading')
    setReload((value) => value + 1)
  }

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
  const activeCount = rooms.filter((room) => room.active).length
  const waitingTotal = rooms.reduce(
    (sum, room) =>
      sum + (room.ownerId === currentUser.id && room.active
        ? room.members.filter((member) => member.admissionStatus === 'WAITING').length
        : 0),
    0,
  )
  const filteredRooms = rooms.filter((room) =>
    (roomFilter === 'all' || room.active === (roomFilter === 'active')) &&
    [room.name, room.roomCode, room.subject, room.ownerName].some((value) => value.toLowerCase().includes(query)),
  )
  const ownedRoom = (roomCode: string | null) =>
    rooms.find((room) => room.roomCode === roomCode && room.ownerId === currentUser.id) ?? null
  const selectedShareRoom = ownedRoom(shareRoomCode)
  const selectedAccessRoom = ownedRoom(accessRoomCode)
  const selectedEndRoom = ownedRoom(endRoomCode)
  const selectedDeleteRoom = ownedRoom(deleteRoomCode)

  const onEnded = (room: ClassroomRoom) => {
    setEndRoomCode(null)
    setDeleteRoomCode(null)
    setNotice(`Session ended. The saved board for ${room.name} is kept in Saved boards.`)
    reloadRooms()
  }

  const onDeleted = (room: ClassroomRoom, alreadyGone = false) => {
    setDeleteRoomCode(null)
    setNotice(alreadyGone
      ? `${room.name} was already deleted.`
      : `${room.name} and its saved board were deleted permanently.`)
    reloadRooms()
  }

  return (
    <div className="page-shell">
      <SiteHeader currentPage="dashboard" />
      <main id="main-content" tabIndex={-1} className="page-main dashboard-main">
        <div className="dashboard-header-row">
          <div>
            <h1>Dashboard</h1>
            <p className="muted-copy">
              {isAuthenticated && roomsStatus === 'ready' && rooms.length > 0
                ? `${activeCount} active ${activeCount === 1 ? 'room' : 'rooms'}${waitingTotal > 0 ? ` · ${waitingTotal} waiting to join` : ''}. Open a room, manage invites, or return to a saved board.`
                : 'Open a room, invite participants, or return to a saved board.'}
            </p>
          </div>
          <div className="product-actions">
            <RouterLink to="/create" className="btn btn-primary">Create a room</RouterLink>
            <RouterLink to="/join" className="btn btn-secondary">Join a room</RouterLink>
          </div>
        </div>
        {!authReady ? <p className="product-state card" role="status">Loading your account…</p>
          : !isAuthenticated ? <section className="product-state card">
            <h2>Sign in to see your work</h2>
            <RouterLink to="/login?next=%2Fdashboard" className="btn btn-primary">Sign in</RouterLink>
          </section> : <>
            {currentUser.emailVerificationAvailable && !currentUser.emailVerified ? (
              <aside className="product-inline-note">
                Some rooms require a verified email. <RouterLink to="/account" className="text-link">Verify your email</RouterLink>
              </aside>
            ) : null}
            {notice ? <p className="success-banner" role="status">{notice}</p> : null}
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
                onDuplicate={() => reloadRooms()} />
                : <section aria-label="Recent rooms">
                  {roomsStatus === 'loading' ? <p className="product-state" role="status">
                    {rooms.length ? 'Refreshing rooms…' : 'Loading rooms…'}
                  </p> : null}
                  {roomsStatus === 'error' ? <div className="product-state">
                    <p role="alert">Could not load your rooms.</p>
                    {rooms.length ? <p className="muted-copy">Showing the last loaded rooms.</p> : null}
                    <button type="button" className="btn btn-secondary" onClick={reloadRooms}>Retry</button>
                  </div> : null}
                  {filteredRooms.length === 0 && (roomsStatus === 'ready' || rooms.length > 0) ? <div className="product-state">
                      <h2>{rooms.length === 0 ? 'No rooms yet' : 'No matching rooms'}</h2>
                      {rooms.length === 0
                        ? <p className="muted-copy">Create a room or join with an invitation link.</p>
                        : <button type="button" className="btn btn-secondary"
                          onClick={() => { setSearchQuery(''); setRoomFilter('all') }}>Clear filters</button>}
                    </div> : filteredRooms.length > 0 ? <ul className="product-list">
                      {filteredRooms.map((room) => <RoomCard key={room.roomCode} room={room}
                        viewerId={currentUser.id}
                        onShare={() => { setNotice(''); setShareRoomCode(room.roomCode) }}
                        onAccess={() => { setNotice(''); setAccessRoomCode(room.roomCode) }}
                        onEnd={() => { setNotice(''); setEndRoomCode(room.roomCode) }}
                        onDelete={() => { setNotice(''); setDeleteRoomCode(room.roomCode) }} />)}
                    </ul> : null}
                </section>}
            </section>
          </>}
      </main>
      <ShareRoomDialog room={selectedShareRoom} open={selectedShareRoom !== null}
        onClose={() => setShareRoomCode(null)} />
      <RoomPolicyDialog room={selectedAccessRoom} open={selectedAccessRoom !== null}
        onClose={() => setAccessRoomCode(null)}
        onSaved={() => { setNotice('Room access updated.'); reloadRooms() }} />
      <EndRoomDialog room={selectedEndRoom} open={selectedEndRoom !== null}
        onClose={() => setEndRoomCode(null)} onEnded={onEnded} />
      <DeleteRoomDialog room={selectedDeleteRoom} open={selectedDeleteRoom !== null}
        onClose={() => setDeleteRoomCode(null)} onDeleted={onDeleted} onRefresh={reloadRooms} />
    </div>
  )
}
