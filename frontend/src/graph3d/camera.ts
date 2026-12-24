/**
 * Camera state as pure mathematics — no Three.js, no DOM.
 *
 * The camera is a *view* of a scene, never part of it: it is not stored in the
 * scene spec, it is not synchronised unless the host pushes one, and two people
 * looking at the same surface from different angles are looking at the same
 * mathematics. Keeping the arithmetic here rather than in the renderer is what
 * makes orbit/pan/zoom testable without a GPU, and what makes the camera policy in
 * the M8.1 contract implementable at all.
 *
 * Convention: **z is up**, which is the mathematical convention a teacher expects
 * (`z = f(x, y)`), not the graphics convention where y is up. Every named view is
 * defined against it.
 */

import { GRAPH3D_LIMITS } from './limits.ts'
import { cameraFovValid, cameraGeometryIssue, cameraVector } from './cameraGeometry.ts'
import type { SceneCamera, SceneRange3 } from './spec.ts'
import type { Vec3 } from './evaluate.ts'

export type NamedView = 'top' | 'front' | 'side' | 'isometric'
export type Projection = 'perspective' | 'orthographic'

export const DEFAULT_CAMERA: SceneCamera = {
  position: [8, -8, 6],
  target: [0, 0, 0],
  up: [0, 0, 1],
  projection: 'perspective',
  fov: 45,
}

/** The three axes, in the order the scene range uses them. */
export const AXES = ['x', 'y', 'z'] as const

function subtract(a: readonly number[], b: readonly number[]): Vec3 {
  return { x: a[0] - b[0], y: a[1] - b[1], z: a[2] - b[2] }
}

function length(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z)
}

