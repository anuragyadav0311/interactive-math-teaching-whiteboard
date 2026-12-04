import { useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { summariseGraph } from '../../graph/spec.ts'
import type { GraphParameter, GraphSpec, GraphView } from '../../types/graph.ts'
import { GraphCanvas } from './GraphCanvas.tsx'

interface GraphCardProps {
  spec: GraphSpec
  selected: boolean
  canWrite: boolean
  /** Board zoom, so screen deltas map back to scene units. */
  zoom: number
  onSelect: (id: string) => void
  onEdit: (id: string) => void
  onDelete: (id: string) => void
  onResetView: (id: string) => void
  onPreviewPlacement: (id: string, placement: Partial<GraphSpec['placement']>) => void
  onCommitPlacement: (id: string, placement: Partial<GraphSpec['placement']>) => void
  onPreviewView: (id: string, view: GraphView) => void
  onCommitView: (id: string, view: GraphView) => void
  onPreviewParameter: (id: string, name: string, value: number) => void
  onCommitParameter: (id: string, name: string, value: number) => void
}

const MIN_WIDTH = 240
const MIN_HEIGHT = 180
const MAX_SIZE = 4000

interface DragState {
  mode: 'move' | 'resize'
  startClientX: number
  startClientY: number
  originX: number
  originY: number
  originWidth: number
  originHeight: number
  last: { x: number; y: number; width: number; height: number }
}

function clampSize(value: number, minimum: number): number {
  return Math.round(Math.max(minimum, Math.min(MAX_SIZE, value)))
}

/**
 * One graph on the board.
 *
 * The card is chrome around `GraphCanvas`: a header that doubles as the move
 * handle, the plot, a legend, and — only for a writer — parameter sliders and a
 * resize corner. Nothing here knows how a curve is drawn; it hands the spec down
 * and takes edits back up.
 */
export function GraphCard({
  spec,
  selected,
  canWrite,
  zoom,
  onSelect,
  onEdit,
  onDelete,
  onResetView,
  onPreviewPlacement,
  onCommitPlacement,
  onPreviewView,
  onCommitView,
  onPreviewParameter,
  onCommitParameter,
}: GraphCardProps) {
  const dragRef = useRef<DragState | null>(null)
  const summary = summariseGraph(spec)
  const parameters = spec.definition.parameters

  const startDrag = (event: ReactPointerEvent<HTMLElement>, mode: DragState['mode']) => {
    if (!canWrite || event.button !== 0) return
    // The board must not start a selection rectangle behind the card.
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      mode,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: spec.placement.x,
      originY: spec.placement.y,
      originWidth: spec.placement.width,
      originHeight: spec.placement.height,
      last: {
        x: spec.placement.x,
        y: spec.placement.y,
        width: spec.placement.width,
        height: spec.placement.height,
      },
    }
    onSelect(spec.id)
  }

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const scale = zoom > 0 ? zoom : 1
    const dx = (event.clientX - drag.startClientX) / scale
    const dy = (event.clientY - drag.startClientY) / scale

    const next =
      drag.mode === 'move'
        ? {
            ...drag.last,
            x: Math.round(drag.originX + dx),
            y: Math.round(drag.originY + dy),
          }
        : {
            ...drag.last,
            width: clampSize(drag.originWidth + dx, MIN_WIDTH),
            height: clampSize(drag.originHeight + dy, MIN_HEIGHT),
          }

    if (
      next.x === drag.last.x &&
      next.y === drag.last.y &&
      next.width === drag.last.width &&
      next.height === drag.last.height
    ) {
      return
    }
    drag.last = next
    onPreviewPlacement(spec.id, next)
  }

  const finishDrag = () => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    onCommitPlacement(spec.id, drag.last)
  }

  const nudge = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!canWrite) return
    const step = event.shiftKey ? 24 : 8
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -step
    else if (event.key === 'ArrowRight') dx = step
    else if (event.key === 'ArrowUp') dy = -step
    else if (event.key === 'ArrowDown') dy = step
    else return
    event.preventDefault()
    const placement = {
      x: Math.round(spec.placement.x + dx),
      y: Math.round(spec.placement.y + dy),
    }
    onPreviewPlacement(spec.id, placement)
    onCommitPlacement(spec.id, placement)
  }

  const handleViewPreview = (view: GraphView) => onPreviewView(spec.id, view)
  const handleViewCommit = (view: GraphView) => onCommitView(spec.id, view)

  return (
    <article
      className={[
        'graph-card',
        selected ? 'is-selected' : '',
        canWrite ? 'is-editable' : 'is-readonly',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        width: `${spec.placement.width}px`,
        height: `${spec.placement.height}px`,
        transform: `scale(${zoom})`,
        transformOrigin: 'top left',
        zIndex: spec.placement.zIndex,
      }}
      aria-label={`Graph: ${summary}`}
      data-graph-id={spec.id}
      onPointerDown={(event) => {
        // Selecting is a card action, not a board action.
        event.stopPropagation()
        onSelect(spec.id)
      }}
    >
      <header className="graph-card-header">
        <button
          type="button"
          className="graph-drag-handle"
          aria-label={`Move graph ${summary}. Use arrow keys to nudge.`}
          title={canWrite ? 'Drag to move, or use arrow keys' : 'Move unavailable'}
          disabled={!canWrite}
          onPointerDown={(event) => startDrag(event, 'move')}
          onPointerMove={moveDrag}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onKeyDown={nudge}
        >
          <span aria-hidden="true">⠿</span>
          <span className="graph-card-summary">{summary}</span>
        </button>

        {canWrite ? (
          <div className="graph-card-actions">
            <button
              type="button"
              className="graph-mini-btn"
              title="Reset the view"
              aria-label="Reset graph view"
              onClick={() => onResetView(spec.id)}
            >
              Reset
            </button>
            <button
              type="button"
              className="graph-mini-btn"
              title="Edit graph"
              aria-label="Edit graph"
              onClick={() => onEdit(spec.id)}
            >
              Edit
            </button>
            <button
              type="button"
              className="graph-mini-btn is-danger"
              title="Delete graph"
              aria-label="Delete graph"
              onClick={() => onDelete(spec.id)}
            >
              ✕
            </button>
          </div>
        ) : null}
      </header>

      <div className="graph-card-body">
        <GraphCanvas
          spec={spec}
          width={spec.placement.width}
          height={spec.placement.height - (parameters.length > 0 && canWrite ? 96 : 76)}
          interactive={canWrite}
          boardZoom={zoom}
          onViewPreview={canWrite ? handleViewPreview : undefined}
          onViewCommit={canWrite ? handleViewCommit : undefined}
        />
      </div>

      {spec.view.showLegend && spec.definition.curves.length > 0 ? (
        <ul className="graph-legend" aria-label="Plotted functions">
          {spec.definition.curves
            .filter((curve) => curve.visible)
            .map((curve) => (
              <li key={curve.id} className="graph-legend-item">
                <span
                  className="graph-legend-swatch"
                  style={{
                    backgroundColor: curve.style.color,
                    opacity: curve.style.dash === 'solid' ? 1 : 0.65,
                  }}
                  aria-hidden="true"
                />
                {curve.label?.trim() || `y = ${curve.expression}`}
              </li>
            ))}
        </ul>
      ) : null}

      {canWrite && parameters.length > 0 ? (
        <div className="graph-parameters" role="group" aria-label="Graph parameters">
          {parameters.map((parameter) => (
            <ParameterControl
              key={parameter.name}
              parameter={parameter}
              onChange={(value) => onPreviewParameter(spec.id, parameter.name, value)}
              onCommit={(value) => onCommitParameter(spec.id, parameter.name, value)}
            />
          ))}
        </div>
      ) : null}

      {canWrite ? (
        <button
          type="button"
          className="graph-resize-handle"
          aria-label="Resize graph. Use arrow keys with Shift to resize."
          title="Drag to resize"
          onPointerDown={(event) => startDrag(event, 'resize')}
          onPointerMove={moveDrag}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
        />
      ) : null}
    </article>
  )
}

