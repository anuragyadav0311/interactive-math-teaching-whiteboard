import { useContext } from 'react'
import { ClassroomContext, type ClassroomContextValue } from './ClassroomContext.ts'

export function useClassroom(): ClassroomContextValue {
  const ctx = useContext(ClassroomContext)
  if (!ctx) {
    throw new Error('useClassroom must be used inside a ClassroomProvider')
  }
  return ctx
}
