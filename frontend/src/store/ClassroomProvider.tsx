import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ApiError, SessionChangedError } from '../services/api.ts'
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
  updateDisplayName,
} from '../services/auth.ts'
import {
  admitAllBackendWaiting,
  deleteBackendRoom,
  admitBackendMember,
  createBackendRoom,
  endBackendRoom,
  fetchBackendRoom,
  fetchMyRooms,
  joinBackendRoom,
  removeBackendRoomMember,
  revokeAllBackendParticipantWrite,
  updateBackendMemberPermissions,
} from '../services/rooms.ts'
import type { ClassroomRoom, UserSession } from '../types/classroom.ts'
import {
  getSessionSnapshot,
  isSessionCurrent,
  subscribeSession,
} from '../services/session.ts'
import {
  ClassroomContext,
  type AuthState,
  type ClassroomContextValue,
  type CreateRoomInput,
  type JoinRoomInput,
  type LoginAccountInput,
  type RegisterAccountInput,
} from './ClassroomContext.ts'
import {
  applyViewerToRoom,
  buildMember,
  createInitialStoreState,
  createUserId,
  extractInviteToken,
  generateRoomCode,
  isInvitationToken,
  loadStoreState,
  normalizeRoomCode,
  normalizeRoomIdentifier,
  pickNextDemoParticipantName,
  saveStoreState,
  type ClassroomStoreState,
} from './classroomStore.ts'
import {
  applyPresenceToRoom,
  forgetRoomPresence,
  recordPresence,
  reconcileRoomPresence,
  type PresenceByRoom,
} from './presence.ts'

function initialAuthState(session: ReturnType<typeof getSessionSnapshot>): AuthState {
  if (session.token) return 'loading'
  return session.reason === 'expired' ? 'expired' : 'anonymous'
}

