/**
 * Candidate A — Three.js directly, used the way this project would use it.
 *
 * Contract: geometry in (`shared/geometry.ts`), pixels out. The renderer never
 * sees an expression, never samples anything, and never decides what a
 * discontinuity is.
 *
 * Coordinate convention: **z is up**, as in mathematics. three defaults to y-up, so
 * `camera.up` is `(0,0,1)` and no axis swizzling is done — which keeps a raycast
 * result directly usable as a mathematical coordinate.
 */

import * as THREE from 'three'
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

interface Tagged {
  objectId: string
  kind: 'surface' | 'curve' | 'point' | 'plane'
  height?: (x: number, y: number) => number
}

export class ThreeRenderer implements Renderer3D {
  readonly name = 'three'
  readonly notes: string[] = []
  readonly metrics: Record<string, number> = {}

  private renderer!: THREE.WebGLRenderer
  private scene!: THREE.Scene
  private camera!: THREE.PerspectiveCamera
  private ortho!: THREE.OrthographicCamera
  private raycaster = new THREE.Raycaster()
  private host!: HTMLElement
  private width = 480
  private height = 360
  private state: CameraState = {
    position: [12, -12, 9],
    target: [0, 0, 0],
    up: [0, 0, 1],
    projection: 'perspective',
    fov: 45,
  }
  private content = new THREE.Group()
  private furniture = new THREE.Group()

