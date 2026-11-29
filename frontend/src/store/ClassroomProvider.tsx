import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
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
} from './ClassroomContext.ts'
import {
  buildMember,
  createInitialStoreState,
  createUserId,
  generateRoomCode,
  loadStoreState,
  normalizeRoomCode,
  pickNextDemoStudentName,
  saveStoreState,
  type ClassroomStoreState,
} from './classroomStore.ts'

export function ClassroomProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ClassroomStoreState>(() => loadStoreState())

  useEffect(() => {
    saveStoreState(state)
  }, [state])

  const getRoomByCode = useCallback(
    (roomCode: string) => {
      const normalized = normalizeRoomCode(roomCode)
      return state.rooms.find((room) => room.roomCode.toUpperCase() === normalized)
    },
    [state.rooms],
  )

  const updateSession = useCallback(
    (session: { name: string; email?: string; role: UserRole }) => {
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
    [],
  )

  const switchRolePreview = useCallback((role: UserRole) => {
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
  }, [])

  const createRoom = useCallback(
    (input: CreateRoomInput): ClassroomRoom => {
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
        subject: input.subject.trim() || 'Mathematics',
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
    [state.currentUser],
  )

  const joinRoom = useCallback(
    (input: JoinRoomInput): { room: ClassroomRoom; createdStub: boolean } => {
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

      // Without a backend yet, allow joining an external room code as a local preview room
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
    [state.currentUser, state.rooms],
  )

  const setStudentWritePermission = useCallback(
    (roomCode: string, userId: string, canWrite: boolean) => {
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
    [],
  )

  const setStudentHighlightPermission = useCallback(
    (roomCode: string, userId: string, canHighlight: boolean) => {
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
    [],
  )

  const revokeAllStudentWrite = useCallback((roomCode: string) => {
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
  }, [])

  const addDemoStudent = useCallback((roomCode: string) => {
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
  }, [])

  const removeRoomMember = useCallback((roomCode: string, userId: string) => {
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

  const resetDemoWorkspace = useCallback(() => {
    const fresh = createInitialStoreState()
    setState(fresh)
  }, [])

  const value = useMemo<ClassroomContextValue>(
    () => ({
      currentUser: state.currentUser,
      rooms: state.rooms,
      getRoomByCode,
      updateSession,
      switchRolePreview,
      createRoom,
      joinRoom,
      setStudentWritePermission,
      setStudentHighlightPermission,
      revokeAllStudentWrite,
      addDemoStudent,
      removeRoomMember,
      resetDemoWorkspace,
    }),
    [
      state.currentUser,
      state.rooms,
      getRoomByCode,
      updateSession,
      switchRolePreview,
      createRoom,
      joinRoom,
      setStudentWritePermission,
      setStudentHighlightPermission,
      revokeAllStudentWrite,
      addDemoStudent,
      removeRoomMember,
      resetDemoWorkspace,
    ],
  )

  return <ClassroomContext.Provider value={value}>{children}</ClassroomContext.Provider>
}