function normalise(v: Vec3): Vec3 {
  const magnitude = length(v)
  if (magnitude === 0 || !Number.isFinite(magnitude)) return { x: 0, y: 0, z: 1 }
  return { x: v.x / magnitude, y: v.y / magnitude, z: v.z / magnitude }
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

export function cameraDistance(camera: SceneCamera): number {
  return length(subtract(camera.position, camera.target))
}

/** Keep local and historical camera poses renderable without changing saved data. */
export function renderableCamera(candidate: SceneCamera, fallback = DEFAULT_CAMERA): SceneCamera {
  if (!cameraVector(candidate.position) || !cameraVector(candidate.target)) return fallback
  const up: SceneCamera['up'] = cameraVector(candidate.up) ? candidate.up : [0, 0, 0]
  const problem = cameraGeometryIssue(candidate.position, candidate.target, up)
  if (problem === 'distance') return fallback
  const [dx, dy, dz] = candidate.position.map((item, axis) => Math.abs(item - candidate.target[axis]))
  const repairedUp: SceneCamera['up'] = dx <= dy && dx <= dz ? [1, 0, 0] : dy <= dz ? [0, 1, 0] : [0, 0, 1]
  return {
    ...candidate,
    up: problem ? repairedUp : up,
    projection: candidate.projection === 'orthographic' ? 'orthographic' : 'perspective',
    fov: cameraFovValid(candidate.fov) ? candidate.fov : fallback.fov,
  }
}

/** Spherical coordinates of the camera around its target, with z as the pole. */
export function cameraSpherical(camera: SceneCamera): {
  radius: number
  azimuth: number
  polar: number
} {
  const offset = subtract(camera.position, camera.target)
  const radius = length(offset)
  if (radius === 0) return { radius: 0, azimuth: 0, polar: 0 }
  // `polar` is measured from +z, so 0 is straight above and pi/2 is the horizon.
  const polar = Math.acos(Math.max(-1, Math.min(1, offset.z / radius)))
  const azimuth = Math.atan2(offset.y, offset.x)
  return { radius, azimuth, polar }
}

export function cameraFromSpherical(
  target: readonly number[],
  radius: number,
  azimuth: number,
  polar: number,
  base: SceneCamera = DEFAULT_CAMERA,
): SceneCamera {
  // Clamped away from the poles so the up vector never becomes parallel to the
  // view direction, which is the one configuration that makes a camera matrix
  // singular and the view vanish.
  const epsilon = 1e-3
  const clamped = Math.max(epsilon, Math.min(Math.PI - epsilon, polar))
  const sinPolar = Math.sin(clamped)
  const vector=[sinPolar*Math.cos(azimuth),sinPolar*Math.sin(azimuth),Math.cos(clamped)]
  const cap=GRAPH3D_LIMITS.maxAbsCoordinate
  // Never send a pose the existing graph validator would reject. For the
  // extreme box-edge case, keep a small legal eye separation and target inset.
  const centre=target.map(v=>Math.max(-cap+.0001,Math.min(cap-.0001,v)))
  const legalRadius=Math.min(...vector.map((v,i)=>v>1e-12?(cap-centre[i])/v:v< -1e-12?(-cap-centre[i])/v:Infinity))
  const distance=Math.min(Math.max(.00001,radius),legalRadius)
  return {
    ...base,
    position: [
      centre[0]+distance*vector[0],
      centre[1]+distance*vector[1],
      centre[2]+distance*vector[2],
    ],
    target: [centre[0],centre[1],centre[2]],
  }
}

/**
 * Orbit by two angles, in radians.
 *
 * The distance and the target are preserved exactly: orbiting is a rotation, and a
 * camera that drifts while you rotate it is the most common way a 3D view feels
 * broken.
 */
export function orbit(camera: SceneCamera, deltaAzimuth: number, deltaPolar: number): SceneCamera {
  const { radius, azimuth, polar } = cameraSpherical(camera)
  return cameraFromSpherical(camera.target, radius, azimuth + deltaAzimuth, polar + deltaPolar, camera)
}

/**
 * Pan in the camera's own screen plane.
 *
 * `scale` converts pointer pixels to world units, which the caller derives from the
 * visible extent so a pan feels the same at every zoom level. Panning moves the
 * target and the position together, so the viewing direction is unchanged.
 */
export function pan(camera: SceneCamera, dx: number, dy: number, scale: number): SceneCamera {
  const forward = normalise(subtract(camera.target, camera.position))
  const up = normalise({ x: camera.up[0], y: camera.up[1], z: camera.up[2] })
  const right = normalise(cross(forward, up))
  // `right x forward` gives the screen-up direction, which keeps panning intuitive
  // regardless of how the camera is rolled.
  const screenUp = normalise(cross(right, forward))
  const offset = {
    x: -dx * scale * right.x - dy * scale * screenUp.x,
    y: -dx * scale * right.y - dy * scale * screenUp.y,
    z: -dx * scale * right.z - dy * scale * screenUp.z,
  }
  return {
    ...camera,
    position: [
      camera.position[0] + offset.x,
      camera.position[1] + offset.y,
      camera.position[2] + offset.z,
    ],
    target: [
      camera.target[0] + offset.x,
      camera.target[1] + offset.y,
      camera.target[2] + offset.z,
    ],
  }
}

/**
 * Zoom by a multiplicative factor, clamped to a safe range.
 *
 * Dolly rather than field-of-view change: moving the camera keeps the perspective
 * honest, whereas widening the fov distorts the surface and makes a sphere look
 * like a barrel.
 */
export function zoom(camera: SceneCamera, factor: number): SceneCamera {
  const { radius, azimuth, polar } = cameraSpherical(camera)
  const next = Math.max(0.00001, Math.min(Math.min(1_000_000,Math.max(10_000,radius)), radius * factor))
  return cameraFromSpherical(camera.target, next, azimuth, polar, camera)
}

/**
 * World units per screen pixel at the camera's current pose.
 *
 * The visible world height is the frustum's own height — `2 · d · tan(fov/2)`
 * for both projections, because the orthographic frustum is derived from the
 * same distance — so a pan moves the target by exactly what the pointer
 * travelled on screen, at every zoom level.
 */
export function worldPerPixel(camera: SceneCamera, viewportHeight: number): number {
  const distance = Math.max(0.00001, cameraDistance(camera))
  const visibleHeight = 2 * distance * Math.tan((camera.fov * Math.PI) / 360)
  return visibleHeight / Math.max(1, viewportHeight)
}

// The wheel conversion lives beside the 2D plot's so both graphs zoom alike;
// it is re-exported here because the camera module has always been its home.
export { WHEEL_NOTCH_PX, wheelZoomFactor } from '../graph/wheel.ts'

/**
 * The four presets, defined against z-up.
 *
 * `top` looks down -z at the xy plane, which is the 2D view a teacher already knows
 * — that is the whole point of having it.
 */
export function namedView(view: NamedView, camera: SceneCamera): SceneCamera {
  const { radius } = cameraSpherical(camera)
  const distance = radius > 0 ? radius : cameraDistance(DEFAULT_CAMERA)
  const target = camera.target

  switch (view) {
    case 'top':
      // Straight down -z. The polar clamp keeps this a hair off the pole so the up
      // vector stays well defined.
      return cameraFromSpherical(target, distance, -Math.PI / 2, 1e-3, camera)
    case 'front':
      // Looking along +y, so the xz plane faces the viewer.
      return cameraFromSpherical(target, distance, -Math.PI / 2, Math.PI / 2, camera)
    case 'side':
      // Looking from +x toward the target, so the yz plane faces the viewer.
      return cameraFromSpherical(target, distance, 0, Math.PI / 2, camera)
    case 'isometric':
      // Equal contribution from all three axes, the standard 35.264° elevation.
      return cameraFromSpherical(target, distance, -Math.PI / 4, Math.atan(Math.SQRT2), camera)
  }
}

/**
 * Fit the camera to a box, leaving a margin.
 *
 * A fixed camera cannot show a tall surface — the prototype clipped a paraboloid at
 * the top of the frame for exactly this reason. Fitting is therefore not a
 * convenience: it is what makes an arbitrary `z = f(x, y)` visible at all.
 */
export function fitToRange(
  range: { x: { min: number; max: number }; y: { min: number; max: number }; z: { min: number; max: number } },
  camera: SceneCamera,
  aspect = 1,
): SceneCamera {
  const centre: [number, number, number] = [
    (range.x.min + range.x.max) / 2,
    (range.y.min + range.y.max) / 2,
    (range.z.min + range.z.max) / 2,
  ]
  const extent = Math.max(
    range.x.max - range.x.min,
    range.y.max - range.y.min,
    range.z.max - range.z.min,
    1e-6,
  )
  const { azimuth, polar } = cameraSpherical(camera)
  const back=normalise(subtract(camera.position,camera.target))
  const right=normalise(cross({x:-back.x,y:-back.y,z:-back.z},{x:camera.up[0],y:camera.up[1],z:camera.up[2]}))
  const up=normalise(cross(back,right))
  const tangent=Math.tan(camera.fov*Math.PI/360)
  const width=Math.max(.05,aspect)*tangent
  const dot=(a:Vec3,b:Vec3)=>a.x*b.x+a.y*b.y+a.z*b.z
  let radius=Math.max(.00001,extent*.03)
  for(const x of [range.x.min,range.x.max])for(const y of [range.y.min,range.y.max])for(const z of [range.z.min,range.z.max]){
    const p={x:x-centre[0],y:y-centre[1],z:z-centre[2]}
    const depth=dot(p,back)
    const screen=Math.max(Math.abs(dot(p,right))/width,Math.abs(dot(p,up))/tangent)*1.24
    radius=Math.max(radius,camera.projection==='perspective'?depth+screen:Math.max(depth+extent*.03,screen))
  }
  return cameraFromSpherical(centre,radius,azimuth,polar,camera)
}

/** Where the camera is in relation to its target, for the "which view is this" UI. */
export function classifyView(camera: SceneCamera): NamedView | null {
  const { azimuth, polar } = cameraSpherical(camera)
  const close = (a: number, b: number, tolerance = 0.05) =>
    Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < tolerance

  if (polar < 0.05) return 'top'
  if (close(polar, Math.PI / 2)) {
    if (close(azimuth, -Math.PI / 2)) return 'front'
    if (close(azimuth, 0)) return 'side'
  }
  if (close(polar, Math.atan(Math.SQRT2)) && close(azimuth, -Math.PI / 4)) return 'isometric'
  return null
}

/**
 * Hold a camera's view inside the declared box (`fixed` range mode).
 *
 * "The camera never leaves the bounds" is about the *view*, not the eye: a camera
 * must sit outside the box to look into it. So the target is held inside the box and
 * the distance is capped at the point where the visible window would exceed the box
 * — zooming out stops at the box wall instead of drifting away from the scene.
 */
export function clampCameraToRange(camera: SceneCamera, range: SceneRange3, aspect = 1): SceneCamera {
  const inset = (interval: { min: number; max: number }) => {
    const pad = Math.max((interval.max - interval.min) * 0.01, 1e-6)
    return { min: interval.min + pad, max: interval.max - pad }
  }
  const x = inset(range.x)
  const y = inset(range.y)
  const z = inset(range.z)
  const clamp = (value: number, interval: { min: number; max: number }) =>
    interval.min > interval.max
      ? (interval.min + interval.max) / 2
      : Math.max(interval.min, Math.min(interval.max, value))
  const target: [number, number, number] = [
    clamp(camera.target[0], x),
    clamp(camera.target[1], y),
    clamp(camera.target[2], z),
  ]

  /**
   * The distance cap for holding the view inside a box.
   *
   * Mirrors `visibleWindow`: the orthographic frustum is `distance · tan(fov/2)` per
   * half-height, so the farthest useful distance is the box's smallest half-extent
   * over that. Going farther only shrinks the scene towards the middle of the box.
   */
  const maxDistance=cameraDistance(fitToRange(range,camera,aspect))
  const { radius, azimuth,polar } = cameraSpherical(camera)
  const distance = Math.max(.00001, Math.min(radius,maxDistance))
  return cameraFromSpherical(target, distance, azimuth, polar, camera)
}

/** A serialisable camera, so a pushed view survives a reconnect. */export function serialiseCamera(camera: SceneCamera): Record<string, unknown> {
  return {
    position: [...camera.position],
    target: [...camera.target],
    up: [...camera.up],
    projection: camera.projection,
    fov: camera.fov,
  }
}

/** The region of the sampling plane (z = anything) a camera can see, in world x/y. */
export interface ViewWindow {
  x: { min: number; max: number }
  y: { min: number; max: number }
}

/**
 * The axis-aligned window of the xy plane that a camera covers.
 *
 * Used by `explore` range mode: the scene is resampled over this window instead of
 * the declared range, so panning and zooming really explore the surface rather than
 * clipping it.
 *
 * The extent comes from the same formula the renderer uses for the orthographic
 * frustum — `distance · tan(fov/2)` — which makes perspective and orthographic agree
 * by construction. An oblique view sees a larger footprint on the plane than a view
 * straight down; the footprint grows as 1/sin(polar), clamped so a camera near the
 * horizon cannot ask for an unbounded resample. The result is clamped to the
 * coordinate budget the spec validator already enforces.
 */
export function visibleWindow(camera: SceneCamera, aspect: number): ViewWindow {
  const { radius, polar } = cameraSpherical(camera)
  const distance = Math.max(0.5, radius)
  const halfHeight = distance * Math.tan((camera.fov * Math.PI) / 360)
  const halfWidth = halfHeight * Math.max(1, aspect)
  // 3× covers a view down to ~19.5° above the plane; beyond that the footprint is
  // effectively "everything" and the clamp is what keeps the resample bounded.
  const oblique = 1 / Math.max(1 / 3, Math.sin(polar))
  const halfExtent = Math.min(Math.max(halfWidth, halfHeight) * oblique, 1_000_000)
  const clamp = (v: number) => Math.max(-1_000_000, Math.min(1_000_000, v))
  return {
    x: { min: clamp(camera.target[0] - halfExtent), max: clamp(camera.target[0] + halfExtent) },
    y: { min: clamp(camera.target[1] - halfExtent), max: clamp(camera.target[1] + halfExtent) },
  }
}