interface ParameterControlProps {
  parameter: GraphParameter
  onChange: (value: number) => void
  onCommit: (value: number) => void
}

/**
 * A slider only when the spec defines a range.
 *
 * M7.4 forbids inventing a range: if `min`/`max` are absent the control is a
 * number input, so a teacher is never handed a made-up domain that would
 * silently clamp their parameter.
 */
function ParameterControl({ parameter, onChange, onCommit }: ParameterControlProps) {
  const hasRange =
    typeof parameter.min === 'number' &&
    typeof parameter.max === 'number' &&
    parameter.min < parameter.max
  const step = parameter.step && parameter.step > 0 ? parameter.step : hasRange ? (parameter.max! - parameter.min!) / 100 : 0.1
  const inputId = `param-${parameter.name}`

  if (!hasRange) {
    return (
      <label className="graph-parameter" htmlFor={inputId}>
        <span className="graph-parameter-name">{parameter.name}</span>
        <input
          id={inputId}
          className="graph-parameter-number"
          type="number"
          step={step}
          value={Number.isFinite(parameter.value) ? parameter.value : 0}
          onChange={(event) => {
            const value = Number(event.target.value)
            if (Number.isFinite(value)) onCommit(value)
          }}
        />
      </label>
    )
  }

  return (
    <label className="graph-parameter" htmlFor={inputId}>
      <span className="graph-parameter-name">{parameter.name}</span>
      <input
        id={inputId}
        className="graph-parameter-slider"
        type="range"
        min={parameter.min}
        max={parameter.max}
        step={step}
        value={Math.min(parameter.max!, Math.max(parameter.min!, parameter.value))}
        // `input` for live feedback while dragging, `change` for the write that
        // is committed, so a drag is one revision rather than forty.
        onInput={(event) => onChange(Number((event.target as HTMLInputElement).value))}
        onChange={(event) => onCommit(Number(event.target.value))}
        aria-valuetext={`${parameter.name} = ${parameter.value}`}
      />
      <output className="graph-parameter-value" htmlFor={inputId}>
        {Number(parameter.value.toFixed(4))}
      </output>
    </label>
  )
}
