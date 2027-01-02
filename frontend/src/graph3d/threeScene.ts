/**
 * The Three.js adapter — `RenderScene` in, pixels out. Nothing else.
 *
 * This is the file ADR-008 chose: it receives positions and indices and knows
 * nothing about expressions, parameters or the grammar. Everything mathematical
 * happened in `buildScene.ts`. Replacing it with another renderer is therefore a
 * file replacement, which is the property the whole 3D design was arranged around.
 *
 * Two decisions worth stating, because both are about not being a nuisance:
 *
 * 1. **It renders on demand.** There is no permanent `requestAnimationFrame` loop.
 *    `requestRender()` marks the scene dirty and schedules exactly one frame. An
 *    idle 3D card costs zero CPU, which is what "does not block the main
 *    whiteboard" has to mean in practice — a second `rAF` loop competing with
 *    Excalidraw's would degrade the board for everyone in the room.
 * 2. **It owns its canvas and its context, and gives both back.** `dispose()` stops
 *    the frame, releases geometries, materials, textures and the GL context. A
 *    leaked context is capped at ~16 per page, so a card that is deleted and
 *    re-created a few times would otherwise take the whole board down.
 *
 * Axes span the **visible range**, not any object's domain: a teacher who pans past
 * a surface's edge must still see where the origin is.
 */

import * as THREE from 'three'
import { formatTick, niceStep } from '../graph/scene.ts'
import { DEFAULT_CAMERA, cameraDistance, fitToRange, namedView, orbit, pan, renderableCamera, worldPerPixel, zoom } from './camera.ts'
import type { NamedView, Projection } from './camera.ts'
import type { PickHit, RenderObject, RenderScene } from './renderTypes.ts'
import type { SceneAxes, SceneCamera, SceneRange3 } from './spec.ts'
import { SCENE3D_LIGHT_PALETTE, type Scene3DPalette } from './plotPalette.ts'


export const SCENE_LABEL_CACHE_CAP = 64
const TICKS_PER_AXIS = 6

export class ThreeSceneRenderer {
  private readonly canvas: HTMLCanvasElement
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera
  private cameraState: SceneCamera = { ...DEFAULT_CAMERA }
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointer = new THREE.Vector2()

  /** Everything built from the last `setScene`, so it can all be released. */
  private content = new THREE.Group()
  private furniture = new THREE.Group()
  private labelCache = new Map<string, THREE.Texture>()
  private usedLabels = new Set<string>()
  private pickables: THREE.Object3D[] = []
  private objectIdOf = new WeakMap<THREE.Object3D, { id: string; kind: RenderObject['kind'] }>()

