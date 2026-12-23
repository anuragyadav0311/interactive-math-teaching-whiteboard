import type { InspectionPoint } from '../../store/classInspection.ts'
import type { ConstructionOverlay } from '../../graph/constructions.ts'
import { independentVariable, curveDisplayName } from '../../graph/orientation.ts'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { buildScene, type GraphScene, type PlotPalette } from '../../graph/scene.ts'
import { plotStatus } from '../../graph/plotStatus.ts'
import { sampleGraph } from '../../graph/sampler.ts'
import { clampView, viewRangeMode } from '../../graph/spec.ts'
import { wheelZoomFactor } from '../../graph/wheel.ts'
import {
  describeHit,
  findNearestCurve,
  formatHit,
  pointOnCurveAt,
  sceneTolerance,
  type CurveHit,
} from '../../graph/inspect.ts'
import type { GraphSpec, GraphView } from '../../types/graph.ts'

/**
 * The live plot furniture follows the app theme through CSS variables, so a
 * theme switch repaints without resampling. Export uses its own fixed print
 * palette (`PRINT_PLOT_PALETTE`) and never sees these.
 */
const LIVE_PLOT_PALETTE: PlotPalette = {
  axis: 'var(--plot-axis)',
  grid: 'var(--plot-grid)',
  label: 'var(--plot-label)',
}

/**
 * A pinned coordinate.
 *
 * Stored as a curve id plus its independent coordinate, never as a pixel or a frozen `(x, y)` pair:
 * that is what makes the dot follow its curve through a pan, a zoom, a resize and
 * a parameter drag. The dependent coordinate is re-read from the geometry every render.
 */
export interface PinnedPoint {
  curveId: string
  independent: number
  variable: 'x' | 'y'
  /** Captured at pin time so the read-out can name the curve after a rename. */
  label: string
}

/** Geometry handed to an overlay that needs to sit inside the plot. */
export interface GraphOverlayGeometry {
  scene: GraphScene
  /** Plot-local size in scene units; the overlay's coordinate space is 0..width. */
  width: number
  height: number
  /**
   * Board zoom. A pointer's client position must be divided by this to become a
   * plot-local pixel, because the whole card is scaled by a CSS transform and
   * `getBoundingClientRect` reports the scaled box.
   */
  scale: number
}

interface GraphCanvasProps {
  spec: GraphSpec
  /** The live card shares these exact calculations with its result strip and sidebar. */
  constructionOverlay?: ConstructionOverlay
  /** Card size in scene units. The SVG scales with the board, not with this. */
  width: number
  height: number
  /**
   * The box the SVG was actually measured at, in scene units.
   *
   * Fit needs this: the plot's shape decides whether the two axes can share a
   * scale, and `placement` is the outer card, not the drawing area. Reporting
   * it keeps one measurement instead of two that can disagree.
   */
  onSceneSize?: (size: { width: number; height: number }) => void
  /** False for a read-only viewer: no wheel zoom, no drag pan, no click-to-pin. */
  interactive: boolean
  /**
   * Whether the plot can be focused and inspected from the keyboard.
   *
   * Separate from `interactive` on purpose. Changing the *view* is a write and
   * needs `can_write`; reading a coordinate off a curve is not. A viewer who may
   * not pan is still entitled to ask "what is the value here?", and the only path
   * open to them is the keyboard — their card is `pointer-events: none`, so a
   * mouse cannot reach it at all. Defaults to `interactive`.
   */
  inspectable?: boolean
  onClassHover?: (point:InspectionPoint|null)=>void
  classHover?: InspectionPoint|null
  /** Board zoom, so a pointer delta in screen pixels maps back to scene units. */
  boardZoom: number
  /**
   * Called on every pointer/wheel step: local state only, no network.
   *
   * Splitting preview from commit is what lets the plot follow a drag smoothly
   * while the socket sees at most one write every `COMMIT_INTERVAL_MS`.
   */
  onViewPreview?: (view: GraphView) => void
  /** Called at most every 120 ms, plus once when the gesture ends. */
  onViewCommit?: (view: GraphView) => void
  /**
   * Drawn above the plot, clipped to it.
   *
   * A render prop rather than a node so the overlay receives the *measured*
   * geometry. Anything that projects between graph coordinates and pixels needs
   * the same plot box the curves were drawn into, and guessing it from the card's
   * `placement` was already the cause of one distortion bug.
   */
  overlay?: (geometry: GraphOverlayGeometry) => ReactNode
}

