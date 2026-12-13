/**
 * The Math tools menu for one 2D graph (M8.U5.1).
 *
 * The panel edits `definition.constructions`; it never touches the shared
 * drawing toolbar (M8.U4 owns that) and never draws anything itself. Every
 * change is previewed immediately and committed through the same graph write
 * path as a parameter slider, so it syncs, persists and undoes like any other
 * graph edit.
 */

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { GraphConstruction, GraphConstructionKind, GraphSpec } from '../../types/graph.ts'
import {
  CONSTRUCTION_LABELS,
  buildConstructionOverlay,
  constructionColor,
  constructionsOf,
  createConstruction,
} from '../../graph/constructions.ts'

const BOUNDED_KINDS: readonly GraphConstructionKind[] = [
  'integral',
  'area-between',
  'inequality',
  'riemann',
  'intersections',
]

const ADD_ORDER: readonly GraphConstructionKind[] = [
  'integral',
  'area-between',
  'inequality',
  'tangent',
  'riemann',
  'intersections',
  'derivative',
]

export interface GraphMathToolsProps {
  spec: GraphSpec
  open: boolean
  selectedId: string | null
  onSelect: (id: string | null) => void
  onPreview: (constructions: GraphConstruction[]) => void
  onCommit: (constructions: GraphConstruction[]) => void
  onClose: () => void
  /** Rendered in the docked inspector, where it flows under the tabs. */
  docked?: boolean
}

function usesBounds(construction: GraphConstruction): construction is GraphConstruction & { from: number; to: number } {
  return BOUNDED_KINDS.includes(construction.kind)
}