  mount(host: HTMLElement, width: number, height: number): void {
    this.host = host
    this.width = width
    this.height = height

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      // Required for `toDataURL` and for the PDF path: without it the compositor
      // clears the buffer and the export is a blank image.
      preserveDrawingBuffer: true,
    })
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(width, height, false)
    this.renderer.setClearColor(0xffffff, 1)
    // A restored context comes back with default renderer state, so the clear
    // colour has to be re-applied or the card turns black after a GPU reset.
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.renderer.setClearColor(0xffffff, 1)
    })
    host.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    this.scene.add(this.content, this.furniture)

    const aspect = width / height
    this.camera = new THREE.PerspectiveCamera(45, aspect, 0.05, 4000)
    this.ortho = new THREE.OrthographicCamera(-8 * aspect, 8 * aspect, 8, -8, 0.05, 4000)
    this.applyCamera()

    const ambient = new THREE.AmbientLight(0xffffff, 0.75)
    const key = new THREE.DirectionalLight(0xffffff, 0.8)
    key.position.set(6, -8, 12)
    const fill = new THREE.DirectionalLight(0xffffff, 0.32)
    fill.position.set(-8, 6, -4)
    this.scene.add(ambient, key, fill)
  }

  private activeCamera(): THREE.Camera {
    return this.state.projection === 'orthographic' ? this.ortho : this.camera
  }

  private applyCamera(): void {
    const { position, target, up, fov, projection } = this.state
    const camera = projection === 'orthographic' ? this.ortho : this.camera

    // A top view looks straight down -z while `up` is +z: parallel, and `lookAt`
    // degenerates. Swap to a y-up basis for that case only.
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
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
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
    this.setCamera(namedViewCamera(view, this.state, cameraDistance(this.state)))
  }

  setProjection(projection: Projection): void {
    this.setCamera({ ...this.state, projection })
  }

  setScene(scene: SceneSpec): number {
    const started = performance.now()
    this.clearGroup(this.content)
    this.clearGroup(this.furniture)

    for (const object of scene.objects) {
      if (object.kind === 'surface' || object.kind === 'plane') {
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.BufferAttribute(object.positions, 3))
        geometry.setIndex(new THREE.BufferAttribute(object.indices, 1))
        geometry.computeVertexNormals()
        const material =
          object.kind === 'plane'
            ? new THREE.MeshBasicMaterial({
                color: object.color,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: object.opacity,
                depthWrite: false,
              })
            : new THREE.MeshLambertMaterial({
                color: object.color,
                side: THREE.DoubleSide,
                transparent: object.opacity < 1,
                opacity: object.opacity,
              })
        const mesh = new THREE.Mesh(geometry, material)
        mesh.userData = {
          objectId: object.id,
          kind: object.kind,
          height: object.kind === 'surface' ? object.height : undefined,
        } satisfies Tagged
        this.content.add(mesh)
        continue
      }

      if (object.kind === 'curve') {
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.BufferAttribute(object.positions, 3))
        const line = new THREE.Line(
          geometry,
          new THREE.LineBasicMaterial({ color: object.color, linewidth: object.width }),
        )
        line.userData = { objectId: object.id, kind: 'curve' } satisfies Tagged
        this.content.add(line)
        continue
      }

      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 16, 12),
        new THREE.MeshBasicMaterial({ color: object.color }),
      )
      sphere.position.set(...object.position)
      sphere.userData = { objectId: object.id, kind: 'point' } satisfies Tagged
      this.content.add(sphere)
    }

    if (scene.showAxes) this.addAxes(scene)
    if (scene.showGrid) this.addGrid(scene)

    return performance.now() - started
  }

  private addAxes(scene: SceneSpec): void {
    const colors = [0xd23f3f, 0x2f8f4e, 0x2f6fd2]
    const spans: [number, number][] = [
      [scene.box.x.min, scene.box.x.max],
      [scene.box.y.min, scene.box.y.max],
      [scene.box.z.min, scene.box.z.max],
    ]
    spans.forEach(([min, max], axis) => {
      const from = [0, 0, 0]
      const to = [0, 0, 0]
      from[axis] = min * 1.15
      to[axis] = max * 1.15
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...(from as Vec3)),
        new THREE.Vector3(...(to as Vec3)),
      ])
      this.furniture.add(
        new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: colors[axis] })),
      )
    })
  }

  private addGrid(scene: SceneSpec): void {
    const step = Math.max(0.5, (scene.box.x.max - scene.box.x.min) / 12)
    const points: THREE.Vector3[] = []
    const x = scene.box.x
    const y = scene.box.y
    for (let value = Math.ceil(x.min / step) * step; value <= x.max; value += step) {
      points.push(new THREE.Vector3(value, y.min, 0), new THREE.Vector3(value, y.max, 0))
    }
    for (let value = Math.ceil(y.min / step) * step; value <= y.max; value += step) {
      points.push(new THREE.Vector3(x.min, value, 0), new THREE.Vector3(x.max, value, 0))
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(points)
    this.furniture.add(
      new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xd8dde5 })),
    )
  }

  render(): number {
    const started = performance.now()
    this.renderer.render(this.scene, this.activeCamera())
    return performance.now() - started
  }

  resize(width: number, height: number): number {
    const started = performance.now()
    this.width = width
    this.height = height
    this.renderer.setSize(width, height, false)
    const aspect = width / height
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
    const frustum = 8
    this.ortho.left = -frustum * aspect
    this.ortho.right = frustum * aspect
    this.ortho.top = frustum
    this.ortho.bottom = -frustum
    this.ortho.updateProjectionMatrix()
    this.render()
    return performance.now() - started
  }

  pick(clientX: number, clientY: number): Pick | null {
    const rect = this.renderer.domElement.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    )
    const camera = this.activeCamera()
    this.raycaster.setFromCamera(ndc, camera)
    // A line has no thickness; give it a world-space tolerance proportional to
    // the camera distance so it behaves like a fixed number of screen pixels.
    this.raycaster.params.Line = { threshold: cameraDistance(this.state) * 0.006 }
    this.raycaster.params.Points = { threshold: cameraDistance(this.state) * 0.01 }

    const hits = this.raycaster.intersectObjects(this.content.children, false)
    if (hits.length === 0) return null
    const hit = hits[0]
    const tag = hit.object.userData as Tagged
    const point: Vec3 = [hit.point.x, hit.point.y, hit.point.z]

    // The ray decides whether and where; `f` decides the height, so the reported
    // coordinate is mathematical rather than faceted.
    if (tag.kind === 'surface' && tag.height) {
      point[2] = tag.height(point[0], point[1])
    }

    return {
      objectId: tag.objectId,
      kind: tag.kind,
      point,
      distance: hit.distance,
    }
  }

  project(point: Vec3): { x: number; y: number; visible: boolean } {
    const vector = new THREE.Vector3(...point).project(this.activeCamera())
    return {
      x: ((vector.x + 1) / 2) * this.width,
      y: ((1 - vector.y) / 2) * this.height,
      visible: vector.z > -1 && vector.z < 1,
    }
  }

  capture(scale: number): CaptureResult {
    const width = Math.round(this.width * scale)
    const height = Math.round(this.height * scale)
    // A second renderer at export size: upscaling the on-screen frame would be
    // soft at print resolution, which is the M8.1 §9.5 finding.
    const offscreen = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
    })
    offscreen.setPixelRatio(1)
    offscreen.setSize(width, height, false)
    offscreen.setClearColor(0xffffff, 1)

    const camera = this.state.projection === 'orthographic' ? this.ortho : this.camera
    const savedAspect = camera instanceof THREE.PerspectiveCamera ? camera.aspect : 0
    const savedFrustum = [this.ortho.left, this.ortho.right, this.ortho.top, this.ortho.bottom]

    const aspect = width / height
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.aspect = aspect
    } else {
      const frustum = 8
      this.ortho.left = -frustum * aspect
      this.ortho.right = frustum * aspect
    }
    camera.updateProjectionMatrix()

    offscreen.render(this.scene, camera)
    const dataUrl = offscreen.domElement.toDataURL('image/png')

    if (camera instanceof THREE.PerspectiveCamera) {
      camera.aspect = savedAspect
    } else {
      ;[this.ortho.left, this.ortho.right, this.ortho.top, this.ortho.bottom] = savedFrustum
    }
    camera.updateProjectionMatrix()
    offscreen.dispose()

    return { bytes: dataUrl.length, width, height, dataUrl }
  }

  rawContext(): WebGLRenderingContext | null {
    return (this.renderer.getContext() as WebGLRenderingContext) ?? null
  }

  dispose(): void {
    this.clearGroup(this.content)
    this.clearGroup(this.furniture)
    this.renderer.dispose()
    if (this.renderer.domElement.parentElement === this.host) {
      this.host.removeChild(this.renderer.domElement)
    }
  }

  private clearGroup(group: THREE.Group): void {
    for (const child of [...group.children]) {
      group.remove(child)
      const mesh = child as THREE.Mesh
      mesh.geometry?.dispose()
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(material)) material.forEach((item) => item.dispose())
      else material?.dispose()
    }
  }
}
