import { useMemo } from 'react'
import { sliceBounds, sliceToPlane, type SliceCurve } from '../../graph3d/crossSection.ts'

/**
 * The cross-section as a 2D plot, beside the 3D scene.
 *
 * This is the one place where a projection genuinely helps: a slice is already a
 * curve in a plane, so drawing it flat removes nothing. The panel still says which
 * two axes it is showing and that the third is gone, because "the third is gone" is
 * the whole subtlety — a reader who thinks they are looking at the surface will
 * misread every shape in it.
 *
 * Each slice gets its own small plot rather than sharing axes with the others: two
 * slices of the same surface at different heights are different curves, and overlaying
 * them would suggest they intersect.
 *
 * M8.U5.2 adds the controls: selecting a plot highlights that slice in the 3D view
 * (the others dim), and its value can be stepped or typed, which moves the plane.
 */

interface CrossSectionPanelProps {
  slices: readonly SliceCurve[]
  /** What each slice came from, for the caption. */
  labelFor: (curve: SliceCurve) => string
  /** The slice highlighted in the 3D view, if any. */
  selectedSliceId?: string | null
  onSelectSlice?: (sliceId: string) => void
  /** Live value while a field is being typed. */
  onPreviewSliceValue?: (sliceId: string, value: number) => void
  /** Committed value: revision, sync, persistence, undo. */
  onCommitSliceValue?: (sliceId: string, value: number) => void
  /** The scene's ranges, to size a step for each slice axis. */
  range?: { x: { min: number; max: number }; y: { min: number; max: number }; z: { min: number; max: number } }
  canEdit?: boolean
}

const PADDING = 6
const SIZE = 100

function toPath(points: ReadonlyArray<readonly [number, number]>, scale: (value: [number, number]) => [number, number]): string {
  return points
    .map((point, index) => {
      const [x, y] = scale([point[0], point[1]])
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`
    })
    .join(' ')
}

export function CrossSectionPanel({
  slices,
  labelFor,
  selectedSliceId,
  onSelectSlice,
  onPreviewSliceValue,
  onCommitSliceValue,
  range,
  canEdit = false,
}: CrossSectionPanelProps) {
  const plots = useMemo(
    () =>
      slices
        .map((curve) => {
          const bounds = sliceBounds(curve)
          if (!bounds) return null
          const { horizontal, vertical, runs } = sliceToPlane(curve)
          const spanH = Math.max(1e-9, bounds.horizontal.max - bounds.horizontal.min)
          const spanV = Math.max(1e-9, bounds.vertical.max - bounds.vertical.min)
          const scale = ([h, v]: [number, number]): [number, number] => [
            PADDING + ((h - bounds.horizontal.min) / spanH) * (SIZE - PADDING * 2),
            // SVG y grows downward; the plot's does not.
            SIZE - PADDING - ((v - bounds.vertical.min) / spanV) * (SIZE - PADDING * 2),
          ]
          return { curve, horizontal, vertical, runs, scale }
        })
        .filter((plot): plot is NonNullable<typeof plot> => plot !== null),
    [slices],
  )

  if (plots.length === 0) {
    return (
      <div className="graph3d-cross" data-graph3d-cross="empty">
        <p className="graph3d-cross-empty">{slices.some(({ budgetExceeded, issues }) => budgetExceeded || issues.length)
          ? 'No section was resolved within the drawing limits.' : 'No section found at the sampled resolution.'}</p>
        <p className="graph3d-cross-depth">
          A plane that misses the surface has no section — move its value toward the visible part.
        </p>
      </div>
    )
  }

  const stepFor = (curve: SliceCurve): number => {
    const axisRange = range?.[curve.axis]
    if (!axisRange) return 0.05
    return Math.max(1e-6, (axisRange.max - axisRange.min) / 40)
  }

  return (
    <div className="graph3d-cross" data-graph3d-cross="ready">
      {plots.map((plot, index) => {
        const selected = Boolean(selectedSliceId && plot.curve.sliceId === selectedSliceId)
        const editable = canEdit && Boolean(plot.curve.sliceId) && Boolean(onCommitSliceValue)
        const step = stepFor(plot.curve)
        return (
          <figure
            className={`graph3d-cross-figure${selected ? ' is-selected' : ''}`}
            key={`${plot.curve.objectId}-${plot.curve.axis}-${index}`}
          >
            <button
              type="button"
              className="graph3d-cross-select"
              aria-pressed={selected}
              aria-label={`Highlight the ${plot.curve.axis} = ${plot.curve.value} cross-section in 3D`}
              onClick={() => plot.curve.sliceId && onSelectSlice?.(plot.curve.sliceId)}
              disabled={!plot.curve.sliceId || !onSelectSlice}
            >
              <svg
                viewBox={`0 0 ${SIZE} ${SIZE}`}
                className="graph3d-cross-svg"
                role="img"
                aria-label={`Cross-section ${labelFor(plot.curve)}: ${plot.horizontal} against ${plot.vertical}`}
              >
                <rect x="0" y="0" width={SIZE} height={SIZE} className="graph3d-cross-frame" />
                {plot.runs.map((run, runIndex) => (
                  <path
                    key={runIndex}
                    d={toPath(run, plot.scale)}
                    className="graph3d-cross-line"
                    style={{ stroke: plot.curve.axis === 'z' ? '#dc2626' : '#0f766e' }}
                    fill="none"
                  />
                ))}
                <text x={SIZE - 2} y={SIZE - 1} className="graph3d-cross-axis" textAnchor="end">
                  {plot.horizontal}
                </text>
                <text x={1} y={8} className="graph3d-cross-axis">
                  {plot.vertical}
                </text>
              </svg>
            </button>
            <figcaption className="graph3d-cross-caption">
              {labelFor(plot.curve)}
              <span className="graph3d-cross-note">
                {plot.curve.kind === 'exact' ? 'expression samples' : 'approximate grid contour'}
              </span>
            </figcaption>
            {editable && plot.curve.sliceId && (
              <div className="graph3d-cross-controls">
                <button
                  type="button"
                  className="graph-mini-btn"
                  aria-label={`Decrease the ${plot.curve.axis} slice`}
                  onClick={() => onCommitSliceValue?.(plot.curve.sliceId!, plot.curve.value - step)}
                >
                  −
                </button>
                <input
                  type="number"
                  step="any"
                  inputMode="decimal"
                  aria-label={`${plot.curve.axis} slice value`}
                  defaultValue={plot.curve.value}
                  key={`${plot.curve.sliceId}-${plot.curve.value}`}
                  onBlur={(event) => {
                    const parsed = Number(event.target.value)
                    if (Number.isFinite(parsed) && parsed !== plot.curve.value) {
                      onCommitSliceValue?.(plot.curve.sliceId!, parsed)
                    } else {
                      event.target.value = String(plot.curve.value)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
                  }}
                  onChange={(event) => {
                    const parsed = Number(event.target.value)
                    if (Number.isFinite(parsed)) onPreviewSliceValue?.(plot.curve.sliceId!, parsed)
                  }}
                />
                <button
                  type="button"
                  className="graph-mini-btn"
                  aria-label={`Increase the ${plot.curve.axis} slice`}
                  onClick={() => onCommitSliceValue?.(plot.curve.sliceId!, plot.curve.value + step)}
                >
                  +
                </button>
              </div>
            )}
          </figure>
        )
      })}
      <p className="graph3d-cross-depth">
        Flat views: the axis out of the plane is not shown.
      </p>
    </div>
  )
}