function NumberField({
  label,
  value,
  onPreview,
  onCommit,
}: {
  label: string
  value: number
  onPreview: (value: number) => void
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  const [lastValue, setLastValue] = useState(value)
  if (lastValue !== value) {
    // Sync the draft when the committed value changes underneath the editor
    // (undo, another client's edit) without a cascading effect render.
    setLastValue(value)
    setDraft(String(value))
  }
  const parse = (text: string): number | null => {
    const parsed = Number(text)
    return Number.isFinite(parsed) ? parsed : null
  }
  return (
    <label className="graph-math-field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          const parsed = parse(event.target.value)
          if (parsed !== null) onPreview(parsed)
        }}
        onBlur={() => {
          const parsed = parse(draft)
          if (parsed !== null) onCommit(parsed)
          else setDraft(String(value))
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}

export function GraphMathTools({
  spec,
  open,
  selectedId,
  onSelect,
  onPreview,
  onCommit,
  onClose,
  docked = false,
}: GraphMathToolsProps) {
  const constructions = constructionsOf(spec)
  const readouts = buildConstructionOverlay(spec).readouts
  const selected = constructions.find((construction) => construction.id === selectedId) ?? null
  const curves = spec.definition.curves

  if (!open) return null

  const replace = (next: GraphConstruction[]): void => onPreview(next)
  const commit = (next: GraphConstruction[]): void => onCommit(next)
  const patch = (changes: Partial<GraphConstruction>): GraphConstruction[] =>
    constructions.map((construction) =>
      construction.id === selectedId ? ({ ...construction, ...changes } as GraphConstruction) : construction,
    )

  const needsSecondCurve =
    selected !== null
    && (selected.kind === 'area-between'
      || selected.kind === 'intersections'
      || (selected.kind === 'inequality' && selected.relation === 'between'))

  return (
    <section
      className={`graph-math-tools${docked ? ' is-docked' : ''}`}
      aria-label="Math tools"
      data-graph-math={spec.id}
    >
      {docked ? null : (
        <header className="graph-math-header">
          <h3>Math tools</h3>
          <button
            type="button"
            className="graph-mini-btn"
            aria-label="Close math tools"
            onClick={onClose}
          >
            ✕
          </button>
        </header>
      )}

      <div className="graph-math-add" role="group" aria-label="Add a construction">
        {ADD_ORDER.map((kind) => {
          const draft = createConstruction(kind, spec)
          const disabled = draft === null
          return (
            <button
              key={kind}
              type="button"
              className="graph-mini-btn"
              data-add-construction={kind}
              disabled={disabled}
              title={
                disabled
                  ? `${CONSTRUCTION_LABELS[kind]} needs another visible curve`
                  : `Add ${CONSTRUCTION_LABELS[kind].toLowerCase()}`
              }
              onClick={() => {
                if (!draft) return
                commit([...constructions, draft])
                onSelect(draft.id)
              }}
            >
              + {CONSTRUCTION_LABELS[kind]}
            </button>
          )
        })}
      </div>

      {constructions.length === 0 ? (
        <p className="graph-math-empty">
          Shade an integral, measure between curves, or place a tangent. Constructions follow the
          curves when they change.
        </p>
      ) : (
        <ul className="graph-math-list" aria-label="Constructions on this graph">
          {constructions.map((construction) => {
            const readout = readouts.find((item) => item.id === construction.id)
            return (
              <li
                key={construction.id}
                className={`graph-math-item${construction.id === selectedId ? ' is-selected' : ''}`}
                data-construction-id={construction.id}
              >
                <button
                  type="button"
                  className="graph-math-item-name"
                  onClick={() => onSelect(construction.id === selectedId ? null : construction.id)}
                  aria-expanded={construction.id === selectedId}
                >
                  <span
                    className="graph-math-swatch"
                    style={{ backgroundColor: constructionColor(construction) }}
                    aria-hidden="true"
                  />
                  {CONSTRUCTION_LABELS[construction.kind]}
                </button>
                <button
                  type="button"
                  className="graph-mini-btn"
                  aria-label={`${construction.visible ? 'Hide' : 'Show'} ${CONSTRUCTION_LABELS[construction.kind]}`}
                  onClick={() => commit(patchFor(construction.id, constructions, { visible: !construction.visible }))}
                >
                  {construction.visible ? 'Hide' : 'Show'}
                </button>
                <button
                  type="button"
                  className="graph-mini-btn is-danger"
                  aria-label={`Delete ${CONSTRUCTION_LABELS[construction.kind]}`}
                  onClick={() => {
                    commit(constructions.filter((item) => item.id !== construction.id))
                    if (construction.id === selectedId) onSelect(null)
                  }}
                >
                  ✕
                </button>
                {construction.visible && readout ? (
                  <p className={`graph-math-readout is-${readout.tone}`} data-readout={construction.id}>
                    {readout.text}
                    {readout.detail ? <span className="graph-math-detail">{readout.detail}</span> : null}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      {selected ? (
        <div className="graph-math-editor" aria-label={`Edit ${CONSTRUCTION_LABELS[selected.kind]}`}>
          <label className="graph-math-field">
            <span>{needsSecondCurve ? 'First curve' : 'Curve'}</span>
            <select
              value={selected.curveId}
              onChange={(event) => commit(patch({ curveId: event.target.value }))}
            >
              {curves.map((curve) => (
                <option key={curve.id} value={curve.id}>
                  {curve.label?.trim() || `y = ${curve.expression}`}
                </option>
              ))}
            </select>
          </label>

          {needsSecondCurve ? (
            <label className="graph-math-field">
              <span>Second curve</span>
              <select
                value={'compareCurveId' in selected ? selected.compareCurveId ?? '' : ''}
                onChange={(event) => commit(patch({ compareCurveId: event.target.value }))}
              >
                {curves
                  .filter((curve) => curve.id !== selected.curveId)
                  .map((curve) => (
                    <option key={curve.id} value={curve.id}>
                      {curve.label?.trim() || `y = ${curve.expression}`}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}

          {usesBounds(selected) ? (
            <div className="graph-math-bounds">
              <NumberField
                label="From"
                value={selected.from}
                onPreview={(value) => replace(patch({ from: value }))}
                onCommit={(value) => commit(patch({ from: value }))}
              />
              <NumberField
                label="To"
                value={selected.to}
                onPreview={(value) => replace(patch({ to: value }))}
                onCommit={(value) => commit(patch({ to: value }))}
              />
              <span className="graph-math-hint">Drag the dashed handles on the plot.</span>
            </div>
          ) : null}

          {selected.kind === 'integral' || selected.kind === 'area-between' ? (
            <label className="graph-math-field is-inline">
              <input
                type="checkbox"
                checked={selected.showValue}
                onChange={(event) => commit(patch({ showValue: event.target.checked }))}
              />
              <span>Show the value on the plot</span>
            </label>
          ) : null}

          {selected.kind === 'riemann' ? (
            <>
              <label className="graph-math-field">
                <span>Method</span>
                <select
                  value={selected.method}
                  onChange={(event) =>
                    commit(patch({ method: event.target.value as 'left' | 'right' | 'midpoint' }))
                  }
                >
                  <option value="left">Left</option>
                  <option value="right">Right</option>
                  <option value="midpoint">Midpoint</option>
                </select>
              </label>
              <NumberField
                label="Rectangles"
                value={selected.count}
                onPreview={(value) => replace(patch({ count: Math.round(value) }))}
                onCommit={(value) => commit(patch({ count: Math.round(value) }))}
              />
            </>
          ) : null}

          {selected.kind === 'inequality' ? (
            <label className="graph-math-field">
              <span>Region</span>
              <select
                value={selected.relation}
                onChange={(event) =>
                  commit(
                    patch({
                      relation: event.target.value as 'above' | 'below' | 'between',
                      ...(event.target.value === 'between' && !selected.compareCurveId
                        ? { compareCurveId: curves.find((curve) => curve.id !== selected.curveId)?.id }
                        : {}),
                    }),
                  )
                }
              >
                <option value="below">y ≤ f(x)</option>
                <option value="above">y ≥ f(x)</option>
                <option value="between">Between both curves</option>
              </select>
            </label>
          ) : null}

          {selected.kind === 'tangent' ? (
            <>
              <label className="graph-math-field">
                <span>Line</span>
                <select
                  value={selected.mode}
                  onChange={(event) => {
                    const mode = event.target.value as 'tangent' | 'secant'
                    const other = curves.length > 1 ? spec.view.xMin + (spec.view.xMax - spec.view.xMin) * 0.6 : null
                    commit(
                      patch(
                        mode === 'secant'
                          ? { mode, at2: selected.at2 ?? other ?? selected.at + 1 }
                          : { mode, at2: undefined },
                      ),
                    )
                  }}
                >
                  <option value="tangent">Tangent</option>
                  <option value="secant">Secant</option>
                </select>
              </label>
              <NumberField
                label={selected.mode === 'secant' ? 'First x' : 'At x'}
                value={selected.at}
                onPreview={(value) => replace(patch({ at: value }))}
                onCommit={(value) => commit(patch({ at: value }))}
              />
              {selected.mode === 'secant' ? (
                <NumberField
                  label="Second x"
                  value={selected.at2 ?? selected.at + 1}
                  onPreview={(value) => replace(patch({ at2: value }))}
                  onCommit={(value) => commit(patch({ at2: value }))}
                />
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function patchFor(
  id: string,
  constructions: GraphConstruction[],
  changes: Partial<GraphConstruction>,
): GraphConstruction[] {
  return constructions.map((construction) =>
    construction.id === id ? ({ ...construction, ...changes } as GraphConstruction) : construction,
  )
}

/** Read-only readouts for a viewer, and under the plot for a writer. */
export function GraphConstructionReadouts({ spec }: { spec: GraphSpec }) {
  const readouts = buildConstructionOverlay(spec).readouts
  if (readouts.length === 0) return null
  return (
    <ul className="graph-construction-readouts" aria-label="Mathematical constructions">
      {readouts.map((readout) => (
        <li key={readout.id} className={`is-${readout.tone}`} data-construction-readout={readout.id}>
          {readout.text}
        </li>
      ))}
    </ul>
  )
}

/**
 * Draggable bounds for the selected bounded construction.
 *
 * Dragging previews through `onPreview` (the local spec only) and commits on
 * release, so a drag never floods the socket with revisions.
 */
export function GraphBoundsHandles({
  spec,
  constructionId,
  width,
  height,
  scale,
  canWrite,
  onPreview,
  onCommit,
}: {
  spec: GraphSpec
  constructionId: string | null
  width: number
  height: number
  scale: number
  canWrite: boolean
  onPreview: (constructions: GraphConstruction[]) => void
  onCommit: (constructions: GraphConstruction[]) => void
}) {
  const dragRef = useRef<'from' | 'to' | null>(null)
  const construction = constructionsOf(spec).find((item) => item.id === constructionId) ?? null
  if (!canWrite || !construction || !usesBounds(construction)) return null
  const view = spec.view
  const span = view.xMax - view.xMin
  const toPx = (x: number) => ((x - view.xMin) / span) * width
  const toData = (px: number) => view.xMin + (px / width) * span
  const constructions = constructionsOf(spec)

  const apply = (side: 'from' | 'to', px: number, commit: boolean) => {
    const raw = toData(px)
    const minimumGap = span * 0.001
    const nextFrom = side === 'from'
      ? Math.min(raw, construction.to - minimumGap)
      : construction.from
    const nextTo = side === 'to'
      ? Math.max(raw, construction.from + minimumGap)
      : construction.to
    const next = patchFor(construction.id, constructions, { from: nextFrom, to: nextTo })
    if (commit) onCommit(next)
    else onPreview(next)
  }

  const start = (event: ReactPointerEvent<SVGRectElement>, side: 'from' | 'to') => {
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = side
  }
  const move = (event: ReactPointerEvent<SVGRectElement>) => {
    if (!dragRef.current) return
    const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect()
    if (!rect) return
    apply(dragRef.current, (event.clientX - rect.left) / (scale > 0 ? scale : 1), false)
  }
  const end = (event: ReactPointerEvent<SVGRectElement>) => {
    if (!dragRef.current) return
    const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect()
    if (rect) apply(dragRef.current, (event.clientX - rect.left) / (scale > 0 ? scale : 1), true)
    dragRef.current = null
  }

  const left = Math.max(0, Math.min(width, toPx(construction.from)))
  const right = Math.max(0, Math.min(width, toPx(construction.to)))

  return (
    <svg
      className="graph-bounds-overlay"
      width={width}
      height={height}
      aria-hidden="true"
      data-bounds-for={construction.id}
    >
      <line x1={left} y1={0} x2={left} y2={height} className="graph-bounds-line" />
      <line x1={right} y1={0} x2={right} y2={height} className="graph-bounds-line" />
      <rect
        x={left - 8}
        y={height / 2 - 18}
        width={16}
        height={36}
        rx={4}
        className="graph-bounds-handle"
        onPointerDown={(event) => start(event, 'from')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <rect
        x={right - 8}
        y={height / 2 - 18}
        width={16}
        height={36}
        rx={4}
        className="graph-bounds-handle"
        onPointerDown={(event) => start(event, 'to')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
    </svg>
  )
}
