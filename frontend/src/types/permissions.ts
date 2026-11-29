export type UserRole = 'EDUCATOR' | 'STUDENT'

export type AdmissionStatus = 'WAITING' | 'ADMITTED'

export interface MemberPermissions {
  canView: boolean
  canHighlight: boolean
  canWrite: boolean
}

export const DEFAULT_STUDENT_PERMISSIONS: MemberPermissions = {
  canView: true,
  canHighlight: true,
  canWrite: false,
}

export const EDUCATOR_PERMISSIONS: MemberPermissions = {
  canView: true,
  canHighlight: true,
  canWrite: true,
}
