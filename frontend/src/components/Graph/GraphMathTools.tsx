import { curveDisplayName, independentVariable } from '../../graph/orientation.ts'
/**
 * The Math tools menu for one 2D graph (M8.U5.1).
 *
 * The panel edits `definition.constructions`; it never touches the shared
 * drawing toolbar (M8.U4 owns that) and never draws anything itself. Every
 * change is previewed immediately and committed through the same graph write
 * path as a parameter slider, so it syncs, persists and undoes like any other
 * graph edit.
 */

import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { GRAPH_LIMITS } from '../../graph/limits.ts'
import { Icon } from '../ui/Icon.tsx'
import { ConstructionColorControl } from './ConstructionColorControl.tsx'
import { DraftNumberField } from './EditorControls.tsx'
import { MathResultDisplay } from './MathResultDisplay.tsx'
import type { ConstructionReadout } from '../../graph/constructions.ts'
import type { GraphConstruction, GraphConstructionKind, GraphSpec } from '../../types/graph.ts'
import {
  CONSTRUCTION_COLORS,
  CONSTRUCTION_LABELS,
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

const CONSTRUCTION_COLOR_LABELS: Record<GraphConstructionKind, string> = {
  integral: 'Fill color',
  'area-between': 'Fill color',
  inequality: 'Fill color',
  tangent: 'Line color',
  riemann: 'Fill color',
  intersections: 'Point color',
  derivative: 'Line color',
}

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
  readouts: readonly ConstructionReadout[]
  open: boolean
  selectedId: string | null
  onSelect: (id: string | null) => void
  onPreview: (constructions: GraphConstruction[]) => void
  onCommit: (constructions: GraphConstruction[]) => void
  onClose: () => void
  /** Rendered in the docked inspector, where it flows under the tabs. */
  docked?: boolean
  /** Admitted read-only participants can read constructions, not edit them. */
  readOnly?: boolean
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
  return <DraftNumberField label={label} value={value} onPreview={onPreview} onCommit={onCommit} />
}

