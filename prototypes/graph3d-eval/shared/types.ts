/**
 * The contract both candidates implement.
 *
 * This interface is the whole point of the harness: the suite is written once
 * against `Renderer3D`, so neither candidate gets a bespoke test and neither can
 * quietly be measured on easier work.
 *
 * It is also the shape the production adapter would take — geometry in, pixels
 * out, camera as an explicit value rather than a library's internal state.
 */

export type Vec3 = [number, number, number]

export interface Interval {
  min: number
  max: number
}

export type Projection = 'perspective' | 'orthographic'

export type NamedView = 'top' | 'front' | 'side' | 'isometric'

export interface CameraState {
  position: Vec3
  target: Vec3
  up: Vec3
  projection: Projection
  fov: number
}

/** One drawable object, already reduced to geometry by our own code. */
export interface SurfaceObject {
  id: string
  kind: 'surface'
  positions: Float32Array
  indices: Uint32Array
  color: number
  opacity: number
  /** Used by the annotation layer and by picking refinement. */
  height: (x: number, y: number) => number
  domain: { x: Interval; y: Interval }
}

export interface CurveObject {
  id: string
  kind: 'curve'
  positions: Float32Array
  color: number
  width: number
}

export interface PointObject {
  id: string
  kind: 'point'
  position: Vec3
  color: number
  size: number
}

/** A quad, used for the plane-intersecting-surface scenario. */
export interface PlaneObject {
  id: string
  kind: 'plane'
  positions: Float32Array
  indices: Uint32Array
  color: number
  opacity: number
}

export type SceneObject = SurfaceObject | CurveObject | PointObject | PlaneObject

export interface SceneSpec {
  objects: SceneObject[]
  /** Visible box; the renderer draws axes and grid across it. */
  box: { x: Interval; y: Interval; z: Interval }
  showAxes: boolean
  showGrid: boolean
}

export interface Pick {
  objectId: string
  kind: 'surface' | 'curve' | 'point' | 'plane'
  point: Vec3
  distance: number
}

export interface CaptureResult {
  bytes: number
  width: number
  height: number
  dataUrl: string
}

export interface Renderer3D {
  readonly name: string
  readonly notes: string[]
  /** Candidate-specific numbers the suite should report verbatim. */
  readonly metrics: Record<string, number>

  mount(host: HTMLElement, width: number, height: number): void
  /** Upload geometry. Returns the time spent in this project's own code. */
  setScene(scene: SceneSpec): number
  setCamera(camera: CameraState): void
  getCamera(): CameraState
  orbit(deltaAzimuth: number, deltaPolar: number): void
  pan(dx: number, dy: number): void
  zoom(factor: number): void
  reset(): void
  setNamedView(view: NamedView): void
  setProjection(projection: Projection): void
  render(): number
  resize(width: number, height: number): number
  pick(clientX: number, clientY: number): Pick | null
  /** World point → CSS pixels, for the annotation layer. */
  project(point: Vec3): { x: number; y: number; visible: boolean }
  capture(scale: number): CaptureResult
  /** The WebGL context, for the context-loss and CSP probes. */
  rawContext(): WebGLRenderingContext | null
  dispose(): void
}

export const DEFAULT_CAMERA: CameraState = {
  position: [12, -12, 9],
  target: [0, 0, 0],
  up: [0, 0, 1],
  projection: 'perspective',
  fov: 45,
}

export function cameraDistance(camera: CameraState): number {
  const [px, py, pz] = camera.position
  const [tx, ty, tz] = camera.target
  return Math.hypot(px - tx, py - ty, pz - tz)
}

/**
 * Named views, as directions from the target. Orthographic is the default for
 * the three axis views because a "Top XY view" in perspective is not a top view.
 */
export function namedViewCamera(
  view: NamedView,
  current: CameraState,
  distance: number,
): CameraState {
  const directions: Record<NamedView, Vec3> = {
    top: [0, 0, 1],
    front: [0, -1, 0],
    side: [1, 0, 0],
    isometric: [1 / Math.sqrt(3), -1 / Math.sqrt(3), 1 / Math.sqrt(3)],
  }
  const [dx, dy, dz] = directions[view]
  const [tx, ty, tz] = current.target
  return {
    ...current,
    position: [tx + dx * distance, ty + dy * distance, tz + dz * distance],
    up: [0, 0, 1],
    projection: view === 'isometric' ? current.projection : 'orthographic',
  }
}

/** Spherical orbit around the target. Polar is clamped away from the poles. */
export function orbitCamera(
  camera: CameraState,
  deltaAzimuth: number,
  deltaPolar: number,
): CameraState {
  const distance = cameraDistance(camera)
  const [px, py, pz] = camera.position
  const [tx, ty, tz] = camera.target
  const offset = [px - tx, py - ty, pz - tz]
  const radius = Math.max(1e-6, Math.hypot(offset[0], offset[1], offset[2]))
  let azimuth = Math.atan2(offset[1], offset[0])
  let polar = Math.acos(Math.max(-1, Math.min(1, offset[2] / radius)))

  azimuth += deltaAzimuth
  polar = Math.max(1e-3, Math.min(Math.PI - 1e-3, polar + deltaPolar))

  const sinPolar = Math.sin(polar)
  return {
    ...camera,
    position: [
      tx + radius * sinPolar * Math.cos(azimuth),
      ty + radius * sinPolar * Math.sin(azimuth),
      tz + radius * Math.cos(polar),
    ],
  }
}

/** Pan in the camera plane, scaled by distance so the drag tracks the cursor. */
export function panCamera(camera: CameraState, dx: number, dy: number): CameraState {
  const distance = cameraDistance(camera)
  const scale = distance * 0.0015
  const [px, py, pz] = camera.position
  const [tx, ty, tz] = camera.target
  const forward: Vec3 = [tx - px, ty - py, tz - pz]
  const forwardLength = Math.hypot(...forward) || 1
  const f: Vec3 = [forward[0] / forwardLength, forward[1] / forwardLength, forward[2] / forwardLength]
  const up = camera.up
  // right = forward × up
  const right: Vec3 = [
    f[1] * up[2] - f[2] * up[1],
    f[2] * up[0] - f[0] * up[2],
    f[0] * up[1] - f[1] * up[0],
  ]
  const rightLength = Math.hypot(...right) || 1
  const r: Vec3 = [right[0] / rightLength, right[1] / rightLength, right[2] / rightLength]
  const u: Vec3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ]

  const move: Vec3 = [
    -r[0] * dx * scale - u[0] * dy * scale,
    -r[1] * dx * scale - u[1] * dy * scale,
    -r[2] * dx * scale - u[2] * dy * scale,
  ]

  return {
    ...camera,
    position: [px + move[0], py + move[1], pz + move[2]],
    target: [tx + move[0], ty + move[1], tz + move[2]],
  }
}

/** Dolly: exponential in the wheel delta, clamped to a usable range. */
export function zoomCamera(camera: CameraState, factor: number): CameraState {
  const distance = cameraDistance(camera)
  const next = Math.max(0.5, Math.min(400, distance * factor))
  const ratio = next / (distance || 1)
  const [px, py, pz] = camera.position
  const [tx, ty, tz] = camera.target
  return {
    ...camera,
    position: [tx + (px - tx) * ratio, ty + (py - ty) * ratio, tz + (pz - tz) * ratio],
  }
}
