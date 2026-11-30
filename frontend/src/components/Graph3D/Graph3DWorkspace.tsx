import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import {
  differentiateEquation,
  type DifferentiateResponse,
} from '../../services/calculus.ts'
import { generateGraphSurface } from '../../services/graphs.ts'
import type { Graph3DDomain, Graph3DObject } from '../../types/board.ts'
import { EquationRenderer } from '../Equation/EquationRenderer.tsx'
import {
  buildAxisLabelSprite,
  buildSurfaceGeometry,
  buildTangentPlaneGeometry,
  computeLocalCalculus,
  sampleFallbackParaboloid,
  sampleSurfaceLocally,
  type SampledSurfaceGrid,
} from './surfaceMath.ts'

export type Graph3DNavigationMode = 'rotate' | 'pan' | 'pick'

interface Graph3DWorkspaceProps {
  graph: Graph3DObject
  isAuthenticated: boolean
  canWrite: boolean
  onUpdateGraph?: (patch: Partial<Graph3DObject>) => void
}

const DEFAULT_CAMERA_POSITION = new THREE.Vector3(8.5, 6.8, 8.5)
const DEFAULT_CAMERA_TARGET = new THREE.Vector3(0, 0.8, 0)

const FUNCTION_PRESETS = [
  { label: 'Paraboloid', eq: '0.2 * (x^2 + y^2)' },
  { label: 'Saddle', eq: '0.25 * (x^2 - y^2)' },
  { label: 'Wave', eq: 'sin(x * y)' },
  { label: 'Gaussian', eq: '3 * e^(-0.2 * (x^2 + y^2))' },
  { label: 'Cone', eq: 'sqrt(x^2 + y^2)' },
]

function disposeObjectTree(root: THREE.Object3D): void {
  while (root.children.length > 0) {
    const child = root.children[0]
    root.remove(child)
    child.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose()
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose())
        } else {
          obj.material.dispose()
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose()
        obj.material.dispose()
      }
    })
  }
}

