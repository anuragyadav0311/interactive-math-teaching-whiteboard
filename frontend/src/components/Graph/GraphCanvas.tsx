import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { buildScene } from '../../graph/scene.ts'
import { sampleGraph } from '../../graph/sampler.ts'
import { clampView } from '../../graph/spec.ts'
import type { GraphSpec, GraphView } from '../../types/graph.ts'

interface GraphCanvasProps {
  spec: GraphSpec
  /** Card size in scene units. The SVG scales with the board, not with this. */
  width: number
  height: number
  /** False for a read-only viewer: no wheel zoom, no drag pan. */
  interactive: boolean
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
}

/** Server budget is 10 graph updates/s; 120 ms stays under it with headroom. */
const COMMIT_INTERVAL_MS = 120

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
 */
export function GraphCanvas({
  spec,
  width,
  height,
  interactive,
  boardZoom,
  onViewPreview,
  onViewCommit,
}: GraphCanvasProps) {
  const sampled = useMemo(
    () => sampleGraph(spec, width),
    // Re-sample when the mathematics or the window changes. `spec` identity
    // changes on every edit, which is exactly the trigger we want.
    [spec, width],
  )

  const scene = useMemo(
    () => buildScene(spec, sampled, { width, height }),
    [spec, sampled, width, height],
  )

  const dragRef = useRef<{ x: number; y: number; view: GraphView } | null>(null)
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

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!interactive || !onViewPreview) return
    // Excalidraw zooms the board on wheel; a graph card that let the event
    // through would zoom the whole canvas while the teacher meant to zoom the
    // plot.
    event.preventDefault()
    event.stopPropagation()

    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    const fractionX = (event.clientX - rect.left) / rect.width
    const fractionY = (event.clientY - rect.top) / rect.height
    const anchorX = spec.view.xMin + fractionX * (spec.view.xMax - spec.view.xMin)
    const anchorY = spec.view.yMax - fractionY * (spec.view.yMax - spec.view.yMin)

    const factor = event.deltaY > 0 ? 1.12 : 1 / 1.12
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

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || !onViewPreview || event.button !== 0) return
    // Panning inside the plot must not reach Excalidraw, which would start a
    // selection rectangle behind the card.
    event.stopPropagation()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { x: event.clientX, y: event.clientY, view: spec.view }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || !onViewPreview) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return

    const scale = boardZoom > 0 ? boardZoom : 1
    const dxPx = (event.clientX - drag.x) / scale
    const dyPx = (event.clientY - drag.y) / scale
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
  }

  const finishPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return
    dragRef.current = null
    flushCommit()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const curveErrors = sampled.curves.filter((curve) => curve.error)
  const empty = !scene.hasContent

  return (
    <div
      className={`graph-canvas${interactive ? ' is-interactive' : ''}`}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPan}
      onPointerCancel={finishPan}
      onLostPointerCapture={finishPan}
    >
      <svg
        className="graph-canvas-svg"
        viewBox={`0 0 ${scene.width} ${scene.height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={describeGraph(spec, empty)}
      >
        <rect x={0} y={0} width={scene.width} height={scene.height} fill="#ffffff" />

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
        </g>
      </svg>

      {empty ? (
        <p className="graph-canvas-empty" role="status">
          {curveErrors.length > 0
            ? 'This graph cannot be drawn: check the expression.'
            : 'No visible points in this window.'}
        </p>
      ) : null}
    </div>
  )
}

function describeGraph(spec: GraphSpec, empty: boolean): string {
  const curves = spec.definition.curves.filter((curve) => curve.visible)
  const names = curves.map((curve) => curve.label?.trim() || `y = ${curve.expression}`)
  const window = `x from ${spec.view.xMin} to ${spec.view.xMax}`
  if (empty) return `Graph with no visible points, ${window}.`
  if (names.length === 0) return `Graph with no visible functions, ${window}.`
  return `Graph of ${names.join(', ')}, ${window}.`
}
