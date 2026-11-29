import { useId, useState, type FormEvent } from 'react'
import { ClassroomHeader } from '../components/Classroom/ClassroomHeader.tsx'
import { PermissionPanel } from '../components/Classroom/PermissionPanel.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import ExcalidrawWrapper from '../components/Whiteboard/ExcalidrawWrapper.tsx'
import { useAccessibleForm } from '../hooks/useAccessibleForm.ts'
import { RouterLink } from '../router/Link.tsx'
import { navigateTo } from '../router/routes.ts'
import { normalizeRoomCode } from '../store/classroomStore.ts'
import { useClassroom } from '../store/useClassroom.ts'

interface ClassroomPageProps {
  roomId: string
}

export function ClassroomPage({ roomId }: ClassroomPageProps) {
  const {
    currentUser,
    getRoomByCode,
    joinRoom,
    switchRolePreview,
    setStudentWritePermission,
    setStudentHighlightPermission,
    revokeAllStudentWrite,
    addDemoStudent,
    removeRoomMember,
  } = useClassroom()

  const normalizedRoomId = normalizeRoomCode(roomId)
  const room = getRoomByCode(normalizedRoomId)

  const [isSidebarOpen, setIsSidebarOpen] = useState(true)
  const [isShareOpen, setIsShareOpen] = useState(false)
  const [guestName, setGuestName] = useState(currentUser.name)
  const [workspaceHint, setWorkspaceHint] = useState('')
  const sidebarId = useId()
  const joinForm = useAccessibleForm()

  if (!room) {
    const nameField = joinForm.getFieldProps(
      'guestName',
      'missing-room-name-hint',
      'missing-room-name-error',
    )

    const handleQuickEnter = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      if (!joinForm.validateFormOnSubmit(event.currentTarget)) return
      joinRoom({
        roomCodeOrLink: normalizedRoomId,
        displayName: guestName,
        role: currentUser.role,
      })
    }

    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>Enter Classroom {normalizedRoomId}</h1>
              <p className="muted-copy">
                This room is not in your local list yet. Confirm your display name to open
                a local classroom preview for this code.
              </p>
            </div>
            <form className="stacked-form" onSubmit={handleQuickEnter} noValidate>
              <div className="field-group">
                <label htmlFor="missing-room-name">
                  Your display name <span aria-hidden="true">*</span>
                </label>
                <span id="missing-room-name-hint" className="field-hint">
                  Shown in the classroom roster.
                </span>
                <input
                  id="missing-room-name"
                  name="guestName"
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  data-missing-msg="Enter your name to enter the classroom."
                  data-short-msg="Enter at least 2 characters."
                  aria-invalid={nameField['aria-invalid']}
                  aria-describedby={nameField['aria-describedby']}
                  onBlur={nameField.onBlur}
                  onInput={nameField.onInput}
                  className={nameField.className}
                />
                {nameField.error ? (
                  <p id="missing-room-name-error" className="field-error">
                    <span role="img" aria-label="Error">
                      ⚠
                    </span>{' '}
                    {nameField.error}
                  </p>
                ) : null}
              </div>

              <div className="form-actions">
                <button type="submit" className="btn btn-primary">
                  Enter Classroom
                </button>
                <RouterLink to="/" className="btn btn-secondary">
                  Back to Home
                </RouterLink>
              </div>
            </form>
          </section>
        </main>
      </div>
    )
  }

  const currentMember = room.members.find((member) => member.userId === currentUser.id)
  const effectiveRole = currentMember?.role ?? currentUser.role
  const isEducatorView = effectiveRole === 'EDUCATOR'
  const canViewerWrite = isEducatorView || Boolean(currentMember?.permissions.canWrite)

  return (
    <div className="classroom-app">
      <ClassroomHeader
        room={room}
        viewerRole={effectiveRole}
        canViewerWrite={canViewerWrite}
        isSidebarOpen={isSidebarOpen}
        sidebarId={sidebarId}
        onToggleSidebar={() => setIsSidebarOpen((open) => !open)}
        onOpenShare={() => setIsShareOpen(true)}
        onSwitchRolePreview={switchRolePreview}
        onLeaveRoom={() => navigateTo('/dashboard')}
      />

      <div className="classroom-workspace">
        <main className="classroom-board-column">
          <ExcalidrawWrapper viewModeEnabled={!canViewerWrite} roomCode={room.roomCode} />

          <div className="classroom-tools-bar" role="region" aria-label="Classroom tools">
            <div className="tools-bar-group">
              <span className="tool-pill is-current">2D Board (Excalidraw)</span>
              <button
                type="button"
                className="tool-pill tool-pill-upcoming"
                onClick={() =>
                  setWorkspaceHint(
                    'Equation Editor (MathLive + KaTeX) is scheduled in Phase 9 after real-time sync and permissions.',
                  )
                }
              >
                Equations (Phase 9)
              </button>
              <button
                type="button"
                className="tool-pill tool-pill-upcoming"
                onClick={() =>
                  setWorkspaceHint(
                    '3D Calculus Grapher (Three.js + SymPy) is scheduled in Phase 10.',
                  )
                }
              >
                3D Graph (Phase 10)
              </button>
            </div>

            {workspaceHint ? (
              <p role="status" className="tools-bar-hint">
                {workspaceHint}
              </p>
            ) : (
              <p className="tools-bar-hint">
                Local Classroom UI · Backend sync &amp; WebSocket presence come next.
              </p>
            )}
          </div>
        </main>

        {isSidebarOpen ? (
          <PermissionPanel
            id={sidebarId}
            room={room}
            currentUser={currentUser}
            currentMember={currentMember}
            isEducatorView={isEducatorView}
            onToggleWrite={(userId, canWrite) =>
              setStudentWritePermission(room.roomCode, userId, canWrite)
            }
            onToggleHighlight={(userId, canHighlight) =>
              setStudentHighlightPermission(room.roomCode, userId, canHighlight)
            }
            onRevokeAllWrite={() => revokeAllStudentWrite(room.roomCode)}
            onAddDemoStudent={() => addDemoStudent(room.roomCode)}
            onRemoveMember={(userId) => removeRoomMember(room.roomCode, userId)}
            onOpenShare={() => setIsShareOpen(true)}
          />
        ) : null}
      </div>

      <ShareRoomDialog
        room={room}
        open={isShareOpen}
        onClose={() => setIsShareOpen(false)}
      />
    </div>
  )
}
