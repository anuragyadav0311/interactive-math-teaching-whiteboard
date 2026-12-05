/**
 * Candidate B — MathBox 2.3.2-rc1, built on Three.js.
 *
 * Pinned to `three@0.162` because that is the newest three MathBox's `threestrap`
 * can build against: r164 removed `WebGL1Renderer`, which `threestrap` imports.
 * Both candidates in this harness therefore run on **the same three version**, so
 * the comparison isolates the renderer rather than the three release.
 *
 * Three findings are baked into this adapter, each verified rather than assumed:
 *
 * 1. `camera` cannot be passed as an option: `threestrap` assigns option keys onto
 *    `PerspectiveCamera`, and three defines `position` as non-writable, so
 *    `camera: { position: [...] }` throws. The camera is mutated after mount.
 * 2. `context.render()` alone leaves a black frame; the visible frame needs the
 *    post pass (or MathBox's own loop). `render()` here drives both.
 * 3. MathBox meshes carry a `position4` attribute, not `position`, so three's
 *    `Mesh.raycast` finds nothing. Picking is reported as unsupported.
 */

import * as THREE from 'three'
import { mathBox } from 'mathbox'
import {
  cameraDistance,
  namedViewCamera,
  orbitCamera,
  panCamera,
  zoomCamera,
  type CameraState,
  type CaptureResult,
  type NamedView,
  type Pick,
  type Projection,
  type Renderer3D,
  type SceneSpec,
  type Vec3,
} from '../shared/types.ts'

export class MathBoxRenderer implements Renderer3D {
  readonly name = 'mathbox'
  readonly notes: string[] = []
  readonly metrics: Record<string, number> = {}

  private box: any
  private three: any
  private host!: HTMLElement
  private width = 480
  private height = 360
  private root: any = null
  private nodes: any[] = []
  /** Warm-up cost after a scene rebuild; reported by the suite. */
  warmupMs = 0
  private surfaces = new Map<string, { height: (x: number, y: number) => number }>()
  private state: CameraState = {
    position: [12, -12, 9],
    target: [0, 0, 0],
    up: [0, 0, 1],
    projection: 'perspective',
    fov: 45,
  }

  mount(host: HTMLElement, width: number, height: number): void {
    this.host = host
    this.width = width
    this.height = height

    this.box = mathBox({
      element: host,
      width,
      height,
      scale: 1,
      splash: false,
      inspect: false,
    })
    this.three = this.box.three
    this.three.renderer.setClearColor(0xffffff, 1)
    // MathBox's own frame loop would otherwise render between our measurements.
    try {
      this.three.loop?.stop?.()
    } catch {
      this.notes.push('could not stop MathBox frame loop; render timings include it')
    }
    this.applyCamera()
  }

  private applyCamera(): void {
    const camera: THREE.PerspectiveCamera | undefined = this.three?.camera
    if (!camera) {
      this.notes.push('MathBox exposes no three camera; camera control unavailable')
      return
    }
    const { position, target, up, fov } = this.state
    const forward = new THREE.Vector3(
      target[0] - position[0],
      target[1] - position[1],
      target[2] - position[2],
    ).normalize()
    const upVector = new THREE.Vector3(...up)
    const degenerate = Math.abs(forward.dot(upVector)) > 0.999
    camera.up.copy(degenerate ? new THREE.Vector3(0, 1, 0) : upVector)
    camera.position.set(...position)
    camera.lookAt(new THREE.Vector3(...target))
    if ('fov' in camera) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    // MathBox keeps its own projection node in step with the three camera; if it
    // drifts, the aspect is recomputed on the next resize.
  }

  setCamera(camera: CameraState): void {
    this.state = { ...camera }
    this.applyCamera()
  }

  getCamera(): CameraState {
    return { ...this.state }
  }

  orbit(deltaAzimuth: number, deltaPolar: number): void {
    this.setCamera(orbitCamera(this.state, deltaAzimuth, deltaPolar))
  }

  pan(dx: number, dy: number): void {
    this.setCamera(panCamera(this.state, dx, dy))
  }

  zoom(factor: number): void {
    this.setCamera(zoomCamera(this.state, factor))
  }

  reset(): void {
    this.setCamera({
      position: [12, -12, 9],
      target: [0, 0, 0],
      up: [0, 0, 1],
      projection: 'perspective',
      fov: 45,
    })
  }

  setNamedView(view: NamedView): void {
    const next = namedViewCamera(view, this.state, cameraDistance(this.state))
    // MathBox owns its camera node and offers no orthographic replacement, so the
    // state must not claim one: reporting `orthographic` while rendering in
    // perspective would overstate what the candidate does.
    this.setCamera({ ...next, projection: 'perspective' })
  }

  setProjection(projection: Projection): void {
    if (projection === 'orthographic') {
      this.metrics.orthographicUnsupported = 1
      if (!this.notes.some((note) => note.startsWith('orthographic'))) {
        this.notes.push(
          'orthographic projection unsupported: MathBox owns its camera node and has no public replacement; stays perspective',
        )
      }
    }
    this.state = { ...this.state, projection: 'perspective' }
    this.applyCamera()
  }

