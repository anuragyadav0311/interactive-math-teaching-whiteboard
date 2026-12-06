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
 */

interface CrossSectionPanelProps {
  slices: readonly SliceCurve[]
  /** What each slice came from, for the caption. */
  labelFor: (curve: SliceCurve) => string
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

export function CrossSectionPanel({ slices, labelFor }: CrossSectionPanelProps) {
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
      </div>
    )
  }

  return (
    <div className="graph3d-cross" data-graph3d-cross="ready">
      {plots.map((plot, index) => (
        <figure className="graph3d-cross-figure" key={`${plot.curve.objectId}-${plot.curve.axis}-${index}`}>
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
          <figcaption className="graph3d-cross-caption">
            {labelFor(plot.curve)}
            <span className="graph3d-cross-note">
              {plot.curve.kind === 'exact' ? 'expression samples' : 'approximate grid contour'}
            </span>
          </figcaption>
        </figure>
      ))}
      <p className="graph3d-cross-depth">
        Flat views: the axis out of the plane is not shown.
      </p>
    </div>
  )
}