export function ClassroomProvider({ children }: { children: ReactNode }) {
  const [initialSession] = useState(() => getSessionSnapshot())
  const [state, setState] = useState<ClassroomStoreState>(() => loadStoreState())
  const [sessionSnapshot, setSessionSnapshot] = useState(initialSession)
  const [authState, setAuthState] = useState<AuthState>(() =>
    initialAuthState(initialSession),
  )
  const [authAttempt, setAuthAttempt] = useState(0)
  const isAuthenticated = authState === 'authenticated'
  const authReady = authState !== 'loading'
  const lastSessionRef = useRef(initialSession)
  const roomsRef = useRef(state.rooms)
  // Presence outlives any single roster fetch. It is deliberately not part of
  // `state`: it is transient, must never be written to localStorage, and must
  // not be clobbered when roster data replaces `members`.
  const presenceRef = useRef<PresenceByRoom>({})

  useEffect(() => {
    roomsRef.current = state.rooms
  }, [state.rooms])

  useEffect(() => {
    if (!isAuthenticated) {
      saveStoreState(state)
    }
  }, [state, isAuthenticated])

  useEffect(
    () =>
      subscribeSession((snapshot) => {
        const previous = lastSessionRef.current
        if (snapshot.generation === previous.generation) return
        lastSessionRef.current = snapshot
        setSessionSnapshot(snapshot)
        presenceRef.current = {}
        if (!snapshot.token) {
          setState(loadStoreState())
          setAuthState(snapshot.reason === 'expired' ? 'expired' : 'anonymous')
          return
        }
        // Never leave another account's rooms or membership visible while the
        // new identity is being loaded.
        setState(createInitialStoreState())
        setAuthState('loading')
      }),
    [],
  )

  // Single choke point for "roster data just entered state". Anything built from
  // an HTTP payload passes through here, so the API's `status: 'away'` can never
  // overwrite a fresher presence frame.
  const reconcileRoom = useCallback(
    (room: ClassroomRoom): ClassroomRoom =>
      reconcileRoomPresence(room, presenceRef.current),
    [],
  )

  useEffect(() => {
    const session = getSessionSnapshot()
    if (!session.token) {
      setAuthState(session.reason === 'expired' ? 'expired' : 'anonymous')
      return
    }
    const generation = session.generation
    let active = true
    setAuthState('loading')

    void fetchCurrentUser()
      .then(async (user) => {
        if (!active || !isSessionCurrent(generation)) return
        const rooms = await fetchMyRooms().catch((error: unknown) => {
          if (error instanceof SessionChangedError) throw error
          // A failed room-list fetch must not replace the previous list with [].
          return null
        })
        if (!active || !isSessionCurrent(generation)) return
        setState((prev) => ({
          currentUser: user,
          rooms: (rooms ?? (prev.currentUser.id === user.id ? prev.rooms : [])).map(reconcileRoom),
        }))
        setAuthState('authenticated')
      })
      .catch((error: unknown) => {
        if (!active || error instanceof SessionChangedError) return
        if (!isSessionCurrent(generation)) return
        setAuthState(
          error instanceof ApiError && error.status === 401 ? 'expired' : 'error',
        )
      })

    return () => {
      active = false
    }
  }, [sessionSnapshot.generation, sessionSnapshot.token, authAttempt, reconcileRoom])

  const retryAuth = useCallback(() => {
    setAuthAttempt((attempt) => attempt + 1)
  }, [])

  const upsertRoom = useCallback(
    (updatedRoom: ClassroomRoom) => {
      setState((prev) => {
        const existingRoom = prev.rooms.find((r) => r.roomCode === updatedRoom.roomCode)
        if (!existingRoom) {
          return {
            ...prev,
            rooms: [reconcileRoom(updatedRoom), ...prev.rooms],
          }
        }

        // Fallback for members with no presence entry yet (offline demo mode):
        // keep whatever status they already had rather than resetting to away.
        const previousStatusByUserId = new Map(
          existingRoom.members.map((m) => [m.userId, m.status]),
        )
        const mergedRoom: ClassroomRoom = {
          ...updatedRoom,
          members: updatedRoom.members.map((member) => ({
            ...member,
            status: previousStatusByUserId.get(member.userId) ?? member.status,
          })),
        }

        return {
          ...prev,
          rooms: prev.rooms.map((r) =>
            r.roomCode === updatedRoom.roomCode ? reconcileRoom(mergedRoom) : r,
          ),
        }
      })
    },
    [reconcileRoom],
  )

  const getRoomByCode = useCallback(
    (roomCode: string) => {
      const normalized = normalizeRoomIdentifier(roomCode)
      return state.rooms.find(
        (room) => room.roomCode.toUpperCase() === normalized || room.id === normalized,
      )
    },
    [state.rooms],
  )

  const refreshRooms = useCallback(async () => {
    if (!isAuthenticated) return
    const generation = getSessionSnapshot().generation
    const backendRooms = await fetchMyRooms()
    if (!isSessionCurrent(generation)) throw new SessionChangedError()
    setState((prev) => ({
      ...prev,
      rooms: backendRooms.map(reconcileRoom),
    }))
  }, [isAuthenticated, reconcileRoom])

  const refreshRoom = useCallback(
    async (roomCode: string): Promise<ClassroomRoom | null> => {
      const normalized = normalizeRoomIdentifier(roomCode)
      if (authState === 'loading') {
        throw new ApiError(0, 'Still restoring your account. Try again in a moment.')
      }
      if (!isAuthenticated) {
        return (
          roomsRef.current.find(
            (r) => r.roomCode.toUpperCase() === normalized || r.id === normalized,
          ) ?? null
        )
      }
      const generation = getSessionSnapshot().generation
      const room = await fetchBackendRoom(normalized)
      if (!isSessionCurrent(generation)) throw new SessionChangedError()
      upsertRoom(room)
      // Return the reconciled room, not the raw payload, so callers never read
      // the API's stale "away" statuses.
      return reconcileRoom(room)
    },
    [authState, isAuthenticated, reconcileRoom, upsertRoom],
  )

  const registerAccount = useCallback(async (input: RegisterAccountInput) => {
    const user = await registerUser(input)
    const generation = getSessionSnapshot().generation
    const backendRooms = await fetchMyRooms().catch((error: unknown) => {
      if (error instanceof SessionChangedError) throw error
      return null
    })
    if (!isSessionCurrent(generation)) return
    setState((prev) => ({
      currentUser: user,
      rooms: (backendRooms ?? (prev.currentUser.id === user.id ? prev.rooms : [])).map(reconcileRoom),
    }))
    setAuthState('authenticated')
  }, [reconcileRoom])

  const loginAccount = useCallback(async (input: LoginAccountInput) => {
    const user = await loginUser(input)
    const generation = getSessionSnapshot().generation
    const backendRooms = await fetchMyRooms().catch((error: unknown) => {
      if (error instanceof SessionChangedError) throw error
      return null
    })
    if (!isSessionCurrent(generation)) return
    setState((prev) => ({
      currentUser: user,
      rooms: (backendRooms ?? (prev.currentUser.id === user.id ? prev.rooms : [])).map(reconcileRoom),
    }))
    setAuthState('authenticated')
  }, [reconcileRoom])

  const refreshAccount = useCallback(async () => {
    if (!isAuthenticated) return
    const generation = getSessionSnapshot().generation
    const user = await fetchCurrentUser()
    if (!isSessionCurrent(generation)) return
    setState((prev) => prev.currentUser.id === user.id ? { ...prev, currentUser: user } : prev)
  }, [isAuthenticated])

  const updateProfileName = useCallback(async (name: string) => {
    const generation = getSessionSnapshot().generation
    const user = await updateDisplayName(name)
    if (!isSessionCurrent(generation)) return
    setState((prev) => prev.currentUser.id !== user.id ? prev : {
      currentUser: user,
      rooms: prev.rooms.map((room) => ({
        ...room,
        ownerName: room.ownerId === user.id ? user.name : room.ownerName,
        members: room.members.map((member) => member.userId === user.id
          ? { ...member, name: user.name }
          : member),
      })),
    })
  }, [])

  const logoutAccount = useCallback(async () => {
    const signedOutEverywhere = await logoutUser()
    // A new sign-in in another tab during logout must not be erased here.
    if (getSessionSnapshot().token !== null) return signedOutEverywhere
    presenceRef.current = {}
    setState(loadStoreState())
    setAuthState('anonymous')
    return signedOutEverywhere
  }, [])

  const updateSession = useCallback(
    (session: { name: string; email?: string }) => {
      if (isAuthenticated) return
      const cleanName = session.name.trim() || 'Guest User'
      const cleanEmail = session.email?.trim() ?? ''
      setState((prev) => {
        const nextUser: UserSession = {
          id: prev.currentUser.id,
          name: cleanName,
          email: cleanEmail,
        }
        const nextRooms = prev.rooms.map((room) => ({
          ...room,
          members: room.members.map((member) =>
            member.userId === nextUser.id
              ? { ...member, name: cleanName }
              : member,
          ),
        }))
        return { currentUser: nextUser, rooms: nextRooms }
      })
    },
    [isAuthenticated],
  )

  const createRoom = useCallback(
    async (input: CreateRoomInput): Promise<ClassroomRoom> => {
      if (isAuthenticated) {
        const created = await createBackendRoom({
          name: input.name,
          subject: input.subject,
          joinDomainPolicy: input.joinDomainPolicy,
          allowedDomains: input.allowedDomains,
        })
        upsertRoom(created)
        return created
      }

      const roomCode = generateRoomCode()
      const now = new Date().toISOString()
      const hostUser: UserSession = { ...state.currentUser }
      const newRoom: ClassroomRoom = {
        id: roomCode,
        roomCode,
        name: input.name.trim(),
        subject: input.subject?.trim() ?? '',
        ownerId: hostUser.id,
        ownerName: hostUser.name,
        active: true,
        createdAt: now,
        // Whoever creates a room hosts it. There is no role to preview or
        // switch: hosting is this membership, in this room.
        members: [buildMember(roomCode, hostUser, { isHost: true })],
        // A guest room has no server behind it, so no policy can be enforced.
        // Saying OPEN is the honest answer, not a default that pretends.
        joinDomainPolicy: 'OPEN',
        allowedDomains: [],
      }

      setState((prev) => ({
        currentUser: prev.currentUser,
        rooms: [newRoom, ...prev.rooms],
      }))

      return newRoom
    },
    [isAuthenticated, state.currentUser, upsertRoom],
  )

  const joinRoom = useCallback(
    async (
      input: JoinRoomInput,
    ): Promise<{ room: ClassroomRoom; createdStub: boolean }> => {
      // Backend joins use the invitation token; the offline demo path still
      // works on a local pseudo-code.
      if (isAuthenticated) {
        const token = extractInviteToken(input.roomCodeOrLink)
        if (!isInvitationToken(token)) {
          throw new ApiError(
            400,
            'Room codes and room addresses are not invitations. Open the host’s invitation link instead.',
          )
        }
        const joined = await joinBackendRoom(token)
        upsertRoom(joined)
        return { room: joined, createdStub: false }
      }

      const normalizedCode = normalizeRoomCode(input.roomCodeOrLink)

      const existing = state.rooms.find(
        (room) => room.roomCode.toUpperCase() === normalizedCode,
      )
      const nextName = input.displayName?.trim() || state.currentUser.name
      const nextUser: UserSession = {
        ...state.currentUser,
        name: nextName,
      }

      if (existing) {
        const alreadyInRoom = existing.members.some(
          (member) => member.userId === nextUser.id,
        )
        const updatedRoom: ClassroomRoom = alreadyInRoom
          ? {
              ...existing,
              members: existing.members.map((member) =>
                member.userId === nextUser.id
                  ? {
                      ...member,
                      name: nextName,
                      status: 'online',
                    }
                  : member,
              ),
            }
          : {
              ...existing,
              members: [...existing.members, buildMember(existing.roomCode, nextUser)],
            }

        setState((prev) => ({
          currentUser: nextUser,
          rooms: prev.rooms.map((room) =>
            room.roomCode === existing.roomCode ? updatedRoom : room,
          ),
        }))
        return { room: updatedRoom, createdStub: false }
      }

      const now = new Date().toISOString()
      const stubRoom: ClassroomRoom = {
        id: normalizedCode,
        roomCode: normalizedCode,
        name: `Room ${normalizedCode}`,
        subject: 'Live Mathematics Session',
        ownerId: 'usr_host_remote',
        ownerName: 'Room Host',
        active: true,
        createdAt: now,
        members: [
          buildMember(
            normalizedCode,
            { id: 'usr_host_remote', name: 'Room Host' },
            { isHost: true },
          ),
          buildMember(normalizedCode, nextUser),
        ],
        // A locally-invented room has no server behind it, so no policy can be
        // enforced for it. Saying OPEN is the honest description.
        joinDomainPolicy: 'OPEN',
        allowedDomains: [],
      }

      setState((prev) => ({
        currentUser: nextUser,
        rooms: [stubRoom, ...prev.rooms],
      }))
      return { room: stubRoom, createdStub: true }
    },
    [isAuthenticated, state.currentUser, state.rooms, upsertRoom],
  )

  const setParticipantWritePermission = useCallback(
    async (roomCode: string, userId: string, canWrite: boolean) => {
      if (isAuthenticated) {
        const updatedMember = await updateBackendMemberPermissions(roomCode, userId, {
          canWrite,
        })
        setState((prev) => ({
          ...prev,
          rooms: prev.rooms.map((room) =>
            room.roomCode === roomCode
              ? reconcileRoom({
                  ...room,
                  members: room.members.map((m) =>
                    m.userId === userId ? updatedMember : m,
                  ),
                })
              : room,
          ),
        }))
        return
      }

      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) => {
          if (room.roomCode !== roomCode) return room
          return {
            ...room,
            members: room.members.map((member) =>
              member.userId === userId
                ? {
                    ...member,
                    permissions: { ...member.permissions, canWrite },
                  }
                : member,
            ),
          }
        }),
      }))
    },
    [isAuthenticated, reconcileRoom],
  )

  const setParticipantHighlightPermission = useCallback(
    async (roomCode: string, userId: string, canHighlight: boolean) => {
      if (isAuthenticated) {
        const updatedMember = await updateBackendMemberPermissions(roomCode, userId, {
          canHighlight,
        })
        setState((prev) => ({
          ...prev,
          rooms: prev.rooms.map((room) =>
            room.roomCode === roomCode
              ? reconcileRoom({
                  ...room,
                  members: room.members.map((m) =>
                    m.userId === userId ? updatedMember : m,
                  ),
                })
              : room,
          ),
        }))
        return
      }

      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) => {
          if (room.roomCode !== roomCode) return room
          return {
            ...room,
            members: room.members.map((member) =>
              member.userId === userId
                ? {
                    ...member,
                    permissions: { ...member.permissions, canHighlight },
                  }
                : member,
            ),
          }
        }),
      }))
    },
    [isAuthenticated, reconcileRoom],
  )

  const deleteRoom = useCallback(
    async (roomCode: string) => {
      if (isAuthenticated) {
        await deleteBackendRoom(roomCode)
      }
      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.filter((room) => room.roomCode !== roomCode),
      }))
    },
    [isAuthenticated],
  )

  const grantParticipantAccess = useCallback(
    async (roomCode: string, userId: string, level: 'write' | 'highlight') => {
      if (!isAuthenticated) return
      // "Highlight only" is sent as an explicit pair (write off, highlight on) so
      // there is never a window where the student has neither.
      const updatedMember = await updateBackendMemberPermissions(
        roomCode,
        userId,
        level === 'write'
          ? { canWrite: true }
          : { canWrite: false, canHighlight: true },
      )
      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) =>
          room.roomCode === roomCode
            ? reconcileRoom({
                ...room,
                members: room.members.map((m) =>
                  m.userId === userId ? updatedMember : m,
                ),
              })
            : room,
        ),
      }))
    },
    [isAuthenticated, reconcileRoom],
  )

  const revokeAllParticipantWrite = useCallback(
    async (roomCode: string) => {
      if (isAuthenticated) {
        const updated = await revokeAllBackendParticipantWrite(roomCode)
        upsertRoom(updated)
        return
      }

      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) => {
          if (room.roomCode !== roomCode) return room
          return {
            ...room,
            members: room.members.map((member) =>
              // The host keeps editing rights in their own room; everyone else
              // loses them. This used to filter on the old role label.
              member.isHost
                ? member
                : {
                    ...member,
                    permissions: { ...member.permissions, canWrite: false },
                  },
            ),
          }
        }),
      }))
    },
    [isAuthenticated, upsertRoom],
  )

  const addDemoParticipant = useCallback(
    (roomCode: string) => {
      if (isAuthenticated) return
      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) => {
          if (room.roomCode !== roomCode) return room
          const name = pickNextDemoParticipantName(room.members)
          const demoMember = buildMember(room.roomCode, {
            id: createUserId(),
            name,
          })
          return {
            ...room,
            members: [...room.members, demoMember],
          }
        }),
      }))
    },
    [isAuthenticated],
  )

  const evictLocalMember = useCallback((roomCode: string, userId: string) => {
    setState((prev) => ({
      ...prev,
      rooms: prev.rooms.map((room) => {
        if (room.roomCode !== roomCode) return room
        return {
          ...room,
          members: room.members.filter((member) => member.userId !== userId),
        }
      }),
    }))
  }, [])

  const removeRoomMember = useCallback(
    async (roomCode: string, userId: string) => {
      if (isAuthenticated) {
        await removeBackendRoomMember(roomCode, userId)
      }
      evictLocalMember(roomCode, userId)
    },
    [isAuthenticated, evictLocalMember],
  )

  const admitMember = useCallback(
    async (roomCode: string, userId: string) => {
      if (isAuthenticated) {
        const updatedMember = await admitBackendMember(roomCode, userId)
        setState((prev) => ({
          ...prev,
          rooms: prev.rooms.map((room) =>
            room.roomCode === roomCode
              ? reconcileRoom({
                  ...room,
                  members: room.members.map((m) =>
                    m.userId === userId ? updatedMember : m,
                  ),
                })
              : room,
          ),
        }))
        return
      }

      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) =>
          room.roomCode === roomCode
            ? {
                ...room,
                members: room.members.map((m) =>
                  m.userId === userId ? { ...m, admissionStatus: 'ADMITTED' } : m,
                ),
              }
            : room,
        ),
      }))
    },
    [isAuthenticated, reconcileRoom],
  )

  const admitAllWaiting = useCallback(
    async (roomCode: string) => {
      if (isAuthenticated) {
        const updated = await admitAllBackendWaiting(roomCode)
        upsertRoom(updated)
        return
      }

      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) =>
          room.roomCode === roomCode
            ? {
                ...room,
                members: room.members.map((m) => ({
                  ...m,
                  admissionStatus: 'ADMITTED',
                })),
              }
            : room,
        ),
      }))
    },
    [isAuthenticated, upsertRoom],
  )

  const markRoomEnded = useCallback((roomCode: string) => {
    setState((prev) => ({
      ...prev,
      rooms: prev.rooms.map((room) =>
        room.roomCode === roomCode ? { ...room, active: false } : room,
      ),
    }))
  }, [])

  const endRoom = useCallback(
    async (roomCode: string) => {
      // Ending a session closes every socket, so nobody is online afterwards.
      // Drop presence before the roster lands, otherwise the ended room would
      // keep showing live participants.
      presenceRef.current = forgetRoomPresence(presenceRef.current, roomCode)
      if (isAuthenticated) {
        const updated = await endBackendRoom(roomCode)
        upsertRoom(updated)
        return
      }
      markRoomEnded(roomCode)
    },
    [isAuthenticated, markRoomEnded, upsertRoom],
  )

  const applyRoomPresence = useCallback(
    (roomCode: string, onlineUserIds: string[]) => {
      // Record first: any roster fetch that resolves from here on re-applies
      // this frame instead of the API's "away" placeholders.
      presenceRef.current = recordPresence(presenceRef.current, roomCode, onlineUserIds)
      const latest = presenceRef.current[roomCode] ?? []
      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) =>
          room.roomCode === roomCode ? applyPresenceToRoom(room, latest) : room,
        ),
      }))
    },
    [],
  )

  const applyPermissionEvent = useCallback(
    (
      roomCode: string,
      payload: {
        userId: string | null
        canWrite: boolean | null
        canHighlight: boolean | null
        revokeAll?: boolean
      },
    ) => {
      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) => {
          if (room.roomCode !== roomCode) return room
          return {
            ...room,
            members: room.members.map((member) => {
              // A blanket revoke never touches the host: locking the host out of
              // their own board would leave a room nobody can edit.
              if (payload.revokeAll && !member.isHost) {
                return {
                  ...member,
                  permissions: { ...member.permissions, canWrite: false },
                }
              }
              if (payload.userId && member.userId === payload.userId) {
                return {
                  ...member,
                  permissions: {
                    ...member.permissions,
                    canWrite:
                      payload.canWrite !== null
                        ? payload.canWrite
                        : member.permissions.canWrite,
                    canHighlight:
                      payload.canHighlight !== null
                        ? payload.canHighlight
                        : member.permissions.canHighlight,
                  },
                }
              }
              return member
            }),
          }
        }),
      }))
    },
    [],
  )

  /**
   * Adopt the server's answer about this connection's standing.
   *
   * The snapshot is sent on every connect and always precedes any frame that
   * follows it, so this cannot be overtaken by an older value. It is the path
   * back to the truth for a client that was offline when its permission
   * changed.
   */
  const applyViewerSnapshot = useCallback(
    (
      roomCode: string,
      viewer: {
        userId: string
        isHost: boolean
        canWrite: boolean
        canHighlight: boolean
      },
    ) => {
      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) =>
          room.roomCode === roomCode ? applyViewerToRoom(room, viewer) : room,
        ),
      }))
    },
    [],
  )

  const resetDemoWorkspace = useCallback(() => {
    if (isAuthenticated) return
    presenceRef.current = {}
    const fresh = createInitialStoreState()
    setState(fresh)
  }, [isAuthenticated])

  const value = useMemo<ClassroomContextValue>(
    () => ({
      currentUser: state.currentUser,
      rooms: state.rooms,
      isAuthenticated,
      authReady,
      authState,
      retryAuth,
      getRoomByCode,
      registerAccount,
      loginAccount,
      logoutAccount,
      refreshRooms,
      refreshRoom,
      refreshAccount,
      updateProfileName,
      updateSession,
      createRoom,
      joinRoom,
      setParticipantWritePermission,
      setParticipantHighlightPermission,
      grantParticipantAccess,
      revokeAllParticipantWrite,
      deleteRoom,
      addDemoParticipant,
      removeRoomMember,
      admitMember,
      admitAllWaiting,
      evictLocalMember,
      endRoom,
      markRoomEnded,
      applyRoomPresence,
      applyPermissionEvent,
      applyViewerSnapshot,
      resetDemoWorkspace,
    }),
    [
      state.currentUser,
      state.rooms,
      isAuthenticated,
      authReady,
      authState,
      retryAuth,
      getRoomByCode,
      registerAccount,
      loginAccount,
      logoutAccount,
      refreshRooms,
      refreshRoom,
      refreshAccount,
      updateProfileName,
      updateSession,
      createRoom,
      joinRoom,
      setParticipantWritePermission,
      setParticipantHighlightPermission,
      grantParticipantAccess,
      revokeAllParticipantWrite,
      deleteRoom,
      addDemoParticipant,
      removeRoomMember,
      admitMember,
      admitAllWaiting,
      evictLocalMember,
      endRoom,
      markRoomEnded,
      applyRoomPresence,
      applyPermissionEvent,
      applyViewerSnapshot,
      resetDemoWorkspace,
    ],
  )

  return <ClassroomContext.Provider value={value}>{children}</ClassroomContext.Provider>
}