  private width = 1
  private height = 1
  private dirty = false
  private frame: number | null = null
  private disposed = false
  private marker: THREE.Mesh
  private lastRange: SceneRange3 | null = null
  private geometryRange:SceneRange3|null=null
  private palette: Scene3DPalette = { ...SCENE3D_LIGHT_PALETTE }
  private lastFurniture: { axes: SceneAxes; range: SceneRange3 } | null = null
  /** Frames actually drawn. Exposed on the canvas so a test can prove idleness. */
  private contextLost = false
  onContextState?: (state: 'lost' | 'restored') => void
  private frameCount = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      // Needed for `capture()`: without it the drawing buffer is cleared after
      // compositing and `toDataURL` returns a blank image.
      preserveDrawingBuffer: true,
      alpha: false,
    })
    this.renderer.setClearColor(this.palette.background, 1)
    // Clipping is how a surface is cut to the visible box instead of being drawn
    // out to values nobody asked to see.
    this.renderer.localClippingEnabled = true

    this.camera = this.makeCamera(this.cameraState)
    this.scene.add(this.content)
    this.scene.add(this.furniture)

    this.scene.add(new THREE.AmbientLight(0xffffff, 1.45))
    const key = new THREE.DirectionalLight(0xffffff, 1.6)
    key.position.set(6, -8, 12)
    this.scene.add(key)
    const fill = new THREE.DirectionalLight(0xffffff, 0.55)
    fill.position.set(-8, 6, -4)
    this.scene.add(fill)

    this.marker = this.makeMarker()
    this.scene.add(this.marker)

    canvas.addEventListener('webglcontextlost', this.onContextLost)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored)
  }

  // --- camera ------------------------------------------------------------

  /**
   * The orthographic frustum, derived from the camera state.
   *
   * This is the only place the four bounds are computed. They used to be set in
   * `makeCamera` and again in `resize`, and nowhere else — so a zoom, which
   * dollies the camera, moved an orthographic camera closer without changing
   * the frustum, and the picture did not change at all until a resize happened
   * to recompute it. Measured before the fix: five wheel zoom-ins moved
   * 31 078 painted pixels to 31 081, which is antialiasing noise.
   */
  private applyOrthoFrustum(camera: THREE.OrthographicCamera, state: SceneCamera): void {
    const distance = Math.max(.00001, cameraDistance(state))
    const halfHeight = distance * Math.tan((state.fov * Math.PI) / 360)
    const aspect = this.width / Math.max(1, this.height)
    camera.left = -halfHeight * aspect
    camera.right = halfHeight * aspect
    camera.top = halfHeight
    camera.bottom = -halfHeight
    camera.near = Math.max(.000001,distance*.001)
    camera.far = this.farPlane(distance)
    camera.updateProjectionMatrix()
  }

  private farPlane(distance:number):number {
    const r=this.lastRange
    const extent=r?Math.hypot(r.x.max-r.x.min,r.y.max-r.y.min,r.z.max-r.z.min):0
    return Math.max(distance*100+1000,distance+extent*2)
  }
  private makeCamera(state: SceneCamera): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    const distance = Math.max(.00001, cameraDistance(state))
    if (state.projection === 'orthographic') {
      const halfHeight = distance * Math.tan((state.fov * Math.PI) / 360)
      const aspect = this.width / Math.max(1, this.height)
      const camera = new THREE.OrthographicCamera(
        -halfHeight * aspect,
        halfHeight * aspect,
        halfHeight,
        -halfHeight,
        0.01,
        this.farPlane(distance),
      )
      this.applyPose(camera, state)
      this.applyOrthoFrustum(camera, state)
      return camera
    }
    const camera = new THREE.PerspectiveCamera(state.fov, this.width / Math.max(1, this.height), Math.max(.000001,distance*.001), this.farPlane(distance))
    this.applyPose(camera, state)
    return camera
  }

  private applyPose(camera: THREE.Camera, state: SceneCamera): void {
    camera.position.set(...state.position)
    camera.up.set(...state.up)
    camera.lookAt(new THREE.Vector3(...state.target))
    camera.updateMatrixWorld()
  }

  setCamera(candidate: SceneCamera): void {
    const state = renderableCamera(candidate, this.cameraState)
    const projectionChanged = state.projection !== this.cameraState.projection
    const fovChanged = state.fov !== this.cameraState.fov
    this.cameraState = { ...state }
    if (projectionChanged) {
      this.camera = this.makeCamera(state)
    } else {
      this.applyPose(this.camera, state)
      // An orthographic camera's apparent scale lives entirely in its frustum,
      // so a pose change that also changes the distance is a zoom that must be
      // applied to the projection as well. Perspective needs nothing here: its
      // fov and aspect are unchanged and distance alone does the work.
      if (this.camera instanceof THREE.OrthographicCamera) {
        this.applyOrthoFrustum(this.camera, state)
      } else {
        const distance=Math.max(.00001,cameraDistance(state))
        if(fovChanged)this.camera.fov=state.fov
        this.camera.near=Math.max(.000001,distance*.001)
        this.camera.far=this.farPlane(distance)
        this.camera.updateProjectionMatrix()
      }
    }
    this.requestRender()
  }

  getCamera(): SceneCamera {
    return { ...this.cameraState }
  }

  orbit(deltaAzimuth: number, deltaPolar: number): void {
    this.setCamera(orbit(this.cameraState, deltaAzimuth, deltaPolar))
  }

  pan(dx: number, dy: number): void {
    // Scale by the frustum actually on screen, not by the declared range: a pan
    // that used the range moved the target by the range's span per viewport,
    // which overshoots by the zoom factor once the camera has zoomed in.
    const scale = worldPerPixel(this.cameraState, this.height)
    this.setCamera(pan(this.cameraState, dx, dy, scale))
  }

  zoom(factor: number): void {
    this.setCamera(zoom(this.cameraState, factor))
  }

  /**
   * Frame the scene's own range.
   *
   * A fixed camera cannot show a tall surface, which is why fitting exists at
   * all. This is the button version of that, and it uses the range the scene was
   * built with rather than a guess.
   */
  fitToScene(): void {
    if (!this.lastRange) {
      this.resetCamera()
      return
    }
    this.setCamera(fitToRange(this.geometryRange??this.lastRange,this.cameraState,this.width/Math.max(1,this.height)))
  }

  setNamedView(view: NamedView): void {
    this.setCamera(namedView(view, this.cameraState))
  }

  setProjection(projection: Projection): void {
    this.setCamera({ ...this.cameraState, projection })
  }

  resetCamera(state: SceneCamera = DEFAULT_CAMERA): void {
    this.setCamera({ ...state })
  }

  private visibleExtent(): number {
    const range = this.lastRange
    if (!range) return 10
    return Math.max(
      range.x.max - range.x.min,
      range.y.max - range.y.min,
      range.z.max - range.z.min,
      1,
    )
  }

  // --- scene -------------------------------------------------------------

  setScene(scene: RenderScene): void {
    this.lastRange = scene.range
    // Bound actual rendered geometry, not the much larger declared sampling box.
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity]
    const {x:rx,y:ry,z:rz}=scene.range
    const include=(x:number,y:number,z:number)=>{
      if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))return
      x=Math.max(rx.min,Math.min(rx.max,x));y=Math.max(ry.min,Math.min(ry.max,y));z=Math.max(rz.min,Math.min(rz.max,z))
      min[0]=Math.min(min[0],x);max[0]=Math.max(max[0],x)
      min[1]=Math.min(min[1],y);max[1]=Math.max(max[1],y)
      min[2]=Math.min(min[2],z);max[2]=Math.max(max[2],z)
    }
    const triple=(p:Float32Array,i:number)=>include(p[i],p[i+1],p[i+2])
    for(const object of scene.objects){
      if(object.kind==='point')include(object.position.x,object.position.y,object.position.z)
      else if(object.kind==='curve')for(const run of object.runs)for(let i=0;i<run.length;i+=3)triple(run,i)
      else{
        const seen=new Uint8Array(object.positions.length/3)
        for(const index of object.indices)if(!seen[index]){seen[index]=1;triple(object.positions,index*3)}
      }
    }
    this.geometryRange=min.every(Number.isFinite)?{
      x:{min:min[0],max:max[0]},y:{min:min[1],max:max[1]},z:{min:min[2],max:max[2]}
    }:null
    this.lastFurniture = { axes: scene.axes, range: scene.range }
    this.clearContent()
    for (const object of scene.objects) this.addObject(object, scene.range)
    this.buildFurniture(scene.axes, scene.range)
    this.requestRender()
  }

  /**
   * Apply the app theme's plot palette. WebGL cannot read CSS variables (B-16),
   * so the canvas pushes the resolved theme in; stored curve and surface colours
   * are preserved untouched.
   */
  setPalette(palette: Scene3DPalette): void {
    const same =
      this.palette.background === palette.background &&
      this.palette.axis === palette.axis &&
      this.palette.grid === palette.grid &&
      this.palette.label === palette.label &&
      this.palette.origin === palette.origin
    if (same) return
    this.palette = { ...palette }
    this.renderer.setClearColor(this.palette.background, 1)
    if (this.lastFurniture) {
      this.buildFurniture(this.lastFurniture.axes, this.lastFurniture.range)
    }
    this.requestRender()
  }

  private addObject(object: RenderObject, range: SceneRange3): void {
    if (object.kind === 'surface' || object.kind === 'implicit-surface') {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(object.positions, 3))
      geometry.setIndex(new THREE.BufferAttribute(object.indices, 1))
      // Normals are computed from the mesh, not from the expression: the mesh is
      // what is drawn, and lighting that disagrees with the drawn shape is worse
      // than no lighting.
      geometry.computeVertexNormals()
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(object.style.color),
        opacity: object.style.opacity,
        transparent: object.style.opacity < 1,
        roughness: 0.55,
        metalness: 0.02,
        side: THREE.DoubleSide,
        wireframe: object.style.wireframe,
        flatShading: false,
        clippingPlanes: this.clipPlanes(range),
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.name = object.id
      this.pickables.push(mesh)
      this.objectIdOf.set(mesh, { id: object.id, kind: object.kind })
      this.content.add(mesh)
      return
    }

    if (object.kind === 'plane') {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(object.positions, 3))
      geometry.setIndex(new THREE.BufferAttribute(object.indices, 1))
      geometry.computeVertexNormals()
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(object.style.color),
        opacity: Math.min(1, object.style.opacity * 0.85),
        transparent: true,
        roughness: 0.8,
        metalness: 0,
        side: THREE.DoubleSide,
        clippingPlanes: this.clipPlanes(range),
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.name = object.id
      this.pickables.push(mesh)
      this.objectIdOf.set(mesh, { id: object.id, kind: 'plane' })
      this.content.add(mesh)
      return
    }

    if (object.kind === 'curve') {
      // One `Line` per run, so a discontinuity is a gap rather than a jump.
      for (const run of object.runs) {
        if (run.length < 6) continue
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.BufferAttribute(run, 3))
        const material = new THREE.LineBasicMaterial({
          color: new THREE.Color(object.style.color),
          linewidth: 2,
          clippingPlanes: this.clipPlanes(range),
        })
        const line = new THREE.Line(geometry, material)
        line.name = object.id
        this.pickables.push(line)
        this.objectIdOf.set(line, { id: object.id, kind: 'curve' })
        this.content.add(line)
      }
      return
    }

    // point
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([object.position.x, object.position.y, object.position.z], 3),
    )
    const material = new THREE.PointsMaterial({
      color: new THREE.Color(object.style.color),
      size: 0.09 * this.visibleExtent() * 0.1 + 0.06,
      sizeAttenuation: true,
      clippingPlanes: this.clipPlanes(range),
    })
    const points = new THREE.Points(geometry, material)
    points.name = object.id
    this.pickables.push(points)
    this.objectIdOf.set(points, { id: object.id, kind: 'point' })
    this.content.add(points)
  }

  /**
   * Six planes bounding the visible box.
   *
   * Only z is clipped in practice — the surface's own domain already bounds x and y
   * — but all six are supplied so a future parametric surface cannot escape the
   * frame either.
   */
  private clipPlanes(range: SceneRange3): THREE.Plane[] {
    return [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), -range.x.min),
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), range.x.max),
      new THREE.Plane(new THREE.Vector3(0, 1, 0), -range.y.min),
      new THREE.Plane(new THREE.Vector3(0, -1, 0), range.y.max),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), -range.z.min),
      new THREE.Plane(new THREE.Vector3(0, 0, -1), range.z.max),
    ]
  }

  // --- furniture: axes, grid, ticks, labels, origin ----------------------

  private buildFurniture(axes: SceneAxes, range: SceneRange3): void {
    this.disposeGroup(this.furniture)
    this.usedLabels.clear()
    if (!axes.show) { this.trimLabelCache(); return }

    const span = (interval: { min: number; max: number }) => interval.max - interval.min
    const extent = Math.max(span(range.x), span(range.y), span(range.z), 1)

    // The three axes, drawn through the origin and spanning the visible range. They
    // deliberately do not stop at any surface's domain.
    const axisGeometry = new THREE.BufferGeometry()
    const axisPositions: number[] = [
      range.x.min, 0, 0, range.x.max, 0, 0,
      0, range.y.min, 0, 0, range.y.max, 0,
      0, 0, range.z.min, 0, 0, range.z.max,
    ]
    axisGeometry.setAttribute('position', new THREE.Float32BufferAttribute(axisPositions, 3))
    const axisMaterial = new THREE.LineBasicMaterial({ color: this.palette.axis })
    const axisLines = new THREE.LineSegments(axisGeometry, axisMaterial)
    this.furniture.add(axisLines)

    if (axes.grid) this.buildGrid(range, extent)

    if (axes.ticks) {
      this.buildTicks('x', range.x, range)
      this.buildTicks('y', range.y, range)
      this.buildTicks('z', range.z, range)
    }

    if (axes.labels) {
      const offset = extent * 0.06
      this.addLabel('x', [range.x.max + offset, 0, 0], extent)
      this.addLabel('y', [0, range.y.max + offset, 0], extent)
      this.addLabel('z', [0, 0, range.z.max + offset], extent)
    }

    // Origin indicator: a small dark sphere, so "where is zero" is answerable at a
    // glance even when the axes are nearly edge-on.
    const originGeometry = new THREE.SphereGeometry(extent * 0.008, 12, 10)
    const originMaterial = new THREE.MeshBasicMaterial({ color: this.palette.origin })
    const origin = new THREE.Mesh(originGeometry, originMaterial)
    this.furniture.add(origin)
    this.trimLabelCache()
  }

  private buildGrid(range: SceneRange3, extent: number): void {
    const step = niceStep(Math.max(range.x.max - range.x.min, range.y.max - range.y.min), 8)
    const positions: number[] = []
    const startX = Math.ceil(range.x.min / step) * step
    const startY = Math.ceil(range.y.min / step) * step

    // A grid on the z = 0 plane, which is the plane a teacher reads coordinates off.
    for (let x = startX; x <= range.x.max + 1e-9; x += step) {
      positions.push(x, range.y.min, 0, x, range.y.max, 0)
    }
    for (let y = startY; y <= range.y.max + 1e-9; y += step) {
      positions.push(range.x.min, y, 0, range.x.max, y, 0)
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    const material = new THREE.LineBasicMaterial({ color: this.palette.grid, transparent: true, opacity: 0.9 })
    const grid = new THREE.LineSegments(geometry, material)
    grid.position.z = -1e-4
    this.furniture.add(grid)
    void extent
  }

  private buildTicks(
    axis: 'x' | 'y' | 'z',
    interval: { min: number; max: number },
    range: SceneRange3,
  ): void {
    const step = niceStep(interval.max - interval.min, TICKS_PER_AXIS)
    if (!Number.isFinite(step) || step <= 0) return
    const start = Math.ceil(interval.min / step) * step
    const size = Math.max(range.x.max - range.x.min, range.y.max - range.y.min, range.z.max - range.z.min) * 0.012

    for (let value = start; value <= interval.max + 1e-9; value += step) {
      if (Math.abs(value) < step * 1e-6) continue // the origin is marked separately
      const geometry = new THREE.BufferGeometry()
      if (axis === 'x') {
        geometry.setAttribute('position', new THREE.Float32BufferAttribute([value, -size, 0, value, size, 0], 3))
      } else if (axis === 'y') {
        geometry.setAttribute('position', new THREE.Float32BufferAttribute([-size, value, 0, size, value, 0], 3))
      } else {
        geometry.setAttribute('position', new THREE.Float32BufferAttribute([-size, 0, value, size, 0, value], 3))
      }
      const material = new THREE.LineBasicMaterial({ color: this.palette.axis })
      const tick = new THREE.Line(geometry, material)
      this.furniture.add(tick)

      if (axis !== 'z') {
        const offset = size * 3
        const position: [number, number, number] =
          axis === 'x' ? [value, -offset, 0] : [-offset, value, 0]
        this.addLabel(formatTick(value), position, range.x.max - range.x.min, 0.55)
      }
    }
  }

  private addLabel(text: string, position: [number, number, number], extent: number, scale = 1): void {
    const texture = this.labelTexture(text)
    const material = new THREE.SpriteMaterial({ map: texture, depthWrite: false, transparent: true })
    const sprite = new THREE.Sprite(material)
    const size = extent * 0.045 * scale
    sprite.scale.set(size * 2, size, 1)
    sprite.position.set(...position)
    this.furniture.add(sprite)
  }

  /**
   * One canvas texture per distinct label string.
   *
   * Cached because a tick label is rebuilt on every range change and a fresh
   * `CanvasTexture` each time would leak GPU memory at the rate a teacher drags a
   * slider.
   */
  private labelTexture(text: string): THREE.Texture {
    const key = this.palette.label + ':' + text
    this.usedLabels.add(key)
    const cached = this.labelCache.get(key)
    if (cached) {
      this.labelCache.delete(key)
      this.labelCache.set(key, cached)
      return cached
    }

    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 64
    const context = canvas.getContext('2d')
    if (context) {
      context.clearRect(0, 0, 128, 64)
      context.fillStyle = this.palette.label
      context.font = '500 40px ui-sans-serif, system-ui, sans-serif'
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(text, 64, 34)
    }
    const texture = new THREE.CanvasTexture(canvas)
    texture.needsUpdate = true
    this.labelCache.set(key, texture)
    return texture
  }

  /** Called after furniture replacement, never evict a texture used by a live sprite. */
  private trimLabelCache(): void {
    for (const [key, texture] of this.labelCache) {
      if (this.labelCache.size <= SCENE_LABEL_CACHE_CAP) break
      if (this.usedLabels.has(key)) continue
      this.labelCache.delete(key)
      texture.dispose()
    }
    this.canvas.dataset.graph3dLabels = String(this.labelCache.size)
  }

  // --- marker and picking ------------------------------------------------

  private makeMarker(): THREE.Mesh {
    const geometry = new THREE.SphereGeometry(0.07, 16, 12)
    const material = new THREE.MeshBasicMaterial({ color: 0xdc2626 })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.visible = false
    mesh.renderOrder = 10
    return mesh
  }

  /**
   * Show the pick marker at a scene coordinate.
   *
   * Sized relative to the view so it stays visible when zoomed out and does not
   * swallow the surface when zoomed in.
   */
  setMarker(point: { x: number; y: number; z: number } | null): void {
    if (!point) {
      this.marker.visible = false
      this.requestRender()
      return
    }
    this.marker.visible = true
    this.marker.position.set(point.x, point.y, point.z)
    const scale = Math.max(0.4, Math.min(6, this.visibleExtent() / 12))
    this.marker.scale.setScalar(scale)
    this.requestRender()
  }

  /**
   * Cast a ray through a client-space point and return the nearest real hit.
   *
   * This is a raycast against the rendered geometry, not a screen-to-coordinate
   * formula: clicking empty background returns `null` and the caller must not
   * invent a point there. The M8.1 picking contract is exactly this.
   */
  pick(clientX: number, clientY: number): PickHit | null {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)

    // A line and a point are thin: without a threshold in scene units they are
    // almost impossible to click.
    this.raycaster.params.Line = { threshold: this.visibleExtent() * 0.012 }
    this.raycaster.params.Points = { threshold: this.visibleExtent() * 0.02 }

    const hits = this.raycaster.intersectObjects(this.pickables, false)
    const candidates = new Map<string, { hit: PickHit; pixels: number }>()
    for (const hit of hits) {
      const owner = this.objectIdOf.get(hit.object)
      if (!owner) continue
      const point = hit.point
      const positions = (hit.object as THREE.Points).geometry.getAttribute('position')
      if (owner.kind === 'point' && hit.index !== undefined) {
        // Three's point hit is a projection onto the ray. Report the actual vertex.
        point.fromBufferAttribute(positions, hit.index).applyMatrix4(hit.object.matrixWorld)
      }
      const material = (hit.object as THREE.Mesh).material
      if (!Array.isArray(material) && material instanceof THREE.MeshStandardMaterial &&
          material.wireframe && hit.face) {
        const corners = [hit.face.a, hit.face.b, hit.face.c].map((index) =>
          new THREE.Vector3().fromBufferAttribute(positions, index).applyMatrix4(hit.object.matrixWorld))
        const candidates = corners.map((corner, index) =>
          new THREE.Line3(corner, corners[(index + 1) % 3]).closestPointToPoint(point, true, new THREE.Vector3()))
        candidates.sort((a, b) => a.distanceToSquared(point) - b.distanceToSquared(point))
        point.copy(candidates[0])
      }
      if (!Array.isArray(material) && material.clippingPlanes?.some((plane) => plane.distanceToPoint(point) < 0)) continue
      const screen = this.project(point)
      const pixels = Math.hypot(screen.x - clientX, screen.y - clientY)
      if (!screen.visible || pixels > 6) continue
      const previous = candidates.get(owner.id)
      // The nearest segment on screen represents the clicked location on a
      // polyline. The best candidate from each object then competes by depth.
      if (previous && (owner.kind !== 'curve' || pixels >= previous.pixels)) continue
      candidates.set(owner.id, {
        pixels,
        hit: {
          objectId: owner.id,
          kind: owner.kind,
          point: { x: point.x, y: point.y, z: point.z },
          distance: hit.distance,
        },
      })
    }

    let closest: PickHit | null = null
    for (const { hit } of candidates.values()) {
      if (!closest || hit.distance < closest.distance) closest = hit
    }
    return closest
  }

  onRender?: () => void

  viewportSize(): { width: number; height: number } {
    return { width: this.width, height: this.height }
  }

  projectViewport(point: { x: number; y: number; z: number }): { x: number; y: number; visible: boolean } {
    const value = new THREE.Vector3(point.x, point.y, point.z)
    const range = this.lastRange
    const clipped = range && (point.x < range.x.min || point.x > range.x.max ||
      point.y < range.y.min || point.y > range.y.max || point.z < range.z.min || point.z > range.z.max)
    value.project(this.camera)
    return { x: (value.x + 1) / 2 * this.width, y: (1 - value.y) / 2 * this.height,
      visible: !clipped && value.z > -1 && value.z < 1 }
  }

  /** Convert a scene point to client pixels, for anchoring a readout. */
  project(point: { x: number; y: number; z: number }): { x: number; y: number; visible: boolean } {
    const vector = new THREE.Vector3(point.x, point.y, point.z).project(this.camera)
    const rect = this.canvas.getBoundingClientRect()
    return {
      x: rect.left + ((vector.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - vector.y) / 2) * rect.height,
      visible: vector.z > -1 && vector.z < 1,
    }
  }

  // --- frame lifecycle ---------------------------------------------------

  /** Mark the scene dirty and schedule exactly one frame. */
  requestRender(): void {
    if (this.disposed || this.contextLost) return
    this.dirty = true
    if (this.frame !== null) return
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      if (!this.dirty || this.disposed) return
      this.dirty = false
      this.renderer.render(this.scene, this.camera)
      this.frameCount += 1
      // Read by the browser suite: a card that never stops drawing would be a
      // second animation loop competing with Excalidraw's.
      this.canvas.dataset.graph3dFrames = String(this.frameCount)
      this.canvas.dataset.cameraPose=JSON.stringify(this.cameraState)
      this.onRender?.()
    })
  }

  /**
   * Draw one frame immediately, ignoring the dirty flag.
   *
   * The export renders into a detached canvas, where `requestAnimationFrame` may
   * never fire because nothing is on screen. This is the synchronous path for that
   * case; the interactive path keeps using `requestRender`.
   */
  renderNow(): void {
    if (this.disposed || this.contextLost) return
    this.dirty = false
    this.renderer.render(this.scene, this.camera)
    this.frameCount += 1
    this.canvas.dataset.graph3dFrames = String(this.frameCount)
  }

  resize(width: number, height: number, pixelRatio = Math.min(window.devicePixelRatio || 1, 2)): void {
    if (width <= 0 || height <= 0) return
    this.width = width
    this.height = height
    this.renderer.setPixelRatio(pixelRatio)
    this.renderer.setSize(width, height, false)
    if (this.camera instanceof THREE.PerspectiveCamera) {
      this.camera.aspect = width / height
      this.camera.updateProjectionMatrix()
    } else {
      this.applyOrthoFrustum(this.camera, this.cameraState)
    }
    this.requestRender()
  }

  /**
   * Render once at a higher resolution and return a PNG.
   *
   * A re-render, not an upscale: the export path needs real pixels, and the PDF
   * composite in M6 already expects an image it can draw onto a page.
   */
  capture(scale: number): { dataUrl: string; width: number; height: number } {
    const width = Math.max(1, Math.round(this.width * scale))
    const height = Math.max(1, Math.round(this.height * scale))
    const previousPixelRatio = this.renderer.getPixelRatio()

    try {
      this.renderer.setPixelRatio(1)
      this.renderer.setSize(width, height, false)
      if (this.camera instanceof THREE.PerspectiveCamera) {
        this.camera.aspect = width / height
        this.camera.updateProjectionMatrix()
      }
      this.renderNow()
      return { dataUrl: this.canvas.toDataURL('image/png'), width, height }
    } finally {
      this.resize(this.width, this.height, previousPixelRatio)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored)
    this.clearContent()
    this.disposeGroup(this.furniture)
    this.disposeGroup(this.scene)
    for (const texture of this.labelCache.values()) texture.dispose()
    this.labelCache.clear()
    this.marker.geometry.dispose()
    ;(this.marker.material as THREE.Material).dispose()
    this.renderer.dispose()
    // Explicitly release the context: a page is capped at ~16 and a deleted card
    // must not hold one.
    this.renderer.forceContextLoss()
  }

  // --- internals ---------------------------------------------------------

  private clearContent(): void {
    this.disposeGroup(this.content)
    this.pickables = []
    this.objectIdOf = new WeakMap()
  }

  private disposeGroup(group: THREE.Object3D): void {
    for (const child of [...group.children]) {
      group.remove(child)
      const mesh = child as THREE.Mesh
      mesh.geometry?.dispose()
      const material = mesh.material
      if (Array.isArray(material)) material.forEach((entry) => entry.dispose())
      else material?.dispose()
    }
  }

  private onContextLost = (event: Event): void => {
    event.preventDefault()
    this.contextLost = true
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    this.onContextState?.('lost')
  }

  private onContextRestored = (): void => {
    // The clear colour is lost with the context; without re-applying it the card
    // comes back black. Found the hard way in the M8.2 prototype.
    this.contextLost = false
    this.renderer.setClearColor(this.palette.background, 1)
    this.onContextState?.('restored')
    this.requestRender()
  }
}