export function GraphMathTools({
  spec,
  readouts,
  open,
  selectedId,
  onSelect,
  onPreview,
  onCommit,
  onClose,
  docked = false,
  readOnly = false,
}: GraphMathToolsProps) {
  const constructions = constructionsOf(spec)
  const selected = constructions.find((construction) => construction.id === selectedId) ?? null
  const curves = spec.definition.curves
  const variable = independentVariable(curves.find(curve => curve.id === selected?.curveId))
  const dependent = variable === 'x' ? 'y' : 'x'
  const sameOrientation = curves.filter(curve => curve.id !== selected?.curveId && independentVariable(curve) === variable)
  const mixedOnly = curves.length > 1 && !curves.some(curve => curves.some(other => other.id !== curve.id && independentVariable(other) === independentVariable(curve)))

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

      {readOnly ? (
        <p className="workspace-inspector-note">
          View only: these constructions are shown on the graph but cannot be changed.
        </p>
      ) : null}

      {!readOnly ? (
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
                  ? kind === 'area-between' ? 'Area between requires two visible curves of the same orientation' : `${CONSTRUCTION_LABELS[kind]} needs another visible curve`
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
      ) : null}

      {mixedOnly && !readOnly ? (
        <p className="graph-math-hint">Area between curves and inequality bands require curves of the same orientation.</p>
      ) : null}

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
                {!readOnly ? (
                  <>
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
                  </>
                ) : null}
                {construction.visible && readout ? (
                  <MathResultDisplay readout={readout} data-readout={construction.id} includeDetails />
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      {selected && !readOnly ? (
        <div className="graph-math-editor" aria-label={`Edit ${CONSTRUCTION_LABELS[selected.kind]}`}>
          <details key={selected.id} className="graph-construction-settings">
            <summary className="workspace-detail-trigger">
              <Icon name="pencil" size={15} /><span>Settings</span><Icon name="chevronDown" size={15} />
            </summary>
            <ConstructionColorControl
              label={CONSTRUCTION_COLOR_LABELS[selected.kind]}
              defaultColor={CONSTRUCTION_COLORS[selected.kind]}
              color={selected.color}
              onChange={(color) => commit(patch({ color }))}
            />
          </details>
          <label className="graph-math-field">
            <span>{needsSecondCurve ? 'First curve' : 'Curve'}</span>
            <select
              value={selected.curveId}
              onChange={(event) => {
                const curveId = event.target.value
                const primary = curves.find(curve => curve.id === curveId)
                const eligible = curves.filter(curve => curve.id !== curveId && (selected.kind === 'intersections' || independentVariable(curve) === independentVariable(primary)))
                const previous = 'compareCurveId' in selected ? selected.compareCurveId : undefined
                commit(patch({ curveId, ...(needsSecondCurve && !eligible.some(curve => curve.id === previous) ? { compareCurveId: eligible[0]?.id } : {}) }))
              }}
            >
              {curves.map((curve) => (
                <option key={curve.id} value={curve.id} disabled={needsSecondCurve && selected.kind !== 'intersections' && !curves.some(other => other.id !== curve.id && independentVariable(other) === independentVariable(curve))}>
                  {curveDisplayName(curve)}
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
                    <option key={curve.id} value={curve.id} disabled={selected.kind !== 'intersections' && independentVariable(curve) !== variable}>
                      {curveDisplayName(curve)}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}

          {usesBounds(selected) ? (
            <div className="graph-math-bounds">
              <NumberField
                label={variable === 'y' ? 'From y' : 'From'}
                value={selected.from}
                onPreview={(value) => replace(patch({ from: value }))}
                onCommit={(value) => commit(patch({ from: value }))}
              />
              <NumberField
                label={variable === 'y' ? 'To y' : 'To'}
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
                      ...(event.target.value === 'between' && !sameOrientation.some(curve => curve.id === selected.compareCurveId)
                        ? { compareCurveId: sameOrientation[0]?.id }
                        : {}),
                    }),
                  )
                }
              >
                <option value="below">{dependent} ≤ f({variable})</option>
                <option value="above">{dependent} ≥ f({variable})</option>
                <option value="between" disabled={!sameOrientation.length}>Between both curves (same orientation)</option>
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
                    const min = variable === 'y' ? spec.view.yMin : spec.view.xMin
                    const max = variable === 'y' ? spec.view.yMax : spec.view.xMax
                    const other = curves.length > 1 ? min + (max - min) * 0.6 : null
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
                label={`${selected.mode === 'secant' ? 'First' : 'At'} ${variable}`}
                value={selected.at}
                onPreview={(value) => replace(patch({ at: value }))}
                onCommit={(value) => commit(patch({ at: value }))}
              />
              {selected.mode === 'secant' ? (
                <NumberField
                  label={`Second ${variable}`}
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
  const vertical = independentVariable(spec.definition.curves.find(curve => curve.id === construction.curveId)) === 'y'
  const span = vertical ? view.yMax - view.yMin : view.xMax - view.xMin
  const extent = vertical ? height : width
  const toPx = (value: number) => vertical ? ((view.yMax - value) / span) * extent : ((value - view.xMin) / span) * extent
  const toData = (px: number) => vertical ? view.yMax - (px / extent) * span : view.xMin + (px / extent) * span
  const constructions = constructionsOf(spec)

  const apply = (side: 'from' | 'to', px: number, commit: boolean) => {
    const raw = Math.max(-GRAPH_LIMITS.maxAbsDomain, Math.min(GRAPH_LIMITS.maxAbsDomain, toData(px)))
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
    apply(dragRef.current, (vertical ? event.clientY - rect.top : event.clientX - rect.left) / (scale > 0 ? scale : 1), false)
  }
  const end = (event: ReactPointerEvent<SVGRectElement>) => {
    if (!dragRef.current) return
    const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect()
    if (rect) apply(dragRef.current, (vertical ? event.clientY - rect.top : event.clientX - rect.left) / (scale > 0 ? scale : 1), true)
    dragRef.current = null
  }

  const left = Math.max(0, Math.min(extent, toPx(construction.from)))
  const right = Math.max(0, Math.min(extent, toPx(construction.to)))

  return (
    <svg
      className="graph-bounds-overlay"
      width={width}
      height={height}
      aria-hidden="true"
      data-bounds-for={construction.id}
    >
      <line x1={vertical ? 0 : left} y1={vertical ? left : 0} x2={vertical ? width : left} y2={vertical ? left : height} className="graph-bounds-line" />
      <line x1={vertical ? 0 : right} y1={vertical ? right : 0} x2={vertical ? width : right} y2={vertical ? right : height} className="graph-bounds-line" />
      <rect
        x={vertical ? width / 2 - 18 : left - 8}
        y={vertical ? left - 8 : height / 2 - 18}
        width={vertical ? 36 : 16}
        height={vertical ? 16 : 36}
        rx={4}
        className="graph-bounds-handle"
        onPointerDown={(event) => start(event, 'from')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <rect
        x={vertical ? width / 2 - 18 : right - 8}
        y={vertical ? right - 8 : height / 2 - 18}
        width={vertical ? 36 : 16}
        height={vertical ? 16 : 36}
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
