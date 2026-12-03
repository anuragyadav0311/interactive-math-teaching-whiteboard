import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { clearStoredAuthToken, getStoredAuthToken } from '../services/api.ts'
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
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
  revokeAllBackendStudentWrite,
  updateBackendMemberPermissions,
} from '../services/rooms.ts'
import type { ClassroomRoom, UserSession } from '../types/classroom.ts'
import {
  DEFAULT_STUDENT_PERMISSIONS,
  EDUCATOR_PERMISSIONS,
  type UserRole,
} from '../types/permissions.ts'
import {
  ClassroomContext,
  type ClassroomContextValue,
  type CreateRoomInput,
  type JoinRoomInput,
  type LoginAccountInput,
  type RegisterAccountInput,
} from './ClassroomContext.ts'
import {
  buildMember,
  createInitialStoreState,
  createUserId,
  extractInviteToken,
  generateRoomCode,
  loadStoreState,
  normalizeRoomCode,
  pickNextDemoStudentName,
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

export function ClassroomProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ClassroomStoreState>(() => loadStoreState())
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [authReady, setAuthReady] = useState(() => !getStoredAuthToken())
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

  useEffect(() => {
    const token = getStoredAuthToken()
    if (!token) return

    let active = true
    Promise.all([fetchCurrentUser(), fetchMyRooms()])
      .then(([user, backendRooms]) => {
        if (!active) return
        setState({ currentUser: user, rooms: backendRooms })
        setIsAuthenticated(true)
      })
      .catch(() => {
        if (!active) return
        clearStoredAuthToken()
        setIsAuthenticated(false)
      })
      .finally(() => {
        if (active) setAuthReady(true)
      })

    return () => {
      active = false
    }
  }, [])

  // Single choke point for "roster data just entered state". Anything built from
  // an HTTP payload passes through here, so the API's `status: 'away'` can never
  // overwrite a fresher presence frame.
  const reconcileRoom = useCallback(
    (room: ClassroomRoom): ClassroomRoom =>
      reconcileRoomPresence(room, presenceRef.current),
    [],
  )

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
      const normalized = normalizeRoomCode(roomCode)
      return state.rooms.find((room) => room.roomCode.toUpperCase() === normalized)
    },
    [state.rooms],
  )

  const refreshRooms = useCallback(async () => {
    if (!isAuthenticated) return
    const backendRooms = await fetchMyRooms()
    setState((prev) => ({
      ...prev,
      rooms: backendRooms.map(reconcileRoom),
    }))
  }, [isAuthenticated, reconcileRoom])

  const refreshRoom = useCallback(
    async (roomCode: string): Promise<ClassroomRoom | null> => {
      const normalized = normalizeRoomCode(roomCode)
      if (!isAuthenticated) {
        return (
          roomsRef.current.find((r) => r.roomCode.toUpperCase() === normalized) ?? null
        )
      }
      const room = await fetchBackendRoom(normalized)
      upsertRoom(room)
      // Return the reconciled room, not the raw payload, so callers never read
      // the API's stale "away" statuses.
      return reconcileRoom(room)
    },
    [isAuthenticated, reconcileRoom, upsertRoom],
  )

  const registerAccount = useCallback(async (input: RegisterAccountInput) => {
    const user = await registerUser(input)
    const backendRooms = await fetchMyRooms()
    setState({ currentUser: user, rooms: backendRooms })
    setIsAuthenticated(true)
    setAuthReady(true)
  }, [])

  const loginAccount = useCallback(async (input: LoginAccountInput) => {
    const user = await loginUser(input)
    const backendRooms = await fetchMyRooms()
    setState({ currentUser: user, rooms: backendRooms })
    setIsAuthenticated(true)
    setAuthReady(true)
  }, [])

  const logoutAccount = useCallback(async () => {
    await logoutUser()
    setIsAuthenticated(false)
    // Presence belongs to the socket session that just ended.
    presenceRef.current = {}
    setState(loadStoreState())
  }, [])

  const updateSession = useCallback(
    (session: { name: string; email?: string; role: UserRole }) => {
      if (isAuthenticated) return
      const cleanName = session.name.trim() || 'Guest User'
      const cleanEmail = session.email?.trim() ?? ''
      setState((prev) => {
        const nextUser: UserSession = {
          id: prev.currentUser.id,
          name: cleanName,
          email: cleanEmail,
          role: session.role,
        }
        const nextRooms = prev.rooms.map((room) => ({
          ...room,
          members: room.members.map((member) =>
            member.userId === nextUser.id
              ? {
                  ...member,
                  name: cleanName,
                  role: session.role,
                  permissions:
                    session.role === 'EDUCATOR'
                      ? { ...EDUCATOR_PERMISSIONS }
                      : member.role === 'STUDENT'
                        ? member.permissions
                        : { ...DEFAULT_STUDENT_PERMISSIONS },
                }
              : member,
          ),
        }))
        return { currentUser: nextUser, rooms: nextRooms }
      })
    },
    [isAuthenticated],
  )

  const switchRolePreview = useCallback(
    (role: UserRole) => {
      if (isAuthenticated) return
      setState((prev) => {
        const nextUser: UserSession = {
          ...prev.currentUser,
          role,
        }
        const nextRooms = prev.rooms.map((room) => ({
          ...room,
          members: room.members.map((member) => {
            if (member.userId !== prev.currentUser.id) return member
            return {
              ...member,
              role,
              permissions:
                role === 'EDUCATOR'
                  ? { ...EDUCATOR_PERMISSIONS }
                  : { ...DEFAULT_STUDENT_PERMISSIONS },
            }
          }),
        }))
        return { currentUser: nextUser, rooms: nextRooms }
      })
    },
    [isAuthenticated],
  )

  const createRoom = useCallback(
    async (input: CreateRoomInput): Promise<ClassroomRoom> => {
      if (isAuthenticated) {
        const created = await createBackendRoom(input)
        upsertRoom(created)
        return created
      }

      const roomCode = generateRoomCode()
      const now = new Date().toISOString()
      const educatorUser: UserSession = {
        ...state.currentUser,
        role: 'EDUCATOR',
      }
      const newRoom: ClassroomRoom = {
        id: roomCode,
        roomCode,
        name: input.name.trim(),
        subject: input.subject?.trim() ?? '',
        ownerId: educatorUser.id,
        ownerName: educatorUser.name,
        active: true,
        createdAt: now,
        members: [buildMember(roomCode, educatorUser)],
      }

      setState((prev) => ({
        currentUser: { ...prev.currentUser, role: 'EDUCATOR' },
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
        const joined = await joinBackendRoom(extractInviteToken(input.roomCodeOrLink))
        upsertRoom(joined)
        return { room: joined, createdStub: false }
      }

      const normalizedCode = normalizeRoomCode(input.roomCodeOrLink)

      const existing = state.rooms.find(
        (room) => room.roomCode.toUpperCase() === normalizedCode,
      )
      const nextRole = input.role ?? state.currentUser.role
      const nextName = input.displayName?.trim() || state.currentUser.name
      const nextUser: UserSession = {
        ...state.currentUser,
        name: nextName,
        role: nextRole,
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
                      role: nextRole,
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
        name: `Classroom ${normalizedCode}`,
        subject: 'Live Mathematics Session',
        ownerId: 'usr_host_remote',
        ownerName: 'Room Host',
        active: true,
        createdAt: now,
        members: [
          buildMember(normalizedCode, {
            id: 'usr_host_remote',
            name: 'Room Host',
            role: 'EDUCATOR',
          }),
          buildMember(normalizedCode, nextUser),
        ],
      }

      setState((prev) => ({
        currentUser: nextUser,
        rooms: [stubRoom, ...prev.rooms],
      }))
      return { room: stubRoom, createdStub: true }
    },
    [isAuthenticated, state.currentUser, state.rooms, upsertRoom],
  )

  const setStudentWritePermission = useCallback(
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

  const setStudentHighlightPermission = useCallback(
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

  const grantStudentAccess = useCallback(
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

  const revokeAllStudentWrite = useCallback(
    async (roomCode: string) => {
      if (isAuthenticated) {
        const updated = await revokeAllBackendStudentWrite(roomCode)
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
              member.role === 'STUDENT'
                ? {
                    ...member,
                    permissions: { ...member.permissions, canWrite: false },
                  }
                : member,
            ),
          }
        }),
      }))
    },
    [isAuthenticated, upsertRoom],
  )

  const addDemoStudent = useCallback(
    (roomCode: string) => {
      if (isAuthenticated) return
      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((room) => {
          if (room.roomCode !== roomCode) return room
          const name = pickNextDemoStudentName(room.members)
          const demoMember = buildMember(room.roomCode, {
            id: createUserId(),
            name,
            role: 'STUDENT',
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
              if (payload.revokeAll && member.role === 'STUDENT') {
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
      getRoomByCode,
      registerAccount,
      loginAccount,
      logoutAccount,
      refreshRooms,
      refreshRoom,
      updateSession,
      switchRolePreview,
      createRoom,
      joinRoom,
      setStudentWritePermission,
      setStudentHighlightPermission,
      grantStudentAccess,
      revokeAllStudentWrite,
      deleteRoom,
      addDemoStudent,
      removeRoomMember,
      admitMember,
      admitAllWaiting,
      evictLocalMember,
      endRoom,
      markRoomEnded,
      applyRoomPresence,
      applyPermissionEvent,
      resetDemoWorkspace,
    }),
    [
      state.currentUser,
      state.rooms,
      isAuthenticated,
      authReady,
      getRoomByCode,
      registerAccount,
      loginAccount,
      logoutAccount,
      refreshRooms,
      refreshRoom,
      updateSession,
      switchRolePreview,
      createRoom,
      joinRoom,
      setStudentWritePermission,
      setStudentHighlightPermission,
      grantStudentAccess,
      revokeAllStudentWrite,
      deleteRoom,
      addDemoStudent,
      removeRoomMember,
      admitMember,
      admitAllWaiting,
      evictLocalMember,
      endRoom,
      markRoomEnded,
      applyRoomPresence,
      applyPermissionEvent,
      resetDemoWorkspace,
    ],
  )

  return <ClassroomContext.Provider value={value}>{children}</ClassroomContext.Provider>
}
