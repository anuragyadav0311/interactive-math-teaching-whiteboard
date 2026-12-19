import { GRAPH3D_LIMITS } from './limits.ts'

type Triple = [number, number, number]
const MIN_VIEW_DISTANCE = 1e-6
const MIN_UP_LENGTH = 1e-9
// Minimum sine between the forward and up vectors. Standard top-view has sine .001.
const MIN_BASIS_SINE = 1e-5

export function cameraVector(value: unknown): value is Triple {
  return Array.isArray(value) && value.length === 3 &&
    value.every(item => typeof item === 'number' && Number.isFinite(item))
}

export function cameraGeometryIssue(position: Triple, target: Triple, up: Triple): 'distance' | 'up' | null {
  const delta: Triple = [position[0] - target[0], position[1] - target[1], position[2] - target[2]]
  const distance = Math.hypot(...delta)
  const upLength = Math.hypot(...up)
  if (!Number.isFinite(distance) || distance < MIN_VIEW_DISTANCE) return 'distance'
  if (!Number.isFinite(upLength) || upLength < MIN_UP_LENGTH) return 'up'
  const [x, y, z] = delta.map(value => value / distance)
  const [u, v, w] = up.map(value => value / upLength)
  return Math.hypot(y*w - z*v, z*u - x*w, x*v - y*u) < MIN_BASIS_SINE ? 'up' : null
}

export function cameraCoordinateOutOfRange(vector: Triple): boolean {
  return vector.some(item => Math.abs(item) > GRAPH3D_LIMITS.maxAbsCoordinate)
}

export function cameraFovValid(fov: unknown): fov is number {
  return typeof fov === 'number' && fov >= 1 && fov <= 120
}