export function Graph3DWorkspace({
  graph,
  isAuthenticated,
  canWrite,
  onUpdateGraph,
}: Graph3DWorkspaceProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [navMode, setNavMode] = useState<Graph3DNavigationMode>('rotate')
  const [showCalculusPanel, setShowCalculusPanel] = useState(true)
  const [webglError, setWebglError] = useState<string | null>(null)

  const [equationInput, setEquationInput] = useState(graph.equation)
  const [xMinInput, setXMinInput] = useState(String(graph.domain.xMin))
  const [xMaxInput, setXMaxInput] = useState(String(graph.domain.xMax))
  const [yMinInput, setYMinInput] = useState(String(graph.domain.yMin))
  const [yMaxInput, setYMaxInput] = useState(String(graph.domain.yMax))

  const activePoint = graph.selectedPoint ?? { x: 1, y: 1 }
  const [x0Input, setX0Input] = useState(String(activePoint.x))
  const [y0Input, setY0Input] = useState(String(activePoint.y))
  const [vfPInput, setVfPInput] = useState(graph.vectorFieldP ?? '')
  const [vfQInput, setVfQInput] = useState(graph.vectorFieldQ ?? '')

  const syncedKey = `${graph.equation}|${graph.domain.xMin}|${graph.domain.xMax}|${graph.domain.yMin}|${graph.domain.yMax}|${activePoint.x}|${activePoint.y}|${graph.vectorFieldP ?? ''}|${graph.vectorFieldQ ?? ''}`
  const [prevSyncedKey, setPrevSyncedKey] = useState(syncedKey)
  if (prevSyncedKey !== syncedKey) {
    setPrevSyncedKey(syncedKey)
    setEquationInput(graph.equation)
    setXMinInput(String(graph.domain.xMin))
    setXMaxInput(String(graph.domain.xMax))
    setYMinInput(String(graph.domain.yMin))
    setYMaxInput(String(graph.domain.yMax))
    setX0Input(String(activePoint.x))
    setY0Input(String(activePoint.y))
    setVfPInput(graph.vectorFieldP ?? '')
    setVfQInput(graph.vectorFieldQ ?? '')
  }

  const [sampledGrid, setSampledGrid] = useState<SampledSurfaceGrid | null>(() =>
    sampleFallbackParaboloid(graph.domain, 40),
  )
  const [calculusData, setCalculusData] = useState<DifferentiateResponse | null>(null)
  const [graphError, setGraphError] = useState<string | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)

  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const controlsRef = useRef<OrbitControls | null>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const mathRootRef = useRef<THREE.Group | null>(null)
  const surfaceGroupRef = useRef<THREE.Group | null>(null)
  const surfaceMeshRef = useRef<THREE.Mesh | null>(null)
  const calculusGroupRef = useRef<THREE.Group | null>(null)
  const axesGroupRef = useRef<THREE.Group | null>(null)
  const gridHelperRef = useRef<THREE.GridHelper | null>(null)

  const navModeRef = useRef<Graph3DNavigationMode>(navMode)
  const canWriteRef = useRef(canWrite)
  const updateSettingRef = useRef<(patch: Partial<Graph3DObject>) => void>(() => {})
  const isApplyingRemoteCameraRef = useRef(false)
  const lastLocalCameraKeyRef = useRef('')
  const cameraSyncTimerRef = useRef<number | null>(null)

  const showAxes = graph.showAxes ?? true
  const showGrid = graph.showGrid ?? true
  const wireframe = graph.wireframe ?? false
  const scale = graph.scale ?? 1
  const showTangentPlane = graph.showTangentPlane ?? false
  const showGradient = graph.showGradient ?? false
  const showDoubleIntegral = graph.showDoubleIntegral ?? false
  const showVectorField = graph.showVectorField ?? false

  const updateSetting = useCallback(
    (patch: Partial<Graph3DObject>) => {
      onUpdateGraph?.(patch)
    },
    [onUpdateGraph],
  )

  useEffect(() => {
    navModeRef.current = navMode
  }, [navMode])

  useEffect(() => {
    canWriteRef.current = canWrite
  }, [canWrite])

  useEffect(() => {
    updateSettingRef.current = updateSetting
  }, [updateSetting])

  // Fetch / sample 3D surface whenever equation or domain changes
  useEffect(() => {
    let active = true
    const domain: Graph3DDomain = {
      xMin: graph.domain.xMin,
      xMax: graph.domain.xMax,
      yMin: graph.domain.yMin,
      yMax: graph.domain.yMax,
    }

    const runSample = async () => {
      if (!isAuthenticated) {
        try {
          const localGrid = sampleSurfaceLocally(graph.equation, domain, 40)
          if (active) {
            setSampledGrid(localGrid)
            setGraphError(null)
          }
        } catch (err) {
          if (active) {
            setGraphError(
              err instanceof Error ? err.message : 'Unable to evaluate equation.',
            )
          }
        }
        return
      }

      setIsGenerating(true)
      try {
        const res = await generateGraphSurface({
          equation: graph.equation,
          xMin: domain.xMin,
          xMax: domain.xMax,
          yMin: domain.yMin,
          yMax: domain.yMax,
          steps: 40,
          zClip: 20,
        })
        if (!active) return
        setSampledGrid({
          xs: res.xs,
          ys: res.ys,
          zs: res.zs,
          zMin: res.zMin,
          zMax: res.zMax,
        })
        setGraphError(null)
      } catch (err) {
        if (!active) return
        setGraphError(
          err instanceof Error ? err.message : 'Failed to generate 3D surface.',
        )
      } finally {
        if (active) setIsGenerating(false)
      }
    }

    void runSample()
    return () => {
      active = false
    }
  }, [
    isAuthenticated,
    graph.equation,
    graph.domain.xMin,
    graph.domain.xMax,
    graph.domain.yMin,
    graph.domain.yMax,
  ])

  // Fetch / compute SymPy calculus properties (Levels 3-8)
  useEffect(() => {
    let active = true
    const domain: Graph3DDomain = {
      xMin: graph.domain.xMin,
      xMax: graph.domain.xMax,
      yMin: graph.domain.yMin,
      yMax: graph.domain.yMax,
    }
    const pt = graph.selectedPoint ?? { x: 1, y: 1 }

    const runCalculus = async () => {
      if (!isAuthenticated) {
        try {
          const local = computeLocalCalculus(
            graph.equation,
            domain,
            pt.x,
            pt.y,
            graph.vectorFieldP,
            graph.vectorFieldQ,
          )
          if (active) setCalculusData(local)
        } catch {
          if (active) setCalculusData(null)
        }
        return
      }

      try {
        const res = await differentiateEquation({
          equation: graph.equation,
          x0: pt.x,
          y0: pt.y,
          xMin: domain.xMin,
          xMax: domain.xMax,
          yMin: domain.yMin,
          yMax: domain.yMax,
          integralGridN: 8,
          vectorGridN: 7,
          vectorFieldP: graph.vectorFieldP || null,
          vectorFieldQ: graph.vectorFieldQ || null,
        })
        if (active) setCalculusData(res)
      } catch {
        if (active) setCalculusData(null)
      }
    }

    void runCalculus()
    return () => {
      active = false
    }
  }, [
    isAuthenticated,
    graph.equation,
    graph.domain.xMin,
    graph.domain.xMax,
    graph.domain.yMin,
    graph.domain.yMax,
    graph.selectedPoint,
    graph.vectorFieldP,
    graph.vectorFieldQ,
  ])

  // Initialize Three.js WebGL scene once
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
    rendererRef.current = renderer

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

    const gridHelper = new THREE.GridHelper(12, 12, 0x94a3b8, 0xe2e8f0)
    scene.add(gridHelper)
    gridHelperRef.current = gridHelper

    const mathRoot = new THREE.Group()
    mathRoot.rotation.x = -Math.PI / 2
    scene.add(mathRoot)
    mathRootRef.current = mathRoot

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

    const calculusGroup = new THREE.Group()
    surfaceGroup.add(calculusGroup)
    calculusGroupRef.current = calculusGroup

    // Surface point selection via Raycaster (click without dragging)
    const raycaster = new THREE.Raycaster()
    const pointerDownPos = { x: 0, y: 0 }
    const handlePointerDown = (ev: PointerEvent) => {
      pointerDownPos.x = ev.clientX
      pointerDownPos.y = ev.clientY
    }
    const handlePointerUp = (ev: PointerEvent) => {
      if (!canWriteRef.current) return
      const moved = Math.hypot(
        ev.clientX - pointerDownPos.x,
        ev.clientY - pointerDownPos.y,
      )
      if (moved > 5) return
      if (navModeRef.current !== 'pick' && ev.button !== 0) return
      if (navModeRef.current !== 'pick' && !ev.shiftKey) return

      const mesh = surfaceMeshRef.current
      if (!mesh) return
      const rect = renderer.domElement.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1,
      )
      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObject(mesh, false)
      if (hits.length === 0) return

      const localHit = surfaceGroup.worldToLocal(hits[0].point.clone())
      const nextX = Number(localHit.x.toFixed(2))
      const nextY = Number(localHit.y.toFixed(2))
      updateSettingRef.current({ selectedPoint: { x: nextX, y: nextY } })
    }

    renderer.domElement.addEventListener('pointerdown', handlePointerDown)
    renderer.domElement.addEventListener('pointerup', handlePointerUp)

    const emitCameraSnapshot = () => {
      if (!canWriteRef.current || isApplyingRemoteCameraRef.current) return
      const pos = {
        x: Number(camera.position.x.toFixed(3)),
        y: Number(camera.position.y.toFixed(3)),
        z: Number(camera.position.z.toFixed(3)),
      }
      const target = {
        x: Number(controls.target.x.toFixed(3)),
        y: Number(controls.target.y.toFixed(3)),
        z: Number(controls.target.z.toFixed(3)),
      }
      const key = `${pos.x},${pos.y},${pos.z}|${target.x},${target.y},${target.z}`
      lastLocalCameraKeyRef.current = key
      updateSettingRef.current({ camera: { position: pos, target } })
    }

    const handleControlsChange = () => {
      if (!canWriteRef.current || isApplyingRemoteCameraRef.current) return
      if (cameraSyncTimerRef.current !== null) return
      cameraSyncTimerRef.current = window.setTimeout(() => {
        cameraSyncTimerRef.current = null
        emitCameraSnapshot()
      }, 90)
    }

    const handleControlsEnd = () => {
      if (cameraSyncTimerRef.current !== null) {
        window.clearTimeout(cameraSyncTimerRef.current)
        cameraSyncTimerRef.current = null
      }
      emitCameraSnapshot()
    }

    controls.addEventListener('change', handleControlsChange)
    controls.addEventListener('end', handleControlsEnd)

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
      if (cameraSyncTimerRef.current !== null) {
        window.clearTimeout(cameraSyncTimerRef.current)
        cameraSyncTimerRef.current = null
      }
      resizeObserver.disconnect()
      controls.removeEventListener('change', handleControlsChange)
      controls.removeEventListener('end', handleControlsEnd)
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown)
      renderer.domElement.removeEventListener('pointerup', handlePointerUp)
      controls.dispose()
      controlsRef.current = null
      cameraRef.current = null
      rendererRef.current = null
      surfaceMeshRef.current = null
      disposeObjectTree(surfaceGroup)
      disposeObjectTree(axesGroup)
      gridHelper.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])

  // Update OrbitControls mouse mode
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

  // Apply incoming remote camera position/target without echoing back
  useEffect(() => {
    const cam = graph.camera
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!cam || !camera || !controls) return

    const key = `${Number(cam.position.x.toFixed(3))},${Number(cam.position.y.toFixed(3))},${Number(cam.position.z.toFixed(3))}|${Number(cam.target.x.toFixed(3))},${Number(cam.target.y.toFixed(3))},${Number(cam.target.z.toFixed(3))}`
    if (key === lastLocalCameraKeyRef.current) return

    isApplyingRemoteCameraRef.current = true
    camera.position.set(cam.position.x, cam.position.y, cam.position.z)
    controls.target.set(cam.target.x, cam.target.y, cam.target.z)
    controls.update()
    window.requestAnimationFrame(() => {
      isApplyingRemoteCameraRef.current = false
    })
  }, [graph.camera])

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

    if (surfaceMeshRef.current) {
      surfaceGroup.remove(surfaceMeshRef.current)
      surfaceMeshRef.current.geometry.dispose()
      if (Array.isArray(surfaceMeshRef.current.material)) {
        surfaceMeshRef.current.material.forEach((m) => m.dispose())
      } else {
        surfaceMeshRef.current.material.dispose()
      }
      surfaceMeshRef.current = null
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
      opacity: wireframe ? 1 : 0.9,
    })

    const mesh = new THREE.Mesh(geometry, material)
    surfaceMeshRef.current = mesh
    surfaceGroup.add(mesh)
  }, [sampledGrid, graph.domain, wireframe])

  // Rebuild calculus overlays (Levels 3-8)
  useEffect(() => {
    const group = calculusGroupRef.current
    if (!group) return
    disposeObjectTree(group)

    if (!calculusData) return

    const { point, tangentPlane, doubleIntegral, vectorField } = calculusData
    const hasPoint =
      point.z0 !== null && Number.isFinite(point.z0) && Math.abs(point.z0) <= 25

    // Level 3: Selected point marker + vertical projection line to z=0
    if (hasPoint && point.z0 !== null) {
      const markerGeo = new THREE.SphereGeometry(0.16, 20, 20)
      const markerMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xb45309,
        emissiveIntensity: 0.45,
      })
      const marker = new THREE.Mesh(markerGeo, markerMat)
      marker.position.set(point.x0, point.y0, point.z0)
      group.add(marker)

      const dropGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(point.x0, point.y0, 0),
        new THREE.Vector3(point.x0, point.y0, point.z0),
      ])
      const dropMat = new THREE.LineBasicMaterial({ color: 0xf59e0b })
      group.add(new THREE.Line(dropGeo, dropMat))

      // Level 5: Partial derivative tangent lines along x and y directions
      if (
        point.fxAtPoint !== null &&
        point.fyAtPoint !== null &&
        (showTangentPlane || showGradient)
      ) {
        const span = 1.4
        const fxLineGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(
            point.x0 - span,
            point.y0,
            point.z0 - span * point.fxAtPoint,
          ),
          new THREE.Vector3(
            point.x0 + span,
            point.y0,
            point.z0 + span * point.fxAtPoint,
          ),
        ])
        group.add(
          new THREE.Line(
            fxLineGeo,
            new THREE.LineBasicMaterial({ color: 0xef4444 }),
          ),
        )

        const fyLineGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(
            point.x0,
            point.y0 - span,
            point.z0 - span * point.fyAtPoint,
          ),
          new THREE.Vector3(
            point.x0,
            point.y0 + span,
            point.z0 + span * point.fyAtPoint,
          ),
        ])
        group.add(
          new THREE.Line(
            fyLineGeo,
            new THREE.LineBasicMaterial({ color: 0x16a34a }),
          ),
        )
      }
    }

    // Level 4: Tangent Plane
    if (showTangentPlane && tangentPlane && hasPoint && point.z0 !== null) {
      const planeGeo = buildTangentPlaneGeometry(
        point.x0,
        point.y0,
        point.z0,
        tangentPlane.fx,
        tangentPlane.fy,
        1.6,
      )
      const planeMat = new THREE.MeshStandardMaterial({
        color: 0x4f46e5,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        roughness: 0.35,
      })
      const planeMesh = new THREE.Mesh(planeGeo, planeMat)
      group.add(planeMesh)

      const edges = new THREE.EdgesGeometry(planeGeo)
      const edgeLine = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: 0x312e81 }),
      )
      group.add(edgeLine)
    }

    // Level 6: Gradient Vector Arrow in XY plane + tangent ascent arrow on surface
    if (
      showGradient &&
      point.fxAtPoint !== null &&
      point.fyAtPoint !== null &&
      (Math.abs(point.fxAtPoint) > 1e-6 || Math.abs(point.fyAtPoint) > 1e-6)
    ) {
      const gradDir = new THREE.Vector3(point.fxAtPoint, point.fyAtPoint, 0)
      const rawLen = gradDir.length()
      const displayLen = Math.min(3.2, Math.max(0.7, rawLen * 0.6))
      gradDir.normalize()
      const xyArrow = new THREE.ArrowHelper(
        gradDir,
        new THREE.Vector3(point.x0, point.y0, 0.04),
        displayLen,
        0xdb2777,
        0.35,
        0.2,
      )
      group.add(xyArrow)

      if (hasPoint && point.z0 !== null) {
        const slopeDz =
          point.fxAtPoint * point.fxAtPoint + point.fyAtPoint * point.fyAtPoint
        const surfDir = new THREE.Vector3(
          point.fxAtPoint,
          point.fyAtPoint,
          slopeDz,
        ).normalize()
        const surfArrow = new THREE.ArrowHelper(
          surfDir,
          new THREE.Vector3(point.x0, point.y0, point.z0 + 0.05),
          Math.min(2.6, Math.max(0.8, displayLen)),
          0xea580c,
          0.32,
          0.18,
        )
        group.add(surfArrow)
      }
    }

    // Level 7: Double Integral Riemann Prisms
    if (showDoubleIntegral && doubleIntegral.cells.length > 0) {
      const posMat = new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        transparent: true,
        opacity: 0.36,
        roughness: 0.4,
      })
      const negMat = new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        transparent: true,
        opacity: 0.36,
        roughness: 0.4,
      })
      for (const cell of doubleIntegral.cells) {
        const absH = Math.abs(cell.height)
        if (absH < 1e-3) continue
        const boxGeo = new THREE.BoxGeometry(
          cell.width * 0.9,
          cell.depth * 0.9,
          absH,
        )
        const boxMesh = new THREE.Mesh(
          boxGeo,
          cell.height >= 0 ? posMat.clone() : negMat.clone(),
        )
        boxMesh.position.set(cell.x, cell.y, cell.height / 2)
        group.add(boxMesh)
      }
      posMat.dispose()
      negMat.dispose()
    }

    // Level 8: Vector Field on z = 0 plane
    if (showVectorField && vectorField.vectors.length > 0) {
      const domainSpan = Math.min(
        graph.domain.xMax - graph.domain.xMin,
        graph.domain.yMax - graph.domain.yMin,
      )
      const maxArrowLen = Math.max(0.45, domainSpan / 9)
      for (const vec of vectorField.vectors) {
        if (vec.magnitude < 1e-5) continue
        const dir = new THREE.Vector3(vec.dx, vec.dy, 0).normalize()
        const scaledLen = Math.min(
          maxArrowLen,
          Math.max(0.28, (vec.magnitude / (vec.magnitude + 2)) * maxArrowLen),
        )
        const arrow = new THREE.ArrowHelper(
          dir,
          new THREE.Vector3(vec.x, vec.y, 0.05),
          scaledLen,
          0x0284c7,
          0.22,
          0.14,
        )
        group.add(arrow)
      }
    }
  }, [
    calculusData,
    showTangentPlane,
    showGradient,
    showDoubleIntegral,
    showVectorField,
    graph.domain.xMax,
    graph.domain.xMin,
    graph.domain.yMax,
    graph.domain.yMin,
  ])

  const handleGenerateSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!canWrite) return

    const xMin = Number(xMinInput)
    const xMax = Number(xMaxInput)
    const yMin = Number(yMinInput)
    const yMax = Number(yMaxInput)

    if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMin >= xMax) {
      setGraphError('xMin must be a number strictly less than xMax.')
      return
    }
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMin >= yMax) {
      setGraphError('yMin must be a number strictly less than yMax.')
      return
    }
    const cleanEq = equationInput.trim()
    if (!cleanEq) {
      setGraphError('Please enter a function of x and y.')
      return
    }

    const nextDomain: Graph3DDomain = { xMin, xMax, yMin, yMax }

    if (!isAuthenticated) {
      try {
        const localGrid = sampleSurfaceLocally(cleanEq, nextDomain, 40)
        setSampledGrid(localGrid)
        setGraphError(null)
        updateSetting({
          equation: cleanEq,
          domain: nextDomain,
        })
      } catch (err) {
        setGraphError(err instanceof Error ? err.message : 'Invalid equation.')
      }
      return
    }

    setIsGenerating(true)
    setGraphError(null)
    try {
      const res = await generateGraphSurface({
        equation: cleanEq,
        ...nextDomain,
        steps: 40,
        zClip: 20,
      })
      setSampledGrid({
        xs: res.xs,
        ys: res.ys,
        zs: res.zs,
        zMin: res.zMin,
        zMax: res.zMax,
      })
      updateSetting({
        equation: res.equation,
        domain: nextDomain,
      })
    } catch (err) {
      setGraphError(
        err instanceof Error ? err.message : 'Failed to generate 3D graph.',
      )
    } finally {
      setIsGenerating(false)
    }
  }

  const handleApplyPoint = (e: FormEvent) => {
    e.preventDefault()
    if (!canWrite) return
    const nextX = Number(x0Input)
    const nextY = Number(y0Input)
    if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) return
    updateSetting({ selectedPoint: { x: nextX, y: nextY } })
  }

  const handleApplyVectorField = (e: FormEvent) => {
    e.preventDefault()
    if (!canWrite) return
    updateSetting({
      vectorFieldP: vfPInput.trim(),
      vectorFieldQ: vfQInput.trim(),
      showVectorField: true,
    })
  }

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
      <form className="graph3d-equation-bar" onSubmit={handleGenerateSubmit}>
        <label className="graph3d-eq-field">
          <span>z =</span>
          <input
            type="text"
            value={equationInput}
            onChange={(e) => setEquationInput(e.target.value)}
            placeholder="x^2 + y^2"
            disabled={!canWrite}
            maxLength={200}
            aria-label="3D surface equation z equals"
          />
        </label>

        <div className="graph3d-domain-inputs" aria-label="Surface domain bounds">
          <label className="graph3d-bound-field">
            <span>x:</span>
            <input
              type="number"
              step="0.5"
              value={xMinInput}
              onChange={(e) => setXMinInput(e.target.value)}
              disabled={!canWrite}
              aria-label="x minimum"
            />
            <span>to</span>
            <input
              type="number"
              step="0.5"
              value={xMaxInput}
              onChange={(e) => setXMaxInput(e.target.value)}
              disabled={!canWrite}
              aria-label="x maximum"
            />
          </label>
          <label className="graph3d-bound-field">
            <span>y:</span>
            <input
              type="number"
              step="0.5"
              value={yMinInput}
              onChange={(e) => setYMinInput(e.target.value)}
              disabled={!canWrite}
              aria-label="y minimum"
            />
            <span>to</span>
            <input
              type="number"
              step="0.5"
              value={yMaxInput}
              onChange={(e) => setYMaxInput(e.target.value)}
              disabled={!canWrite}
              aria-label="y maximum"
            />
          </label>
        </div>

        <button
          type="submit"
          className="btn btn-primary btn-xs"
          disabled={!canWrite || isGenerating}
        >
          {isGenerating ? 'Sampling…' : 'Generate 3D'}
        </button>

        <div className="graph3d-presets" role="group" aria-label="3D surface presets">
          {FUNCTION_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="btn btn-ghost btn-xs"
              disabled={!canWrite || isGenerating}
              onClick={() => {
                setEquationInput(preset.eq)
                updateSetting({ equation: preset.eq })
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </form>

      {graphError ? (
        <div className="graph3d-error-strip" role="alert">
          {graphError}
        </div>
      ) : null}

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
            className={navMode === 'pick' ? 'tool-pill is-current' : 'tool-pill'}
            aria-pressed={navMode === 'pick'}
            disabled={!canWrite}
            title="Click on the 3D surface to pick (x0, y0), or Shift+Click anytime"
            onClick={() => setNavMode((m) => (m === 'pick' ? 'rotate' : 'pick'))}
          >
            Pick Point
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
          <button
            type="button"
            className={showCalculusPanel ? 'tool-pill is-current' : 'tool-pill'}
            aria-pressed={showCalculusPanel}
            onClick={() => setShowCalculusPanel((prev) => !prev)}
          >
            Calculus
          </button>
        </div>
      </div>

      <div className="graph3d-main-split">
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
              ({activePoint.x}, {activePoint.y})
              {calculusData?.point.z0 !== null && calculusData?.point.z0 !== undefined
                ? ` → z = ${calculusData.point.z0.toFixed(2)}`
                : ''}
            </span>
          </div>
        </div>

        {showCalculusPanel ? (
          <aside className="graph3d-calculus-panel" aria-label="3D Calculus Controls">
            <div className="calculus-section">
              <h2 className="calculus-heading">Point (x₀, y₀)</h2>
              <form className="calculus-point-form" onSubmit={handleApplyPoint}>
                <label className="graph3d-bound-field">
                  <span>x₀</span>
                  <input
                    type="number"
                    step="0.25"
                    value={x0Input}
                    onChange={(e) => setX0Input(e.target.value)}
                    disabled={!canWrite}
                  />
                </label>
                <label className="graph3d-bound-field">
                  <span>y₀</span>
                  <input
                    type="number"
                    step="0.25"
                    value={y0Input}
                    onChange={(e) => setY0Input(e.target.value)}
                    disabled={!canWrite}
                  />
                </label>
                <button
                  type="submit"
                  className="btn btn-secondary btn-xs"
                  disabled={!canWrite}
                >
                  Set
                </button>
              </form>
              <p className="calculus-note">
                {canWrite
                  ? 'Tip: Click Pick Point (or Shift+Click) on the surface.'
                  : 'Educator controls the active calculus point.'}
              </p>
            </div>

            <div className="calculus-section">
              <h2 className="calculus-heading">Visualizations</h2>
              <div className="calculus-toggle-grid">
                <button
                  type="button"
                  className={showTangentPlane ? 'tool-pill is-current' : 'tool-pill'}
                  aria-pressed={showTangentPlane}
                  disabled={!canWrite}
                  onClick={() =>
                    updateSetting({ showTangentPlane: !showTangentPlane })
                  }
                >
                  Tangent Plane
                </button>
                <button
                  type="button"
                  className={showGradient ? 'tool-pill is-current' : 'tool-pill'}
                  aria-pressed={showGradient}
                  disabled={!canWrite}
                  onClick={() => updateSetting({ showGradient: !showGradient })}
                >
                  Gradient ∇f
                </button>
                <button
                  type="button"
                  className={showDoubleIntegral ? 'tool-pill is-current' : 'tool-pill'}
                  aria-pressed={showDoubleIntegral}
                  disabled={!canWrite}
                  onClick={() =>
                    updateSetting({ showDoubleIntegral: !showDoubleIntegral })
                  }
                >
                  Double Integral ∬
                </button>
                <button
                  type="button"
                  className={showVectorField ? 'tool-pill is-current' : 'tool-pill'}
                  aria-pressed={showVectorField}
                  disabled={!canWrite}
                  onClick={() =>
                    updateSetting({ showVectorField: !showVectorField })
                  }
                >
                  Vector Field
                </button>
              </div>
            </div>

            {calculusData ? (
              <>
                <div className="calculus-section">
                  <h2 className="calculus-heading">Partial Derivatives</h2>
                  <div className="calculus-math-card">
                    <span className="calculus-math-label">∂f/∂x</span>
                    <div className="calculus-math-expr">
                      <EquationRenderer latex={calculusData.fxLatex} />
                    </div>
                    {calculusData.point.fxAtPoint !== null ? (
                      <span className="calculus-value-chip">
                        = {calculusData.point.fxAtPoint.toFixed(3)}
                      </span>
                    ) : null}
                  </div>
                  <div className="calculus-math-card">
                    <span className="calculus-math-label">∂f/∂y</span>
                    <div className="calculus-math-expr">
                      <EquationRenderer latex={calculusData.fyLatex} />
                    </div>
                    {calculusData.point.fyAtPoint !== null ? (
                      <span className="calculus-value-chip">
                        = {calculusData.point.fyAtPoint.toFixed(3)}
                      </span>
                    ) : null}
                  </div>
                  {calculusData.point.gradientMagnitude !== null ? (
                    <p className="calculus-metric-line">
                      |∇f(x₀, y₀)| ={' '}
                      <strong>{calculusData.point.gradientMagnitude.toFixed(3)}</strong>
                    </p>
                  ) : null}
                </div>

                {calculusData.tangentPlane ? (
                  <div className="calculus-section">
                    <h2 className="calculus-heading">Tangent Plane</h2>
                    <div className="calculus-math-card">
                      <div className="calculus-math-expr">
                        <EquationRenderer latex={calculusData.tangentPlane.latex} />
                      </div>
                    </div>
                  </div>
                ) : null}

                <div className="calculus-section">
                  <h2 className="calculus-heading">Double Integral (Riemann)</h2>
                  <p className="calculus-metric-line">
                    ∬ f(x, y) dA ≈{' '}
                    <strong>{calculusData.doubleIntegral.approxValue.toFixed(3)}</strong>
                  </p>
                  <p className="calculus-note">
                    {calculusData.doubleIntegral.gridN}×
                    {calculusData.doubleIntegral.gridN} midpoint columns (ΔA ={' '}
                    {calculusData.doubleIntegral.cellArea.toFixed(3)})
                  </p>
                </div>

                <div className="calculus-section">
                  <h2 className="calculus-heading">Vector Field F(x, y)</h2>
                  <form className="calculus-vf-form" onSubmit={handleApplyVectorField}>
                    <label className="graph3d-bound-field">
                      <span>P:</span>
                      <input
                        type="text"
                        placeholder="∇fx (default)"
                        value={vfPInput}
                        onChange={(e) => setVfPInput(e.target.value)}
                        disabled={!canWrite}
                      />
                    </label>
                    <label className="graph3d-bound-field">
                      <span>Q:</span>
                      <input
                        type="text"
                        placeholder="∇fy (default)"
                        value={vfQInput}
                        onChange={(e) => setVfQInput(e.target.value)}
                        disabled={!canWrite}
                      />
                    </label>
                    <button
                      type="submit"
                      className="btn btn-secondary btn-xs"
                      disabled={!canWrite}
                    >
                      Apply
                    </button>
                  </form>
                  <p className="calculus-note">
                    Mode:{' '}
                    {calculusData.vectorField.mode === 'custom'
                      ? `(${calculusData.vectorField.pExpr}, ${calculusData.vectorField.qExpr})`
                      : 'Gradient field ∇f'}
                  </p>
                </div>
              </>
            ) : null}
          </aside>
        ) : null}
      </div>
    </section>
  )
}
