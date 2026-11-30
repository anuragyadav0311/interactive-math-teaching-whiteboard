import { useCallback, useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Graph3DDomain, Graph3DObject } from '../../types/board.ts'
import {
  buildAxisLabelSprite,
  buildSurfaceGeometry,
  sampleFallbackParaboloid,
  type SampledSurfaceGrid,
} from './surfaceMath.ts'

export type Graph3DNavigationMode = 'rotate' | 'pan'

interface Graph3DWorkspaceProps {
  graph: Graph3DObject
  sampledGrid?: SampledSurfaceGrid | null
  canWrite: boolean
  onUpdateGraph?: (patch: Partial<Graph3DObject>) => void
}

const DEFAULT_CAMERA_POSITION = new THREE.Vector3(8.5, 6.8, 8.5)
const DEFAULT_CAMERA_TARGET = new THREE.Vector3(0, 0.8, 0)

export function Graph3DWorkspace({
  graph,
  sampledGrid,
  canWrite,
  onUpdateGraph,
}: Graph3DWorkspaceProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [navMode, setNavMode] = useState<Graph3DNavigationMode>('rotate')
  const [webglError, setWebglError] = useState<string | null>(null)

  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const mathRootRef = useRef<THREE.Group | null>(null)
  const surfaceGroupRef = useRef<THREE.Group | null>(null)
  const axesGroupRef = useRef<THREE.Group | null>(null)
  const gridHelperRef = useRef<THREE.GridHelper | null>(null)

  const showAxes = graph.showAxes ?? true
  const showGrid = graph.showGrid ?? true
  const wireframe = graph.wireframe ?? false
  const scale = graph.scale ?? 1

  const updateSetting = useCallback(
    (patch: Partial<Graph3DObject>) => {
      onUpdateGraph?.(patch)
    },
    [onUpdateGraph],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      queueMicrotask(() => {
        setWebglError('WebGL is unavailable in this browser environment.')
      })
      return
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0xf8fafc, 1)

    const initialWidth = Math.max(host.clientWidth, 320)
    const initialHeight = Math.max(host.clientHeight, 260)
    renderer.setSize(initialWidth, initialHeight)
    renderer.domElement.className = 'graph3d-canvas'
    host.replaceChildren(renderer.domElement)

    const scene = new THREE.Scene()

    const camera = new THREE.PerspectiveCamera(
      45,
      initialWidth / initialHeight,
      0.1,
      200,
    )
    camera.position.copy(DEFAULT_CAMERA_POSITION)
    cameraRef.current = camera

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.minDistance = 3
    controls.maxDistance = 42
    controls.target.copy(DEFAULT_CAMERA_TARGET)
    controls.update()
    controlsRef.current = controls

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.72)
    scene.add(ambientLight)

    const keyLight = new THREE.DirectionalLight(0xffffff, 0.9)
    keyLight.position.set(10, 18, 12)
    scene.add(keyLight)

    const fillLight = new THREE.DirectionalLight(0xc7d2fe, 0.45)
    fillLight.position.set(-10, -6, -8)
    scene.add(fillLight)

    // Reference grid lies on Three.js XZ plane (which corresponds to math XY plane at z = 0)
    const gridHelper = new THREE.GridHelper(12, 12, 0x94a3b8, 0xe2e8f0)
    scene.add(gridHelper)
    gridHelperRef.current = gridHelper

    // Math root converts math (x, y, z-up) -> Three.js (x, z, -y)
    const mathRoot = new THREE.Group()
    mathRoot.rotation.x = -Math.PI / 2
    scene.add(mathRoot)
    mathRootRef.current = mathRoot

    // Axes group in math coordinates
    const axesGroup = new THREE.Group()
    const xAxisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-6, 0, 0),
      new THREE.Vector3(6, 0, 0),
    ])
    const yAxisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -6, 0),
      new THREE.Vector3(0, 6, 0),
    ])
    const zAxisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, -4),
      new THREE.Vector3(0, 0, 6.5),
    ])
    const xAxisMat = new THREE.LineBasicMaterial({ color: 0xef4444 })
    const yAxisMat = new THREE.LineBasicMaterial({ color: 0x16a34a })
    const zAxisMat = new THREE.LineBasicMaterial({ color: 0x4f46e5 })
    axesGroup.add(new THREE.Line(xAxisGeo, xAxisMat))
    axesGroup.add(new THREE.Line(yAxisGeo, yAxisMat))
    axesGroup.add(new THREE.Line(zAxisGeo, zAxisMat))

    const xLabel = buildAxisLabelSprite('x', '#dc2626')
    xLabel.position.set(6.4, 0, 0)
    const yLabel = buildAxisLabelSprite('y', '#15803d')
    yLabel.position.set(0, 6.4, 0)
    const zLabel = buildAxisLabelSprite('z', '#4338ca')
    zLabel.position.set(0, 0, 6.9)
    axesGroup.add(xLabel, yLabel, zLabel)

    mathRoot.add(axesGroup)
    axesGroupRef.current = axesGroup

    const surfaceGroup = new THREE.Group()
    mathRoot.add(surfaceGroup)
    surfaceGroupRef.current = surfaceGroup

    const resizeRenderer = () => {
      const w = host.clientWidth
      const h = host.clientHeight
      if (w <= 0 || h <= 0) return
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }

    const resizeObserver = new ResizeObserver(() => {
      resizeRenderer()
    })
    resizeObserver.observe(host)

    let frameId = 0
    const renderLoop = () => {
      frameId = window.requestAnimationFrame(renderLoop)
      controls.update()
      renderer.render(scene, camera)
    }
    renderLoop()

    return () => {
      window.cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      controls.dispose()
      controlsRef.current = null
      cameraRef.current = null
      surfaceGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
          obj.geometry.dispose()
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose())
          } else {
            obj.material.dispose()
          }
        }
      })
      axesGroup.traverse((obj) => {
        if (obj instanceof THREE.Line) {
          obj.geometry.dispose()
          obj.material.dispose()
        } else if (obj instanceof THREE.Sprite) {
          obj.material.map?.dispose()
          obj.material.dispose()
        }
      })
      gridHelper.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])

  // Update OrbitControls mouse mode (Rotate vs Pan)
  useEffect(() => {
    const controls = controlsRef.current
    if (!controls) return
    if (navMode === 'pan') {
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      }
    } else {
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      }
    }
  }, [navMode])

  // Update visibility, scale, position, rotation
  useEffect(() => {
    if (axesGroupRef.current) {
      axesGroupRef.current.visible = showAxes
    }
    if (gridHelperRef.current) {
      gridHelperRef.current.visible = showGrid
    }
    if (surfaceGroupRef.current) {
      surfaceGroupRef.current.visible = graph.visible
      surfaceGroupRef.current.scale.setScalar(scale)
      surfaceGroupRef.current.position.set(
        graph.position.x,
        graph.position.y,
        graph.position.z,
      )
      surfaceGroupRef.current.rotation.set(
        graph.rotation.x,
        graph.rotation.y,
        graph.rotation.z,
      )
    }
  }, [
    showAxes,
    showGrid,
    graph.visible,
    scale,
    graph.position.x,
    graph.position.y,
    graph.position.z,
    graph.rotation.x,
    graph.rotation.y,
    graph.rotation.z,
  ])

  // Rebuild surface mesh whenever sampledGrid, domain, or wireframe changes
  useEffect(() => {
    const surfaceGroup = surfaceGroupRef.current
    if (!surfaceGroup) return

    while (surfaceGroup.children.length > 0) {
      const child = surfaceGroup.children[0]
      surfaceGroup.remove(child)
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose()
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose())
        } else {
          child.material.dispose()
        }
      }
    }

    const domain: Graph3DDomain = graph.domain
    const grid = sampledGrid ?? sampleFallbackParaboloid(domain, 40)
    const geometry = buildSurfaceGeometry(grid)

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.08,
      side: THREE.DoubleSide,
      wireframe,
      transparent: !wireframe,
      opacity: wireframe ? 1 : 0.92,
    })

    const mesh = new THREE.Mesh(geometry, material)
    surfaceGroup.add(mesh)
  }, [sampledGrid, graph.domain, wireframe])

  const handleZoom = (factor: number) => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!camera || !controls) return
    const offset = camera.position.clone().sub(controls.target)
    const nextLength = Math.max(3, Math.min(40, offset.length() * factor))
    offset.setLength(nextLength)
    camera.position.copy(controls.target).add(offset)
    controls.update()
  }

  const handleResetView = () => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!camera || !controls) return
    camera.position.copy(DEFAULT_CAMERA_POSITION)
    controls.target.copy(DEFAULT_CAMERA_TARGET)
    controls.update()
  }

  return (
    <section className="graph3d-workspace" aria-label="3D Mathematical Workspace">
      <div className="graph3d-toolbar">
        <div className="graph3d-toolbar-group" role="group" aria-label="3D camera controls">
          <button
            type="button"
            className={navMode === 'rotate' ? 'tool-pill is-current' : 'tool-pill'}
            aria-pressed={navMode === 'rotate'}
            onClick={() => setNavMode('rotate')}
          >
            Rotate
          </button>
          <button
            type="button"
            className={navMode === 'pan' ? 'tool-pill is-current' : 'tool-pill'}
            aria-pressed={navMode === 'pan'}
            onClick={() => setNavMode('pan')}
          >
            Pan
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            aria-label="Zoom in 3D view"
            onClick={() => handleZoom(0.82)}
          >
            Zoom +
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            aria-label="Zoom out 3D view"
            onClick={() => handleZoom(1.22)}
          >
            Zoom −
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={handleResetView}
          >
            Reset View
          </button>
        </div>

        <div className="graph3d-toolbar-group">
          <label className="graph3d-scale-control">
            <span>Scale {scale.toFixed(1)}×</span>
            <input
              type="range"
              min={0.4}
              max={2.5}
              step={0.1}
              value={scale}
              disabled={!canWrite}
              onChange={(e) => updateSetting({ scale: Number(e.target.value) })}
            />
          </label>

          <button
            type="button"
            className={showAxes ? 'tool-pill is-current' : 'tool-pill'}
            aria-pressed={showAxes}
            onClick={() => updateSetting({ showAxes: !showAxes })}
          >
            Axes
          </button>
          <button
            type="button"
            className={showGrid ? 'tool-pill is-current' : 'tool-pill'}
            aria-pressed={showGrid}
            onClick={() => updateSetting({ showGrid: !showGrid })}
          >
            Grid
          </button>
          <button
            type="button"
            className={wireframe ? 'tool-pill is-current' : 'tool-pill'}
            aria-pressed={wireframe}
            onClick={() => updateSetting({ wireframe: !wireframe })}
          >
            Wireframe
          </button>
        </div>
      </div>

      <div className="graph3d-stage">
        <div ref={hostRef} className="graph3d-canvas-host" />
        {webglError ? (
          <div className="graph3d-fallback" role="alert">
            {webglError}
          </div>
        ) : null}
        <div className="graph3d-hud-badge" aria-live="polite">
          <span>z = {graph.equation}</span>
          <span className="graph3d-hud-sep">·</span>
          <span>
            x ∈ [{graph.domain.xMin}, {graph.domain.xMax}], y ∈ [{graph.domain.yMin},{' '}
            {graph.domain.yMax}]
          </span>
        </div>
      </div>
    </section>
  )
}
