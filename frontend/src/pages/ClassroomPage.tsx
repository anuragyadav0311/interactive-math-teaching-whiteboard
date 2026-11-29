import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { ClassroomHeader } from '../components/Classroom/ClassroomHeader.tsx'
import { PermissionPanel } from '../components/Classroom/PermissionPanel.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import ExcalidrawWrapper from '../components/Whiteboard/ExcalidrawWrapper.tsx'
import {
  WhiteboardSyncController,
  type SceneElements,
} from '../components/Whiteboard/whiteboardSync.ts'
import { useAccessibleForm } from '../hooks/useAccessibleForm.ts'
import { RouterLink } from '../router/Link.tsx'
import { navigateTo } from '../router/routes.ts'
import { getStoredAuthToken } from '../services/api.ts'
import {
  ClassroomWebSocketClient,
  type SocketConnectionStatus,
} from '../services/websocket.ts'
import { normalizeRoomCode } from '../store/classroomStore.ts'
import { useClassroom } from '../store/useClassroom.ts'

interface ClassroomPageProps {
  roomId: string
}

export function ClassroomPage({ roomId }: ClassroomPageProps) {
  const {
    currentUser,
    isAuthenticated,
    authReady,
    getRoomByCode,
    refreshRoom,
    joinRoom,
    switchRolePreview,
    setStudentWritePermission,
    setStudentHighlightPermission,
    revokeAllStudentWrite,
    addDemoStudent,
    removeRoomMember,
    applyRoomPresence,
    applyPermissionEvent,
  } = useClassroom()

  const normalizedRoomId = normalizeRoomCode(roomId)
  const room = getRoomByCode(normalizedRoomId)

  const [isSidebarOpen, setIsSidebarOpen] = useState(true)
  const [isShareOpen, setIsShareOpen] = useState(false)
  const [guestName, setGuestName] = useState(currentUser.name)
  const [workspaceHint, setWorkspaceHint] = useState('')
  const [syncNotice, setSyncNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [connectionStatus, setConnectionStatus] =
    useState<SocketConnectionStatus>('disconnected')

  const sidebarId = useId()
  const joinForm = useAccessibleForm()

  const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const [syncController] = useState(() => new WhiteboardSyncController())
  const wsClientRef = useRef<ClassroomWebSocketClient | null>(null)
  const pendingSnapshotRef = useRef<unknown[] | null>(null)
  const activeRoomCode = room?.roomCode ?? null

  useEffect(() => {
    if (!authReady || !isAuthenticated) return
    void refreshRoom(normalizedRoomId).catch(() => {
      // Room may require explicit join first
    })
  }, [authReady, isAuthenticated, normalizedRoomId, refreshRoom])

  useEffect(() => {
    const token = getStoredAuthToken()
    if (!authReady || !isAuthenticated || !activeRoomCode || !token) {
      return
    }

    const roomCode = activeRoomCode
    const client = new ClassroomWebSocketClient(roomCode, token, {
      onStatusChange: (nextStatus) => {
        setConnectionStatus(nextStatus)
      },
      onEvent: (event) => {
        if (event.type === 'BOARD_SNAPSHOT') {
          applyRoomPresence(roomCode, event.payload.onlineUserIds)
          if (excalidrawApiRef.current) {
            syncController.applyRemoteElements(
              excalidrawApiRef.current,
              event.payload.elements,
            )
          } else {
            pendingSnapshotRef.current = event.payload.elements
          }
          return
        }

        if (event.type === 'BOARD_UPDATE') {
          if (event.senderId !== currentUser.id) {
            syncController.applyRemoteElements(
              excalidrawApiRef.current,
              event.payload.elements,
            )
          }
          return
        }

        if (event.type === 'USER_PRESENCE') {
          applyRoomPresence(roomCode, event.payload.onlineUserIds)
          if (event.payload.refreshMembers) {
            void refreshRoom(roomCode)
          }
          return
        }

        if (event.type === 'PERMISSION_CHANGED') {
          applyPermissionEvent(roomCode, event.payload)
          if (event.payload.revokeAll && currentUser.role === 'STUDENT') {
            setSyncNotice('Educator revoked board write permissions.')
          } else if (event.payload.userId === currentUser.id) {
            setSyncNotice(
              event.payload.canWrite
                ? 'Educator granted you board write permission.'
                : 'Your board write permission was revoked (view-only).',
            )
          }
          return
        }

        if (event.type === 'ERROR') {
          setSyncNotice(event.payload.message)
        }
      },
    })

    wsClientRef.current = client
    client.connect()

    return () => {
      client.disconnect()
      wsClientRef.current = null
      syncController.dispose()
    }
  }, [
    authReady,
    isAuthenticated,
    activeRoomCode,
    currentUser.id,
    currentUser.role,
    syncController,
    applyRoomPresence,
    applyPermissionEvent,
    refreshRoom,
  ])

  const handleExcalidrawAPI = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      excalidrawApiRef.current = api
      if (pendingSnapshotRef.current) {
        syncController.applyRemoteElements(api, pendingSnapshotRef.current)
        pendingSnapshotRef.current = null
      }
    },
    [syncController],
  )

  const currentMember = room?.members.find((member) => member.userId === currentUser.id)
  const effectiveRole = currentMember?.role ?? currentUser.role
  const isEducatorView = effectiveRole === 'EDUCATOR'
  const canViewerWrite = isEducatorView || Boolean(currentMember?.permissions.canWrite)

  const handleSceneChange = useCallback(
    (elements: SceneElements) => {
      if (!isAuthenticated || !wsClientRef.current) return
      syncController.scheduleLocalBroadcast(
        elements,
        canViewerWrite,
        (latestElements) => {
          wsClientRef.current?.sendBoardUpdate([...latestElements])
        },
      )
    },
    [isAuthenticated, canViewerWrite, syncController],
  )

  if (!room) {
    const nameField = joinForm.getFieldProps(
      'guestName',
      'missing-room-name-hint',
      'missing-room-name-error',
    )

    const handleQuickEnter = async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      setActionError('')
      if (!isAuthenticated && !joinForm.validateFormOnSubmit(event.currentTarget)) return
      try {
        await joinRoom({
          roomCodeOrLink: normalizedRoomId,
          displayName: guestName,
          role: currentUser.role,
        })
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Unable to enter room.')
      }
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
                {isAuthenticated
                  ? 'Join this classroom to load the whiteboard and live roster.'
                  : 'This room is not in your local list yet. Confirm your display name to open a local classroom preview.'}
              </p>
            </div>

            {actionError ? (
              <p role="alert" className="error-banner">
                {actionError}
              </p>
            ) : null}

            <form
              className="stacked-form"
              onSubmit={(e) => void handleQuickEnter(e)}
              noValidate
            >
              {!isAuthenticated ? (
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
              ) : null}

              <div className="form-actions">
                <button type="submit" className="btn btn-primary">
                  Join &amp; Enter Classroom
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

  return (
    <div className="classroom-app">
      <ClassroomHeader
        room={room}
        viewerRole={effectiveRole}
        canViewerWrite={canViewerWrite}
        isAuthenticated={isAuthenticated}
        connectionStatus={connectionStatus}
        isSidebarOpen={isSidebarOpen}
        sidebarId={sidebarId}
        onToggleSidebar={() => setIsSidebarOpen((open) => !open)}
        onOpenShare={() => setIsShareOpen(true)}
        onSwitchRolePreview={switchRolePreview}
        onLeaveRoom={() => navigateTo('/dashboard')}
      />

      <div className="classroom-workspace">
        <main className="classroom-board-column">
          <ExcalidrawWrapper
            viewModeEnabled={!canViewerWrite}
            roomCode={room.roomCode}
            isCollaborating={isAuthenticated && connectionStatus === 'connected'}
            syncNotice={syncNotice}
            onExcalidrawAPI={handleExcalidrawAPI}
            onSceneChange={handleSceneChange}
          />

          <div className="classroom-tools-bar" role="region" aria-label="Classroom tools">
            <div className="tools-bar-group">
              <span className="tool-pill is-current">2D Board (Excalidraw)</span>
              <button
                type="button"
                className="tool-pill tool-pill-upcoming"
                onClick={() =>
                  setWorkspaceHint(
                    'Student Personal Highlight Layer is scheduled next in Phase 8.',
                  )
                }
              >
                Highlights (Phase 8)
              </button>
              <button
                type="button"
                className="tool-pill tool-pill-upcoming"
                onClick={() =>
                  setWorkspaceHint(
                    'Equation Editor (MathLive + KaTeX) is scheduled in Phase 9.',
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
                {isAuthenticated
                  ? connectionStatus === 'connected'
                    ? 'Live WebSocket board sync & presence active.'
                    : 'Connecting to live classroom WebSocket…'
                  : 'Offline Demo Mode · Sign in for live multi-user WebSocket sync.'}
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
            isAuthenticated={isAuthenticated}
            onToggleWrite={(userId, canWrite) => {
              void setStudentWritePermission(room.roomCode, userId, canWrite)
            }}
            onToggleHighlight={(userId, canHighlight) => {
              void setStudentHighlightPermission(room.roomCode, userId, canHighlight)
            }}
            onRevokeAllWrite={() => {
              void revokeAllStudentWrite(room.roomCode)
            }}
            onAddDemoStudent={() => addDemoStudent(room.roomCode)}
            onRemoveMember={(userId) => {
              void removeRoomMember(room.roomCode, userId)
            }}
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
