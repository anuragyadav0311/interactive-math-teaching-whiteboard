import type { GraphView } from '../types/graph.ts'
import type { Point, SampleRun } from './sampler.ts'

/** Only y clipping is necessary: the sampler already intersects the x window. */
export function clipSegment(a: Point, b: Point, view: Pick<GraphView, 'yMin' | 'yMax'>): [Point, Point] | null {
  const { yMin, yMax } = view
  if ((a.y < yMin && b.y < yMin) || (a.y > yMax && b.y > yMax)) return null

  const dy = b.y - a.y
  const scale = Number.isFinite(dy) ? 1 : Math.max(Math.abs(a.y), Math.abs(b.y))
  const cut = (point: Point): Point => {
    const y = Math.max(yMin, Math.min(yMax, point.y))
    if (y === point.y) return point
    const t = (y / scale - a.y / scale) / (b.y / scale - a.y / scale)
    return { x: a.x + (b.x - a.x) * t, y }
  }
  return [cut(a), cut(b)]
}

export function visibleRuns(runs: readonly SampleRun[], view: GraphView): SampleRun[] {
  const clipped: SampleRun[] = []
  for (const { points } of runs) {
    let run: SampleRun | undefined
    for (let i = 1; i < points.length; i += 1) {
      const segment = clipSegment(points[i - 1], points[i], view)
      if (!segment) {
        run = undefined
        continue
      }
      const [a, b] = segment
      const last = run?.points.at(-1)
      if (run && last?.x === a.x && last.y === a.y) {
        run.points.push(b)
      } else {
        run = { points: [a, b] }
        clipped.push(run)
      }
    }
  }
  return clipped
}
