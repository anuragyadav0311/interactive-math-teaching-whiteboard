import { viewportCoordsToSceneCoords } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { AudioSink } from '../components/Classroom/AudioSink.tsx'
import { ClassroomHeader } from '../components/Classroom/ClassroomHeader.tsx'
import { EndMeetingDialog } from '../components/Classroom/EndMeetingDialog.tsx'
import { LessonDialog } from '../components/Classroom/LessonDialog.tsx'
import { PermissionPanel } from '../components/Classroom/PermissionPanel.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { EquationEditor } from '../components/Equation/EquationEditor.tsx'
import { Graph3DWorkspace } from '../components/Graph3D/Graph3DWorkspace.tsx'
import { createDefaultGraph3DObject } from '../components/Graph3D/surfaceMath.ts'
import ExcalidrawWrapper from '../components/Whiteboard/ExcalidrawWrapper.tsx'
import {
  WhiteboardSyncController,
  type SceneElements,
} from '../components/Whiteboard/whiteboardSync.ts'
import { useAccessibleForm } from '../hooks/useAccessibleForm.ts'
import { RouterLink } from '../router/Link.tsx'
import { navigateTo } from '../router/routes.ts'
import { getStoredAuthToken } from '../services/api.ts'
import { ClassroomAudioManager, type RemoteAudioStream } from '../services/audioRTC.ts'
import {
  ClassroomWebSocketClient,
  type SocketConnectionStatus,
} from '../services/websocket.ts'
import { normalizeRoomCode } from '../store/classroomStore.ts'
import { useClassroom } from '../store/useClassroom.ts'
import type {
  EquationObject,
  Graph3DObject,
  HighlightLayerMap,
  HighlightStroke,
  WorkspacePanelMode,
} from '../types/board.ts'

interface ClassroomPageProps {
  roomId: string
}