/** Server budget is 10 graph updates/s; 120 ms stays under it with headroom. */
const COMMIT_INTERVAL_MS = 120

/** Hit radius in screen pixels, converted to scene units at the current zoom. */
const HIT_TOLERANCE_PX = 14

/** Movement under this many screen pixels is a click, not a pan. */
const CLICK_SLOP_PX = 3

/**
 * The renderer.
 *
 * The scene is built by a pure function (`graph/scene.ts`) and this component
 * only maps primitives to SVG elements, so "does 1/x break at the axis" is
 * asserted in a unit test rather than inferred from a screenshot.
 *
 * The graph is drawn from the canonical spec every time. Nothing rendered is
 * cached across a spec change, which is why a parameter slider needs no special
 * path: the value changes, the sampler runs, the paths are rebuilt.
 *
 * Three interactions live here and nowhere else:
 *
 * - **Pan and zoom** write `view` through preview/commit, so a drag is one
 *   revision rather than forty.
 * - **Inspection** reads the drawn geometry without writing anything. A click
 *   pins a coordinate; the arrow keys do the same thing for a keyboard user.
 * - **Overlay** is a slot, not a concern: annotations sit above the plot and
 *   this component only guarantees they get the right geometry and are clipped.
 */
export function GraphCanvas({
  spec,
  constructionOverlay,
  width,
  height,
  onSceneSize,
  interactive,
  inspectable,
  onClassHover, classHover,
  boardZoom,
  onViewPreview,
  onViewCommit,
  overlay,
}: GraphCanvasProps) {
  // Reading a coordinate is not a write, so inspection survives a read-only card.
  const canInspect = inspectable ?? interactive
  const [hover, setHover] = useState<CurveHit | null>(null)
  const hoverSender=useRef(onClassHover)
  useEffect(()=>{if(!onClassHover)hoverSender.current?.(null);hoverSender.current=onClassHover},[onClassHover])
  useEffect(()=>()=>hoverSender.current?.(null),[spec.id,spec.definition,canInspect])
  const [pin, setPin] = useState<PinnedPoint | null>(null)
  const pinFor = (hit: CurveHit): PinnedPoint => {
    const curve = spec.definition.curves.find(curve => curve.id === hit.curveId)
    const variable = curve ? independentVariable(curve) : 'x'
    return { curveId: hit.curveId, independent: hit[variable], variable, label: hit.label }
  }
  const [keyboardCursor, setKeyboardCursor] = useState<{ x: number; y: number } | null>(null)

  /**
   * The scene must be built at the size the SVG is actually rendered at.
   *
   * It used to be built from `placement` minus a guessed chrome height, which did
   * not match the real box (480x284 assumed, 460x299 rendered). Because the SVG
   * stretches to its container (`preserveAspectRatio="none"`), that mismatch
   * squashed the plot horizontally and stretched it vertically — a line came out
   * at the wrong angle, which is what "the graph looks slanted" was.
   */
  const [box, setBox] = useState<{ width: number; height: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = rootRef.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => {
      const rect = element.getBoundingClientRect()
      const scale = boardZoom > 0 ? boardZoom : 1
      if (rect.width === 0 || rect.height === 0) return
      const next = { width: rect.width / scale, height: rect.height / scale }
      setBox((previous) =>
        previous &&
        Math.abs(previous.width - next.width) < 0.5 &&
        Math.abs(previous.height - next.height) < 0.5
          ? previous
          : next,
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [boardZoom])

  const sceneWidth = box?.width ?? width
  const sceneHeight = box?.height ?? height

  // Tell the card the box it is actually drawing into, so Fit can use the real
  // plot shape rather than the outer card size.
  useEffect(() => {
    if (!onSceneSize || !box) return
    onSceneSize({ width: box.width, height: box.height })
  }, [onSceneSize, box])

  const { definition, view } = spec
  // Only the current render can publish these results. Server acknowledgments
  // or board movement do not resample when the definition and view are reused.
  const sampled = useMemo(
    () => sampleGraph({ definition, view }, sceneWidth, sceneHeight),
    [definition, view, sceneWidth, sceneHeight],
  )

  const scene = useMemo(
    () => buildScene(spec, sampled, { width: sceneWidth, height: sceneHeight }, LIVE_PLOT_PALETTE, constructionOverlay),
    [spec, sampled, sceneWidth, sceneHeight, constructionOverlay],
  )

  const dragRef = useRef<{ x: number; y: number; view: GraphView; moved: boolean } | null>(null)
  const lastCommitRef = useRef(0)
  const trailingRef = useRef<number | null>(null)
  const pendingRef = useRef<GraphView | null>(null)

  const emitView = useCallback(
    (view: GraphView) => {
      const next = clampView(view)
      onViewPreview?.(next)
      if (!onViewCommit) return

      const now = Date.now()
      const elapsed = now - lastCommitRef.current
      pendingRef.current = next
      if (elapsed >= COMMIT_INTERVAL_MS) {
        lastCommitRef.current = now
        pendingRef.current = null
        onViewCommit(next)
        return
      }
      // Coalesce: the trailing call sends the newest view, not a stale one.
      if (trailingRef.current === null) {
        trailingRef.current = window.setTimeout(() => {
          trailingRef.current = null
          const pending = pendingRef.current
          if (!pending) return
          pendingRef.current = null
          lastCommitRef.current = Date.now()
          onViewCommit(pending)
        }, COMMIT_INTERVAL_MS - elapsed)
      }
    },
    [onViewPreview, onViewCommit],
  )

  const flushCommit = useCallback(() => {
    if (trailingRef.current !== null) {
      window.clearTimeout(trailingRef.current)
      trailingRef.current = null
    }
    const pending = pendingRef.current
    if (!pending || !onViewCommit) return
    pendingRef.current = null
    lastCommitRef.current = Date.now()
    onViewCommit(pending)
  }, [onViewCommit])

  useEffect(() => () => {
    if (trailingRef.current !== null) window.clearTimeout(trailingRef.current)
  }, [])

  useEffect(()=>{
    if(interactive)return
    if(trailingRef.current!==null)window.clearTimeout(trailingRef.current)
    trailingRef.current=null;pendingRef.current=null;dragRef.current=null
  },[interactive])
  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!interactive || !onViewPreview) return
    // Excalidraw zooms the board on wheel; a graph card that let the event
    // through would zoom the whole canvas while the teacher meant to zoom the
    // plot.
    event.preventDefault()
    event.stopPropagation()
    // A fixed range is the lesson's domain: the view is not the user's to move.
    if (viewRangeMode(spec.view) === 'fixed') return

    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    const fractionX = (event.clientX - rect.left) / rect.width
    const fractionY = (event.clientY - rect.top) / rect.height
    const anchorX = spec.view.xMin + fractionX * (spec.view.xMax - spec.view.xMin)
    const anchorY = spec.view.yMax - fractionY * (spec.view.yMax - spec.view.yMin)

    // Same conversion as the 3D scene: a mouse notch is one 12% step, a
    // trackpad gesture accumulates by the pixels it reports, and Firefox's
    // line/page delta modes are normalised rather than treated as pixels.
    const factor = wheelZoomFactor(event.deltaY, event.deltaMode, rect.height)
    const zoomAxis = (min: number, max: number, anchor: number) => ({
      min: anchor + (min - anchor) * factor,
      max: anchor + (max - anchor) * factor,
    })
    const x = zoomAxis(spec.view.xMin, spec.view.xMax, anchorX)
    const y = spec.view.lockAspect
      ? zoomAxis(spec.view.yMin, spec.view.yMax, anchorY)
      : { min: spec.view.yMin, max: spec.view.yMax }

    emitView({ ...spec.view, xMin: x.min, xMax: x.max, yMin: y.min, yMax: y.max })
  }

  /** Pointer position in scene units, relative to the SVG's top-left corner. */
  const toScenePoint = (event: { clientX: number; clientY: number }, element: HTMLElement) => {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    return {
      px: ((event.clientX - rect.left) / rect.width) * scene.width,
      py: ((event.clientY - rect.top) / rect.height) * scene.height,
    }
  }

  const hitAt = (px: number, py: number): CurveHit | null =>
    findNearestCurve({
      sampled,
      spec,
      plot: scene.plot,
      px,
      py,
      tolerance: sceneTolerance(HIT_TOLERANCE_PX, boardZoom),
    })

  /** Data coordinates → scene-space pixel position inside the SVG. */
  const toScenePixels = (x: number, y: number) => {
    const view = spec.view
    const xSpan = view.xMax - view.xMin
    const ySpan = view.yMax - view.yMin
    return {
      px: scene.plot.x + ((x - view.xMin) / xSpan) * scene.plot.width,
      py: scene.plot.y + ((view.yMax - y) / ySpan) * scene.plot.height,
    }
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    // Panning inside the plot must not reach Excalidraw, which would start a
    // selection rectangle behind the card.
    event.stopPropagation()
    event.preventDefault()
    setKeyboardCursor(null)
    onClassHover?.(null)
    if (!interactive || !onViewPreview) return
    // Fixed range: the pointer still pins and inspects, it just cannot pan.
    if (viewRangeMode(spec.view) !== 'fixed') {
      event.currentTarget.setPointerCapture(event.pointerId)
      dragRef.current = { x: event.clientX, y: event.clientY, view: spec.view, moved: false }
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (drag && onViewPreview) {
      const scale = boardZoom > 0 ? boardZoom : 1
      const dxScreen = event.clientX - drag.x
      const dyScreen = event.clientY - drag.y
      if (!drag.moved && Math.hypot(dxScreen, dyScreen) < CLICK_SLOP_PX) return
      drag.moved = true

      const rect = event.currentTarget.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return
      const dxPx = dxScreen / scale
      const dyPx = dyScreen / scale
      const xSpan = drag.view.xMax - drag.view.xMin
      const ySpan = drag.view.yMax - drag.view.yMin
      const dx = (dxPx / rect.width) * xSpan
      const dy = (dyPx / rect.height) * ySpan

      emitView({
        ...drag.view,
        xMin: drag.view.xMin - dx,
        xMax: drag.view.xMax - dx,
        yMin: drag.view.yMin + dy,
        yMax: drag.view.yMax + dy,
      })
      return
    }
    if (drag) return

    // Hover preview. Suppressed while a point is pinned: the pin is the answer,
    // and two badges competing for the same corner is noise.
    if (pin || !canInspect) {onClassHover?.(null);return}
    const point = toScenePoint(event, event.currentTarget)
    if (!point) return
    const next = hitAt(point.px, point.py)
    onClassHover?.(next?{kind:'curve',objectId:next.curveId,x:next.x,y:next.y}:null)
    setHover((previous) => {
      if (!previous && !next) return previous
      if (previous && next && previous.curveId === next.curveId && previous.x === next.x) {
        return previous
      }
      return next
    })
  }

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (drag?.moved) {
      flushCommit()
      return
    }
    // A click, not a drag: pin the coordinate under the pointer, or clear the pin
    // when there is no curve there. Blank paper must not produce a point.
    // Gated on inspection rather than on writing: pinning is local state, so a
    // viewer who cannot pan is still allowed to read a point off a curve.
    if (!canInspect) return
    const point = toScenePoint(event, event.currentTarget)
    if (!point) return
    const hit = hitAt(point.px, point.py)
    setHover(null)
    setPin(hit ? pinFor(hit) : null)
  }

  /**
   * The keyboard path to the same information.
   *
   * A mouse user hovers; a keyboard user moves a cursor in data space and the
   * identical hit test runs. Without this the read-out would be reachable only
   * with a pointer, which is exactly the accessibility gap the card's other
   * controls were already fixed for.
   */
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      setKeyboardCursor(null)
      setHover(null)
      setPin(null)
      return
    }
    const step = (value: number, delta: number) => value + delta
    const view = spec.view
    const stepX = (view.xMax - view.xMin) / 40
    const stepY = (view.yMax - view.yMin) / 40
    const start = keyboardCursor ?? {
      x: (view.xMin + view.xMax) / 2,
      y: (view.yMin + view.yMax) / 2,
    }
    let next: { x: number; y: number } | null = null
    if (event.key === 'ArrowLeft') next = { x: step(start.x, -stepX), y: start.y }
    else if (event.key === 'ArrowRight') next = { x: step(start.x, stepX), y: start.y }
    else if (event.key === 'ArrowUp') next = { x: start.x, y: step(start.y, stepY) }
    else if (event.key === 'ArrowDown') next = { x: start.x, y: step(start.y, -stepY) }
    else if (event.key === 'Enter' || event.key === ' ') {
      if (!hover) return
      event.preventDefault()
      setPin(pinFor(hover))
      return
    } else {
      return
    }

    event.preventDefault()
    setKeyboardCursor(next)
    const { px, py } = toScenePixels(next.x, next.y)
    setHover(hitAt(px, py))
  }

  const empty = !scene.hasContent
  const message = plotStatus(sampled, !empty)

  // The pin is resolved against the *current* geometry, so it moves with its
  // curve instead of staying where it was dropped.
  const pinnedCurve = pin && spec.definition.curves.find(curve => curve.id === pin.curveId)
  const candidate = pin && pinnedCurve && independentVariable(pinnedCurve) === pin.variable && !empty ? pointOnCurveAt(sampled, pin.curveId, pin.independent) : null
  const pinned = candidate && candidate.x >= spec.view.xMin && candidate.x <= spec.view.xMax && candidate.y >= spec.view.yMin && candidate.y <= spec.view.yMax
    ? candidate
    : null
  const pinnedPixels = pinned ? toScenePixels(pinned.x, pinned.y) : null

  return (
    <div
      ref={rootRef}
      className={`graph-canvas${interactive ? ' is-interactive' : ''}`}
      // A read-only card is `pointer-events: none` so the board stays usable
      // underneath it, but it can still take focus — which is how a viewer
      // inspects a coordinate without a pointer. Only a card that is being drawn
      // on, where the annotation layer owns the pointer and the keys, drops out of
      // the tab order.
      tabIndex={canInspect ? 0 : -1}
      aria-label={
        interactive
          ? 'Graph plot. Drag to pan, scroll to zoom, click a curve to pin its coordinates. Arrow keys move the inspection cursor, Enter pins, Escape clears.'
          : canInspect
            ? 'Graph plot. Click a curve to pin its coordinates. Arrow keys move the inspection cursor, Enter pins, Escape clears.'
            : 'Graph plot.'
      }
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => {
        if (!dragRef.current) setHover(null)
        onClassHover?.(null)
      }}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
      onLostPointerCapture={() => {
        if (dragRef.current) {
          dragRef.current = null
          flushCommit()
        }
      }}
      onKeyDown={handleKeyDown}
    >
      <svg
        className="graph-canvas-svg"
        viewBox={`0 0 ${scene.width} ${scene.height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={describeGraph(spec, empty)}
      >
        <rect x={0} y={0} width={scene.width} height={scene.height} fill="var(--plot-canvas)" />

        <defs>
          <clipPath id={`graph-clip-${spec.id}`}>
            <rect
              x={scene.plot.x}
              y={scene.plot.y}
              width={scene.plot.width}
              height={scene.plot.height}
            />
          </clipPath>
        </defs>

        {scene.grid.map((line, index) => (
          <line
            key={`g${index}`}
            x1={line.x1}
            y1={line.y1}
            x2={line.x2}
            y2={line.y2}
            stroke={line.stroke}
            strokeWidth={line.width}
          />
        ))}

        {scene.axes.map((line, index) => (
          <line
            key={`a${index}`}
            x1={line.x1}
            y1={line.y1}
            x2={line.x2}
            y2={line.y2}
            stroke={line.stroke}
            strokeWidth={line.width}
          />
        ))}

        {scene.ticks.map((tick, index) => (
          <text
            key={`t${index}`}
            x={tick.x}
            y={tick.y}
            textAnchor={tick.anchor}
            fontSize={tick.size}
            fill={tick.fill}
            fontFamily="system-ui, sans-serif"
          >
            {tick.text}
          </text>
        ))}

        <g clipPath={`url(#graph-clip-${spec.id})`}>
          {scene.regions.map((region, index) => (
            <path
              key={`r${index}`}
              d={region.d}
              fill={region.fill}
              fillOpacity={region.opacity}
              stroke={region.stroke}
              strokeOpacity={region.fill === 'none' ? 1 : region.opacity}
              strokeWidth={region.width}
              strokeDasharray={region.dash}
              strokeLinejoin="round"
              pointerEvents="none"
            />
          ))}
          {scene.paths.map((path, index) => (
            <path
              key={`p${index}`}
              d={path.d}
              fill="none"
              stroke={path.stroke}
              strokeWidth={path.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={path.dash}
            />
          ))}
          {scene.dots.map((dot, index) => (
            <circle
              key={`d${index}`}
              cx={dot.cx}
              cy={dot.cy}
              r={dot.r}
              fill={dot.fill}
              stroke="var(--plot-dot-ring)"
              strokeWidth={1.5}
              pointerEvents="none"
            />
          ))}
        </g>

        {scene.labels.map((label, index) => (
          <text
            key={`l${index}`}
            x={label.x}
            y={label.y}
            textAnchor={label.anchor}
            fontSize={label.size}
            fill={label.fill}
            fontFamily="system-ui, sans-serif"
            pointerEvents="none"
            className="graph-construction-label"
          >
            {label.text}
          </text>
        ))}

        {keyboardCursor ? (
          <KeyboardCursor
            point={toScenePixels(keyboardCursor.x, keyboardCursor.y)}
            plot={scene.plot}
          />
        ) : null}

        {!pin && hover ? (
          <ProbeMarker
            px={hover.px}
            py={hover.py}
            label={formatHit(hover)}
            plot={scene.plot}
            muted
          />
        ) : null}

        {classHover?.kind==='curve' && spec.definition.curves.some(c=>c.id===classHover.objectId&&c.visible)
          && classHover.x>=view.xMin&&classHover.x<=view.xMax&&classHover.y>=view.yMin&&classHover.y<=view.yMax ? (
          <g data-class-inspection="curve" pointerEvents="none">
            <ProbeMarker {...toScenePixels(classHover.x,classHover.y)}
              label={`Host · (${Number(classHover.x.toPrecision(5))}, ${Number(classHover.y.toPrecision(5))})`} plot={scene.plot} />
          </g>
        ):null}
        {pinnedPixels && pinned ? (
          <ProbeMarker
            px={pinnedPixels.px}
            py={pinnedPixels.py}
            label={formatHit(pinned)}
            plot={scene.plot}
          />
        ) : null}
      </svg>

      {/*
        The coordinate read-out, as DOM rather than SVG text.
        It has to be reachable: a pinned value announced only inside an
        `aria-hidden` SVG group is invisible to a screen reader, and the clear
        action needs to be a real button, not a hit region.
      */}
      {pin ? (
        <div className="graph-pin-readout">
          <span className="graph-pin-curve">{pin.label}</span>
          {pinned ? (
            <span aria-hidden="true">≈ <span className="graph-pin-value">{formatHit(pinned)}</span></span>
          ) : <span>Point unavailable</span>}
          <button
            type="button"
            className="graph-pin-clear"
            aria-label="Clear pinned point"
            title="Clear pinned point"
            onClick={() => setPin(null)}
          >
            ✕
          </button>
          <span className="sr-only" role="status">
            {pinned ? `Approximate. ${describeHit({ ...pinned, label: pin.label })}` : 'Pinned point unavailable in this view.'}
          </span>
        </div>
      ) : null}

      {overlay ? (
        <div
          className="graph-overlay-host"
          style={{
            left: `${scene.plot.x}px`,
            top: `${scene.plot.y}px`,
            width: `${scene.plot.width}px`,
            height: `${scene.plot.height}px`,
          }}
        >
          {overlay({
            scene,
            width: scene.plot.width,
            height: scene.plot.height,
            scale: boardZoom > 0 ? boardZoom : 1,
          })}
        </div>
      ) : null}

      {message ? <p className="graph-canvas-empty" role="status">{message}</p> : null}
    </div>
  )
}

/** The dashed vertical, dot and coordinate badge shared by hover and pin. */
function ProbeMarker({
  px,
  py,
  label,
  plot,
  muted = false,
}: {
  px: number
  py: number
  label: string
  plot: GraphScene['plot']
  muted?: boolean
}) {
  const width = Math.max(72, label.length * 6.2 + 12)
  const badgeX = Math.min(Math.max(px + 8, plot.x), plot.x + plot.width - width)
  const badgeY = Math.min(Math.max(py - 22, plot.y), plot.y + plot.height - 20)

  return (
    <g className={muted ? 'graph-probe is-muted' : 'graph-probe'} aria-hidden="true">
      <line
        x1={px}
        y1={plot.y}
        x2={px}
        y2={plot.y + plot.height}
        stroke="var(--plot-preview)"
        strokeWidth={0.75}
        strokeDasharray="3 3"
      />
      <circle
        cx={px}
        cy={py}
        r={muted ? 3.2 : 4}
        fill={muted ? 'var(--accent)' : 'var(--accent-ink)'}
        fillOpacity={muted ? 0.55 : 1}
        stroke="var(--plot-dot-ring)"
        strokeWidth={muted ? 1.2 : 1.6}
      />
      <rect x={badgeX} y={badgeY} width={width} height={18} rx={4} fill="rgba(15, 23, 42, 0.88)" />
      <text
        x={badgeX + 6}
        y={badgeY + 12.5}
        fill="#f8fafc"
        fontSize={10}
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
      >
        {label}
      </text>
    </g>
  )
}

/** Where the keyboard inspection cursor is, so the arrow keys are not invisible. */
function KeyboardCursor({
  point,
  plot,
}: {
  point: { px: number; py: number }
  plot: GraphScene['plot']
}) {
  if (point.px < plot.x || point.px > plot.x + plot.width) return null
  if (point.py < plot.y || point.py > plot.y + plot.height) return null
  return (
    <g className="graph-inspect-cursor" aria-hidden="true">
      <line
        x1={point.px - 6}
        y1={point.py}
        x2={point.px + 6}
        y2={point.py}
        stroke="var(--accent)"
        strokeWidth={1}
      />
      <line
        x1={point.px}
        y1={point.py - 6}
        x2={point.px}
        y2={point.py + 6}
        stroke="var(--accent)"
        strokeWidth={1}
      />
    </g>
  )
}

function describeGraph(spec: GraphSpec, empty: boolean): string {
  const curves = spec.definition.curves.filter((curve) => curve.visible)
  const names = curves.map((curve) => curveDisplayName(curve))
  const window = `x from ${spec.view.xMin} to ${spec.view.xMax}${curves.some(curve => independentVariable(curve) === 'y') ? `, y from ${spec.view.yMin} to ${spec.view.yMax}` : ''}`
  if (empty) return `Graph with no visible points, ${window}.`
  if (names.length === 0) return `Graph with no visible functions, ${window}.`
  return `Graph of ${names.join(', ')}, ${window}.`
}
