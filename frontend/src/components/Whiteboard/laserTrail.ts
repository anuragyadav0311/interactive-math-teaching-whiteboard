/**
 * The fluid laser trail Excalidraw paints on its own canvas, rebuilt for the
 * layers that have to draw it themselves: a graph plot owns the pointer and a
 * read-only participant never gets the native canvas at all.
 *
 * Same look as the native trail: the polyline is streamlined, the ribbon tapers
 * to nothing toward its tail, and it eases out over a second instead of
 * vanishing when the pointer lifts.
 */

export const LASER_TRAIL_LIFETIME_MS = 1000
/** Excalidraw's own `DEFAULT_LASER_COLOR`, so a plot trail is the board trail. */
export const LASER_TRAIL_COLOR = '#ff0000'
export const LASER_TRAIL_SIZE = 4

export interface LaserTrailPoint {
  x: number
  y: number
  at: number
}

/** Samples the tail fades across, the native `DECAY_LENGTH`. */
const TAIL_POINTS = 50
/** Follow the pointer, but bend the corners: 0 would be raw input. */
const STREAMLINE = 0.4
const MIN_WIDTH = 0.2

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t)

function streamlined(points: readonly LaserTrailPoint[]): LaserTrailPoint[] {
  const result: LaserTrailPoint[] = []
  let previous: LaserTrailPoint | undefined
  for (const point of points) {
    if (!previous) {
      result.push(point)
      previous = point
      continue
    }
    if (Math.hypot(point.x - previous.x, point.y - previous.y) < 0.75) continue
    const smoothed = {
      x: previous.x + (point.x - previous.x) * (1 - STREAMLINE),
      y: previous.y + (point.y - previous.y) * (1 - STREAMLINE),
      at: point.at,
    }
    result.push(smoothed)
    previous = smoothed
  }
  return result
}

/**
 * Closed outline through a point list, as Excalidraw's own rubber-band path:
 * start at the first point, quadratics through the midpoints, so the ribbon has
 * no visible facets.
 */
function outlinePath(outline: readonly [number, number][]): string {
  if (outline.length < 4) return ''
  const average = (a: number, b: number) => (a + b) / 2
  const fixed = (value: number) => value.toFixed(2)
  let a = outline[0]
  let b = outline[1]
  const first = outline[2]
  let result = `M${fixed(a[0])},${fixed(a[1])} Q${fixed(b[0])},${fixed(b[1])} ${fixed(average(b[0], first[0]))},${fixed(average(b[1], first[1]))} T`
  for (let index = 2; index < outline.length - 1; index += 1) {
    a = outline[index]
    b = outline[index + 1]
    result += `${fixed(average(a[0], b[0]))},${fixed(average(a[1], b[1]))} `
  }
  return `${result}Z`
}

/**
 * SVG `d` for the currently visible part of a trail. Widths fall with both the
 * point's age and its distance from the head, which is what makes the trail
 * taper instead of ending in a blunt line.
 */
export function laserTrailPath(
  points: readonly LaserTrailPoint[],
  now = Date.now(),
  size = LASER_TRAIL_SIZE,
): string {
  if (points.length < 2) return ''
  const trail = streamlined(points)
  if (trail.length < 2) return ''
  const last = trail.length - 1
  const left: [number, number][] = []
  const right: [number, number][] = []
  for (let index = 0; index <= last; index += 1) {
    const point = trail[index]
    const previous = trail[Math.max(0, index - 1)]
    const next = trail[Math.min(last, index + 1)]
    const dx = next.x - previous.x
    const dy = next.y - previous.y
    const length = Math.hypot(dx, dy)
    if (length === 0) continue
    const age = clamp01((now - point.at) / LASER_TRAIL_LIFETIME_MS)
    const tail = clamp01((last - index) / TAIL_POINTS)
    const half = Math.max(MIN_WIDTH, size * Math.min(easeOut(1 - age), easeOut(tail))) / 2
    const nx = (-dy / length) * half
    const ny = (dx / length) * half
    left.push([point.x + nx, point.y + ny])
    right.unshift([point.x - nx, point.y - ny])
  }
  return outlinePath([...left, ...right])
}