const HIGHLIGHT_COLORS = [
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Cyan', hex: '#06b6d4' },
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Green', hex: '#22c55e' },
]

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
    admitMember,
    admitAllWaiting,
    evictLocalMember,
    endRoom,
    markRoomEnded,
    applyRoomPresence,
    applyPermissionEvent,
  } = useClassroom()

  const normalizedRoomId = normalizeRoomCode(roomId)
  const room = getRoomByCode(normalizedRoomId)

  const [isSidebarOpen, setIsSidebarOpen] = useState(true)
  const [isShareOpen, setIsShareOpen] = useState(false)
  const [isEndDialogOpen, setIsEndDialogOpen] = useState(false)
  const [isLessonDialogOpen, setIsLessonDialogOpen] = useState(false)
  const [hasSyncedGraph, setHasSyncedGraph] = useState(false)
  const [endedByName, setEndedByName] = useState('')
  const [removedByName, setRemovedByName] = useState('')
  const [guestName, setGuestName] = useState(currentUser.name)
  const [workspaceHint, setWorkspaceHint] = useState('')
  const [syncNotice, setSyncNotice] = useState('')
  const [connectionStatus, setConnectionStatus] =
    useState<SocketConnectionStatus>('disconnected')
  const [actionError, setActionError] = useState('')

  const [isMicOn, setIsMicOn] = useState(false)
  const [isMicBusy, setIsMicBusy] = useState(false)
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false)
  const [audioStates, setAudioStates] = useState<Record<string, boolean>>({})
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<RemoteAudioStream[]>([])

  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null)
  const [isHighlightMode, setIsHighlightMode] = useState(false)
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0].hex)
  const [showClassHighlights, setShowClassHighlights] = useState(true)
  const [highlightMap, setHighlightMap] = useState<HighlightLayerMap>({})
  const [equations, setEquations] = useState<EquationObject[]>([])
  const [isEquationEditorOpen, setIsEquationEditorOpen] = useState(false)
  const [editingEquation, setEditingEquation] = useState<EquationObject | null>(null)
  const [workspaceMode, setWorkspaceMode] = useState<WorkspacePanelMode>('board')
  const [graph3d, setGraph3d] = useState<Graph3DObject>(() =>
    createDefaultGraph3DObject(),
  )

  const sidebarId = useId()
  const joinForm = useAccessibleForm()

  const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const [syncController] = useState(() => new WhiteboardSyncController())
  const wsClientRef = useRef<ClassroomWebSocketClient | null>(null)
  const audioManagerRef = useRef<ClassroomAudioManager | null>(null)
  const pendingSnapshotRef = useRef<unknown[] | null>(null)
  const hasSyncedGraphRef = useRef(false)
  const graph3dRef = useRef(graph3d)

  useEffect(() => {
    graph3dRef.current = graph3d
  }, [graph3d])

  const currentMember = room?.members.find((member) => member.userId === currentUser.id)
  const activeRoomCode = room?.roomCode ?? null
  const isRoomActive = room?.active ?? false
  const myAdmissionStatus = currentMember?.admissionStatus ?? null

  useEffect(() => {
    if (!authReady || !isAuthenticated) return
    void refreshRoom(normalizedRoomId).catch(() => {
      // Room may require explicit join first
    })
  }, [authReady, isAuthenticated, normalizedRoomId, refreshRoom])

  useEffect(() => {
    const token = getStoredAuthToken()
    if (
      !authReady ||
      !isAuthenticated ||
      !activeRoomCode ||
      !isRoomActive ||
      !myAdmissionStatus ||
      !token
    ) {
      return
    }

    const roomCode = activeRoomCode
    const audioManager = new ClassroomAudioManager(
      (signalType, payload) => {
        wsClientRef.current?.sendRtcSignal(signalType, payload)
      },
      (streams) => {
        setRemoteAudioStreams(streams)
      },
    )
    audioManagerRef.current = audioManager

    const client = new ClassroomWebSocketClient(roomCode, token, {
      onStatusChange: (nextStatus) => {
        setConnectionStatus(nextStatus)
      },
      onEvent: (event) => {
        if (event.type === 'WAITING_STATUS') {
          return
        }

        if (event.type === 'ADMISSION_DECISION') {
          if (event.payload.status === 'ADMITTED') {
            setSyncNotice('Host admitted you into the classroom.')
            void refreshRoom(roomCode)
          }
          return
        }

        if (event.type === 'MEMBER_REMOVED') {
          audioManager.dispose()
          setIsMicOn(false)
          setRemoteAudioStreams([])
          setRemovedByName(event.payload.removedBy || 'the host')
          evictLocalMember(roomCode, currentUser.id)
          client.disconnect()
          return
        }

        if (event.type === 'BOARD_SNAPSHOT') {
          applyRoomPresence(roomCode, event.payload.onlineUserIds)
          audioManager.syncOnlinePeers(event.payload.onlineUserIds, currentUser.id)
          if (event.payload.highlights) {
            setHighlightMap(event.payload.highlights)
          }
          if (event.payload.audioStates) {
            setAudioStates(event.payload.audioStates)
          }
          if (event.payload.equations) {
            setEquations(event.payload.equations)
          }
          if (event.payload.graphs && event.payload.graphs.length > 0) {
            hasSyncedGraphRef.current = true
            setHasSyncedGraph(true)
            setGraph3d(event.payload.graphs[0])
          }
          if (excalidrawApiRef.current) {
            syncController.applyRemoteElements(
              excalidrawApiRef.current,
              event.payload.elements,
              { isSnapshot: true },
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

        if (event.type === 'HIGHLIGHT_UPDATE') {
          const { userId, userName, strokes } = event.payload
          setHighlightMap((prev) => {
            if (strokes.length === 0) {
              const next = { ...prev }
              delete next[userId]
              return next
            }
            return {
              ...prev,
              [userId]: { userId, userName, strokes },
            }
          })
          return
        }

        if (event.type === 'HIGHLIGHT_CLEAR_ALL') {
          setHighlightMap({})
          setSyncNotice('Educator cleared all highlight overlays.')
          return
        }

        if (event.type === 'EQUATION_CREATED') {
          const incoming = event.payload.equation
          setEquations((prev) =>
            prev.some((eq) => eq.id === incoming.id) ? prev : [...prev, incoming],
          )
          return
        }

        if (event.type === 'OBJECT_MOVED') {
          const updated = event.payload
          setEquations((prev) =>
            prev.map((eq) => (eq.id === updated.id ? updated : eq)),
          )
          return
        }

        if (event.type === 'OBJECT_DELETED') {
          const deletedId = event.payload.id
          setEquations((prev) => prev.filter((eq) => eq.id !== deletedId))
          return
        }

        if (event.type === 'GRAPH_3D_CREATED') {
          hasSyncedGraphRef.current = true
          setHasSyncedGraph(true)
          setGraph3d(event.payload.graph)
          setWorkspaceMode((prev) => (prev === 'board' ? 'split' : prev))
          setSyncNotice('3D graph shared with the classroom.')
          return
        }

        if (event.type === 'GRAPH_TRANSFORM') {
          const { graphId, ...patch } = event.payload
          hasSyncedGraphRef.current = true
          setHasSyncedGraph(true)
          setGraph3d((prev) =>
            prev.id === graphId ? { ...prev, ...patch } : prev,
          )
          return
        }

        if (event.type === 'GRAPH_3D_DELETED') {
          hasSyncedGraphRef.current = false
          setHasSyncedGraph(false)
          setGraph3d(createDefaultGraph3DObject())
          setWorkspaceMode('board')
          return
        }

        if (event.type === 'AUDIO_STATE') {
          const { userId, micEnabled } = event.payload
          setAudioStates((prev) => ({
            ...prev,
            [userId]: micEnabled,
          }))
          return
        }

        if (event.type === 'HOST_MUTED') {
          audioManager.disableMic()
          setIsMicOn(false)
          setAudioStates((prev) => ({ ...prev, [currentUser.id]: false }))
          setSyncNotice(`Your microphone was muted by ${event.payload.mutedBy}.`)
          return
        }

        if (
          event.type === 'RTC_OFFER' ||
          event.type === 'RTC_ANSWER' ||
          event.type === 'RTC_ICE_CANDIDATE'
        ) {
          void audioManager.handleSignal(event.senderId, event.type, event.payload)
          return
        }

        if (event.type === 'MEETING_ENDED') {
          audioManager.dispose()
          setIsMicOn(false)
          setRemoteAudioStreams([])
          setEndedByName(event.payload.endedBy || 'the educator')
          markRoomEnded(roomCode)
          client.disconnect()
          return
        }

        if (event.type === 'USER_PRESENCE') {
          applyRoomPresence(roomCode, event.payload.onlineUserIds)
          if (myAdmissionStatus === 'ADMITTED') {
            audioManager.syncOnlinePeers(event.payload.onlineUserIds, currentUser.id)
          }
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
            if (event.payload.canHighlight === false) {
              setIsHighlightMode(false)
            }
            setSyncNotice(
              event.payload.canWrite
                ? 'Educator granted you board write permission.'
                : 'Your board write permission is disabled (view-only).',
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
      audioManager.dispose()
      audioManagerRef.current = null
      setIsMicOn(false)
      setRemoteAudioStreams([])
      syncController.dispose()
    }
  }, [
    authReady,
    isAuthenticated,
    activeRoomCode,
    isRoomActive,
    myAdmissionStatus,
    currentUser.id,
    currentUser.role,
    syncController,
    evictLocalMember,
    markRoomEnded,
    applyRoomPresence,
    applyPermissionEvent,
    refreshRoom,
  ])

  const handleExcalidrawAPI = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      excalidrawApiRef.current = api
      setExcalidrawAPI(api)
      if (pendingSnapshotRef.current) {
        syncController.applyRemoteElements(api, pendingSnapshotRef.current, {
          isSnapshot: true,
        })
        pendingSnapshotRef.current = null
      }
    },
    [syncController, setExcalidrawAPI],
  )

  const effectiveRole = currentMember?.role ?? currentUser.role
  const isEducatorView = effectiveRole === 'EDUCATOR'
  const canViewerWrite = isEducatorView || Boolean(currentMember?.permissions.canWrite)
  const canViewerHighlight =
    isEducatorView || (currentMember ? currentMember.permissions.canHighlight : true)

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

  const handleToggleMic = async () => {
    if (isMicBusy) return
    if (isMicOn) {
      audioManagerRef.current?.disableMic()
      setIsMicOn(false)
      setAudioStates((prev) => ({ ...prev, [currentUser.id]: false }))
      if (isAuthenticated) {
        wsClientRef.current?.sendAudioState(false)
      }
      return
    }

    if (!isAuthenticated) {
      setIsMicOn(true)
      setAudioStates((prev) => ({ ...prev, [currentUser.id]: true }))
      setSyncNotice('Offline Demo Mic active (live voice requires signed-in WebRTC).')
      return
    }

    setIsMicBusy(true)
    setSyncNotice('')
    try {
      await audioManagerRef.current?.enableMic()
      setIsMicOn(true)
      setAudioStates((prev) => ({ ...prev, [currentUser.id]: true }))
      wsClientRef.current?.sendAudioState(true)
    } catch (err) {
      setSyncNotice(
        err instanceof Error
          ? err.message
          : 'Microphone access was denied by your browser.',
      )
    } finally {
      setIsMicBusy(false)
    }
  }

  const updateMyHighlights = (nextStrokes: HighlightStroke[]) => {
    setHighlightMap((prev) => {
      if (nextStrokes.length === 0) {
        const next = { ...prev }
        delete next[currentUser.id]
        return next
      }
      return {
        ...prev,
        [currentUser.id]: {
          userId: currentUser.id,
          userName: currentUser.name,
          strokes: nextStrokes,
        },
      }
    })
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendHighlightUpdate(nextStrokes)
    }
  }

  const myStrokes = highlightMap[currentUser.id]?.strokes ?? []
  const totalHighlightCount = Object.values(highlightMap).reduce(
    (sum, layer) => sum + layer.strokes.length,
    0,
  )

  const handleSaveEquation = (normalizedLatex: string) => {
    if (!canViewerWrite) return

    if (editingEquation) {
      const targetId = editingEquation.id
      setEquations((prev) =>
        prev.map((eq) =>
          eq.id === targetId ? { ...eq, latex: normalizedLatex } : eq,
        ),
      )
      if (isAuthenticated && wsClientRef.current) {
        wsClientRef.current.sendObjectMoved({
          id: targetId,
          latex: normalizedLatex,
        })
      }
      setIsEquationEditorOpen(false)
      setEditingEquation(null)
      return
    }

    const appState = excalidrawApiRef.current?.getAppState()
    const baseCoords = appState
      ? viewportCoordsToSceneCoords(
          {
            clientX: (appState.offsetLeft || 0) + (appState.width || 600) * 0.35,
            clientY: (appState.offsetTop || 0) + (appState.height || 400) * 0.28,
          },
          appState,
        )
      : { x: 220, y: 180 }

    const offsetStep = (equations.length % 6) * 28
    const newEquation: EquationObject = {
      id: crypto.randomUUID(),
      type: 'equation',
      latex: normalizedLatex,
      x: Math.round(baseCoords.x + offsetStep),
      y: Math.round(baseCoords.y + offsetStep),
      scale: 1.1,
      rotation: 0,
    }

    setEquations((prev) => [...prev, newEquation])
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendEquationCreated(newEquation)
    }
    setIsEquationEditorOpen(false)
    setEditingEquation(null)
  }

  const handlePreviewEquationMove = (id: string, x: number, y: number) => {
    setEquations((prev) =>
      prev.map((eq) => (eq.id === id ? { ...eq, x, y } : eq)),
    )
  }

  const handleCommitEquationUpdate = (
    id: string,
    patch: Partial<Omit<EquationObject, 'id' | 'type'>>,
  ) => {
    if (!canViewerWrite) return
    setEquations((prev) =>
      prev.map((eq) => (eq.id === id ? { ...eq, ...patch } : eq)),
    )
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendObjectMoved({ id, ...patch })
    }
  }

  const handleDeleteEquation = (id: string) => {
    if (!canViewerWrite) return
    setEquations((prev) => prev.filter((eq) => eq.id !== id))
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendObjectDeleted(id)
    }
  }

  const handleUpdateGraph3D = (patch: Partial<Graph3DObject>) => {
    const nextGraph: Graph3DObject = { ...graph3dRef.current, ...patch }
    graph3dRef.current = nextGraph
    setGraph3d(nextGraph)

    if (!canViewerWrite || !isAuthenticated || !wsClientRef.current) {
      return
    }
    if (!hasSyncedGraphRef.current) {
      hasSyncedGraphRef.current = true
      setHasSyncedGraph(true)
      wsClientRef.current.sendGraph3DCreated(nextGraph)
    } else {
      wsClientRef.current.sendGraphTransform({
        graphId: nextGraph.id,
        ...patch,
      })
    }
  }

  if (removedByName) {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>Removed from Classroom</h1>
              <p className="muted-copy">
                You were removed from this meeting by {removedByName}. You can request to
                rejoin and wait in the waiting room for host approval.
              </p>
            </div>
            {actionError ? (
              <p role="alert" className="error-banner">
                {actionError}
              </p>
            ) : null}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setActionError('')
                  void joinRoom({
                    roomCodeOrLink: normalizedRoomId,
                    displayName: currentUser.name,
                    role: currentUser.role,
                  })
                    .then(() => {
                      setRemovedByName('')
                    })
                    .catch((err) => {
                      setActionError(
                        err instanceof Error ? err.message : 'Unable to rejoin room.',
                      )
                    })
                }}
              >
                Rejoin Waiting Room
              </button>
              <RouterLink to="/dashboard" className="btn btn-secondary">
                Back to Classrooms
              </RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!room || !currentMember) {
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
              <h1>Join Classroom {normalizedRoomId}</h1>
              <p className="muted-copy">
                {isAuthenticated
                  ? 'Request to enter this classroom. You will wait in the waiting room until the host admits you.'
                  : 'Confirm your display name to enter the classroom preview.'}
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
                  Request to Join Classroom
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

  if (!room.active) {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {room.roomCode}</p>
              <h1>Meeting Ended</h1>
              <p className="muted-copy">
                {endedByName
                  ? `This classroom session (${room.name}) was ended by ${endedByName}.`
                  : `This classroom session (${room.name}) has ended and is no longer accepting live updates.`}
              </p>
            </div>
            <div className="form-actions">
              <RouterLink to="/dashboard" className="btn btn-primary">
                Back to Classrooms
              </RouterLink>
              <RouterLink to="/" className="btn btn-secondary">
                Go to Home
              </RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (currentMember.admissionStatus !== 'ADMITTED') {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Waiting Room · {room.roomCode}</p>
              <h1>Waiting for the host to let you in</h1>
              <p className="muted-copy">
                You are in the waiting room for <strong>{room.name}</strong> (Host:{' '}
                {room.ownerName}). As soon as the educator admits you, the whiteboard will
                open automatically.
              </p>
            </div>

            <div className="waiting-status-box" role="status">
              <span className="status-dot status-dot-waiting" aria-hidden="true" />
              <span>
                {isAuthenticated
                  ? connectionStatus === 'connected'
                    ? 'Connected to waiting room — awaiting host approval…'
                    : 'Connecting to waiting room…'
                  : 'Offline Demo Waiting Room'}
              </span>
            </div>

            <div className="form-actions">
              {!isAuthenticated ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    void admitMember(room.roomCode, currentUser.id)
                  }}
                >
                  Simulate Host Admit (Demo)
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  void removeRoomMember(room.roomCode, currentUser.id).finally(() => {
                    navigateTo('/dashboard')
                  })
                }}
              >
                Leave Waiting Room
              </button>
            </div>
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
        isMicOn={isMicOn}
        isMicBusy={isMicBusy}
        isSpeakerMuted={isSpeakerMuted}
        isSidebarOpen={isSidebarOpen}
        sidebarId={sidebarId}
        onToggleMic={() => void handleToggleMic()}
        onToggleSpeaker={() => setIsSpeakerMuted((muted) => !muted)}
        onToggleSidebar={() => setIsSidebarOpen((open) => !open)}
        onOpenShare={() => setIsShareOpen(true)}
        onSwitchRolePreview={switchRolePreview}
        onLeaveRoom={() => navigateTo('/dashboard')}
        onEndMeeting={() => setIsEndDialogOpen(true)}
      />

      <AudioSink streams={remoteAudioStreams} muted={isSpeakerMuted} />

      <div className="classroom-workspace">
        <main className="classroom-board-column">
          <div
            className={
              workspaceMode === 'split'
                ? 'classroom-stage-panes is-split'
                : 'classroom-stage-panes'
            }
          >
            <ExcalidrawWrapper
              className={workspaceMode === 'graph3d' ? 'is-panel-hidden' : ''}
              viewModeEnabled={!canViewerWrite}
              roomCode={room.roomCode}
              isCollaborating={isAuthenticated && connectionStatus === 'connected'}
              syncNotice={syncNotice}
              excalidrawAPI={excalidrawAPI}
              currentUserId={currentUser.id}
              isHighlightActive={isHighlightMode && canViewerHighlight}
              canHighlight={canViewerHighlight}
              showClassHighlights={showClassHighlights}
              activeHighlightColor={highlightColor}
              highlightMap={highlightMap}
              equations={equations}
              onUpdateMyHighlights={updateMyHighlights}
              onPreviewEquationMove={handlePreviewEquationMove}
              onCommitEquationUpdate={handleCommitEquationUpdate}
              onEditEquation={(eq) => {
                setEditingEquation(eq)
                setIsEquationEditorOpen(true)
              }}
              onDeleteEquation={handleDeleteEquation}
              onExcalidrawAPI={handleExcalidrawAPI}
              onSceneChange={handleSceneChange}
            />

            {workspaceMode !== 'board' ? (
              <Graph3DWorkspace
                graph={graph3d}
                isAuthenticated={isAuthenticated}
                canWrite={canViewerWrite}
                onUpdateGraph={handleUpdateGraph3D}
              />
            ) : null}
          </div>

          <div className="classroom-tools-bar" role="region" aria-label="Classroom tools">
            <div className="tools-bar-group">
              <button
                type="button"
                className={
                  workspaceMode === 'board' && !isHighlightMode
                    ? 'tool-pill is-current'
                    : 'tool-pill'
                }
                aria-pressed={workspaceMode === 'board' && !isHighlightMode}
                onClick={() => {
                  setWorkspaceMode('board')
                  setIsHighlightMode(false)
                  setWorkspaceHint('')
                }}
              >
                2D Board
              </button>

              <button
                type="button"
                className={
                  workspaceMode !== 'graph3d' && isHighlightMode
                    ? 'tool-pill is-current'
                    : 'tool-pill'
                }
                aria-pressed={workspaceMode !== 'graph3d' && isHighlightMode}
                disabled={!canViewerHighlight}
                onClick={() => {
                  if (workspaceMode === 'graph3d') {
                    setWorkspaceMode('board')
                  }
                  setIsHighlightMode((prev) => !prev)
                }}
              >
                {canViewerHighlight ? 'Highlight Layer' : 'Highlight Disabled'}
              </button>

              {isHighlightMode && canViewerHighlight ? (
                <div className="highlight-controls" role="group" aria-label="Highlight color">
                  {HIGHLIGHT_COLORS.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      className={
                        highlightColor === swatch.hex
                          ? 'color-swatch-btn is-selected'
                          : 'color-swatch-btn'
                      }
                      aria-label={`Highlight color ${swatch.name}`}
                      aria-pressed={highlightColor === swatch.hex}
                      onClick={() => setHighlightColor(swatch.hex)}
                    >
                      <span
                        className="color-swatch-dot"
                        style={{ backgroundColor: swatch.hex }}
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              ) : null}

              {myStrokes.length > 0 ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => updateMyHighlights(myStrokes.slice(0, -1))}
                  >
                    Undo Highlight
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => updateMyHighlights([])}
                  >
                    Clear Mine ({myStrokes.length})
                  </button>
                </>
              ) : null}

              <button
                type="button"
                className="btn btn-ghost btn-xs"
                aria-pressed={showClassHighlights}
                onClick={() => setShowClassHighlights((prev) => !prev)}
              >
                {showClassHighlights ? 'Hide Class Highlights' : 'Show Class Highlights'}
              </button>

              {isEducatorView && totalHighlightCount > 0 ? (
                <button
                  type="button"
                  className="btn btn-danger-soft btn-xs"
                  onClick={() => {
                    setHighlightMap({})
                    if (isAuthenticated && wsClientRef.current) {
                      wsClientRef.current.sendClearAllHighlights()
                    }
                  }}
                >
                  Clear All ({totalHighlightCount})
                </button>
              ) : null}

              <button
                type="button"
                className="tool-pill"
                disabled={!canViewerWrite}
                onClick={() => {
                  setWorkspaceHint('')
                  setEditingEquation(null)
                  setIsEquationEditorOpen(true)
                }}
              >
                {equations.length > 0
                  ? `+ Add Equation (${equations.length})`
                  : '+ Add Equation'}
              </button>
              <button
                type="button"
                className={workspaceMode === 'graph3d' ? 'tool-pill is-current' : 'tool-pill'}
                aria-pressed={workspaceMode === 'graph3d'}
                onClick={() => {
                  setWorkspaceHint('')
                  setIsHighlightMode(false)
                  setWorkspaceMode((prev) => (prev === 'graph3d' ? 'board' : 'graph3d'))
                }}
              >
                3D Graph
              </button>
              <button
                type="button"
                className={workspaceMode === 'split' ? 'tool-pill is-current' : 'tool-pill'}
                aria-pressed={workspaceMode === 'split'}
                onClick={() => {
                  setWorkspaceHint('')
                  setWorkspaceMode((prev) => (prev === 'split' ? 'board' : 'split'))
                }}
              >
                Split 2D + 3D
              </button>
              <button
                type="button"
                className="tool-pill"
                onClick={() => {
                  setWorkspaceHint('')
                  setIsLessonDialogOpen(true)
                }}
              >
                Lessons
              </button>
            </div>

            {workspaceHint ? (
              <p role="status" className="tools-bar-hint">
                {workspaceHint}
              </p>
            ) : (
              <p className="tools-bar-hint">
                {isHighlightMode
                  ? 'Drawing on personal Layer 2 overlay.'
                  : isAuthenticated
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
            audioStates={audioStates}
            onAdmitMember={(userId) => {
              void admitMember(room.roomCode, userId)
            }}
            onAdmitAllWaiting={() => {
              void admitAllWaiting(room.roomCode)
            }}
            onToggleWrite={(userId, canWrite) => {
              void setStudentWritePermission(room.roomCode, userId, canWrite)
            }}
            onToggleHighlight={(userId, canHighlight) => {
              void setStudentHighlightPermission(room.roomCode, userId, canHighlight)
            }}
            onRevokeAllWrite={() => {
              void revokeAllStudentWrite(room.roomCode)
            }}
            onMuteMember={(userId) => {
              wsClientRef.current?.sendHostMuteUser(userId)
            }}
            onMuteAllStudents={() => {
              wsClientRef.current?.sendHostMuteAll()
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

      <EndMeetingDialog
        room={room}
        open={isEndDialogOpen}
        onClose={() => setIsEndDialogOpen(false)}
        onConfirmEnd={async () => {
          await endRoom(room.roomCode)
          setIsEndDialogOpen(false)
          navigateTo('/dashboard')
        }}
      />

      <EquationEditor
        open={isEquationEditorOpen}
        token={getStoredAuthToken()}
        initialEquation={editingEquation}
        onSubmitEquation={handleSaveEquation}
        onClose={() => {
          setIsEquationEditorOpen(false)
          setEditingEquation(null)
        }}
      />

      <LessonDialog
        open={isLessonDialogOpen}
        roomCode={room.roomCode}
        roomName={room.name}
        isAuthenticated={isAuthenticated}
        canWrite={canViewerWrite}
        getBoardElements={() => [
          ...(excalidrawApiRef.current?.getSceneElements() ?? []),
        ]}
        equations={equations}
        graph3d={graph3d}
        hasGraph3d={workspaceMode !== 'board' || hasSyncedGraph}
        onApplyLesson={(lesson) => {
          if (excalidrawApiRef.current) {
            syncController.applyRemoteElements(
              excalidrawApiRef.current,
              lesson.board_state,
              { isSnapshot: true },
            )
          }
          setEquations(lesson.equations)
          if (lesson.graphs.length > 0) {
            hasSyncedGraphRef.current = true
            setHasSyncedGraph(true)
            setGraph3d(lesson.graphs[0])
            setWorkspaceMode((prev) => (prev === 'board' ? 'split' : prev))
          }
          setSyncNotice(`Loaded lesson "${lesson.title}".`)
        }}
        onClose={() => setIsLessonDialogOpen(false)}
      />
    </div>
  )
}