  setScene(scene: SceneSpec): number {
    const started = performance.now()
    this.clearNodes()
    this.surfaces.clear()

    const { box } = scene
    // 1:1 mapping from mathematical units to world units, so both candidates
    // frame identically for the same camera.
    this.root = this.box.cartesian({
      range: [
        [box.x.min, box.x.max],
        [box.y.min, box.y.max],
        [box.z.min, box.z.max],
      ],
      scale: [box.x.max - box.x.min, box.y.max - box.y.min, box.z.max - box.z.min],
    })
    this.nodes.push(this.root)

    if (scene.showAxes) {
      for (const axis of [1, 2, 3]) {
        this.nodes.push(this.root.axis({ axis, width: 2 }))
      }
    }
    if (scene.showGrid) {
      try {
        this.nodes.push(this.root.grid({ divideX: 12, divideY: 12 }))
      } catch (error) {
        this.notes.push(`grid unsupported: ${String(error).slice(0, 120)}`)
      }
    }

    for (const object of scene.objects) {
      if (object.kind === 'surface') {
        const count = Math.round(Math.sqrt(object.positions.length / 3))
        const data = Array.from(object.positions)
        const matrix = this.root.matrix({
          data,
          channels: 3,
          items: 3,
          width: count,
          height: count,
        })
        const surface = matrix.surface({
          color: object.color,
          opacity: object.opacity,
          shaded: true,
        })
        this.nodes.push(matrix, surface)
        this.surfaces.set(object.id, { height: object.height })
        continue
      }

      // Every MathBox drawable — `surface`, `line`, `point`, `face` — binds its
      // geometry from a **data source child**, not from a prop. Feeding an
      // `<array>` is therefore the only way to hand it geometry we generated.
      if (object.kind === 'plane' || object.kind === 'curve') {
        const count = Math.round(object.positions.length / 3)
        const array = this.root.array({
          data: Array.from(object.positions),
          channels: 3,
          items: 3,
          width: count,
        })
        const drawable =
          object.kind === 'plane'
            ? array.face({ color: object.color, opacity: object.opacity })
            : array.line({ color: object.color, width: 3 })
        this.nodes.push(array, drawable)
        continue
      }

      const pointArray = this.root.array({
        data: [...object.position],
        channels: 3,
        items: 3,
        width: 1,
      })
      const point = pointArray.point({ color: object.color, size: object.size })
      this.nodes.push(pointArray, point)
    }

    // MathBox converges its data attributes over successive frames: a single
    // update+render draws axes only (measured: 5 colours, no surface). Three
    // warm-up frames are enough for a 96 x 96 matrix.
    const warmupStarted = performance.now()
    for (let index = 0; index < 8; index += 1) this.frameOnce()
    this.warmupMs = performance.now() - warmupStarted
    this.metrics.warmupMs = Math.round(this.warmupMs * 10) / 10
    this.metrics.warmupFrames = 8

    // Reported separately from the upload: the warm-up frames are MathBox
    // converging its data attributes, not uploading geometry.
    return performance.now() - started - this.warmupMs
  }

  private frameOnce(): void {
    this.box._context.update()
    this.box._context.render()
    this.three.renderer.render(this.three.scene, this.three.camera)
    this.box._context.post()
  }

  render(): number {
    const started = performance.now()
    // MathBox's frame is four steps, and all four are required. Each was measured
    // in `src/smoke.ts`; the ink counts are in the M8.2 comparison document.
    //
    //   update()             recompute attributes (the surface data) and re-read
    //                        the camera. Skipping it draws axes only: ink 27 303
    //                        and 5 colours, versus 83 657 and 673 colours.
    //   context.render()     prepare offscreen materials
    //   renderer.render()    the actual visible draw
    //   context.post()       composite
    //
    // Calling `context.render()` alone leaves a black frame with zero ink.
    this.frameOnce()
    return performance.now() - started
  }

  resize(width: number, height: number): number {
    const started = performance.now()
    this.width = width
    this.height = height
    this.three.renderer.setSize(width, height, false)
    const camera = this.three.camera as THREE.PerspectiveCamera
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    this.render()
    return performance.now() - started
  }

  /**
   * Unsupported: MathBox's meshes carry `position4`, not `position`, so three's
   * `Mesh.raycast` finds zero intersections. A picker would have to read MathBox's
   * data buffers directly — that is code we would write, not a renderer feature,
   * and it would be identical for any candidate.
   */
  pick(_clientX: number, _clientY: number): Pick | null {
    return null
  }

  project(point: Vec3): { x: number; y: number; visible: boolean } {
    const camera = this.three?.camera as THREE.Camera | undefined
    if (!camera) return { x: 0, y: 0, visible: false }
    const vector = new THREE.Vector3(...point).project(camera)
    return {
      x: ((vector.x + 1) / 2) * this.width,
      y: ((1 - vector.y) / 2) * this.height,
      visible: vector.z > -1 && vector.z < 1,
    }
  }

  capture(scale: number): CaptureResult {
    const width = Math.round(this.width * scale)
    const height = Math.round(this.height * scale)
    const renderer = this.three.renderer
    const canvas = renderer.domElement as HTMLCanvasElement
    const saved = [canvas.width, canvas.height, this.width, this.height]
    const camera = this.three.camera as THREE.PerspectiveCamera

    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    this.width = width
    this.height = height
    this.render()

    const dataUrl = canvas.toDataURL('image/png')

    renderer.setSize(saved[2], saved[3], false)
    camera.aspect = saved[2] / saved[3]
    camera.updateProjectionMatrix()
    this.width = saved[2]
    this.height = saved[3]
    this.render()

    return { bytes: dataUrl.length, width, height, dataUrl }
  }

  rawContext(): WebGLRenderingContext | null {
    return (this.three?.renderer?.getContext?.() as WebGLRenderingContext) ?? null
  }

  dispose(): void {
    this.clearNodes()
    try {
      this.three?.destroy?.()
    } catch {
      this.notes.push('MathBox teardown threw; context may leak')
    }
    const canvas = this.three?.renderer?.domElement as HTMLCanvasElement | undefined
    if (canvas?.parentElement === this.host) this.host.removeChild(canvas)
  }

  private clearNodes(): void {
    for (const node of this.nodes.reverse()) {
      try {
        node?.remove?.()
      } catch {
        // A node already detached is not an error worth reporting.
      }
    }
    this.nodes = []
  }
}
