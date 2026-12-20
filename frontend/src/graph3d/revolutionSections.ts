/** Cross-sections of the actual union swept by a sampled planar profile. */
export interface ProfilePoint { x: number; y: number; z: number }

/**
 * For the x-axis, u is the axial coordinate and top is the disk radius.
 * For the y-axis, u is radius and [bottom, top] is the occupied height band.
 * Sections open to the left or right are represented independently at a step.
 */
export interface SweepSection {
  from: number
  to: number
  bottomFrom: number
  bottomTo: number
  topFrom: number
  topTo: number
}

interface Segment {
  from: number
  to: number
  yFrom: number
  yTo: number
}

export const finiteProfilePoint = ({ x, y, z }: ProfilePoint): boolean =>
  Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)

export function profileOrientation(points: readonly ProfilePoint[]): {
  direction: number; issue: string | null; defined: boolean
} {
  let sign = 0
  let previousX: number | undefined
  let scale = 1
  for (const point of points) {
    if (finiteProfilePoint(point)) scale = Math.max(scale, Math.abs(point.x), Math.abs(point.y))
  }
  for (const point of points) {
    if (!finiteProfilePoint(point)) continue
    if (Math.abs(point.z) > 1e-9 * scale) {
      return { direction: 0, issue: 'The profile leaves the z = 0 plane; only planar profiles are supported.', defined: true }
    }
    const step = previousX === undefined ? 0 : Math.sign(point.x - previousX)
    if (step && sign && step !== sign) {
      return { direction: 0, issue: 'The profile folds back along the x-axis; the solid would overlap itself.', defined: true }
    }
    if (step) sign = step
    previousX = point.x
  }
  return { direction: sign, issue: null, defined: previousX !== undefined }
}

function lerp(a: number, b: number, f: number): number {
  return (1 - f) * a + f * b
}

function crossing(a: number, b: number): number | null {
  if (Math.sign(a) * Math.sign(b) !== -1) return null
  // Scale before taking the ratio so a - b never overflows.
  const scale = Math.max(Math.abs(a), Math.abs(b))
  return (a / scale) / (a / scale - b / scale)
}

function diskSections(segments: readonly Segment[]): SweepSection[] {
  const result: SweepSection[] = []
  const add = (from: number, to: number, a: number, b: number) => {
    if (to > from) result.push({ from, to, bottomFrom: 0, bottomTo: 0, topFrom: Math.abs(a), topTo: Math.abs(b) })
  }
  for (const { from, to, yFrom, yTo } of segments) {
    const zero = crossing(yFrom, yTo)
    if (zero === null) add(from, to, yFrom, yTo)
    else {
      const split = lerp(from, to, zero)
      add(from, split, yFrom, 0)
      add(split, to, 0, yTo)
    }
  }
  return result
}

function shellSections(segments: readonly Segment[]): SweepSection[] {
  const negative: Segment[] = []
  const positive: Segment[] = []
  for (const { from, to, yFrom, yTo } of segments) {
    const atAxis = from < 0 && to > 0 ? lerp(yFrom, yTo, -from / (to - from)) : 0
    if (from < 0) negative.push({ from: Math.max(0, -to), to: -from, yFrom: to <= 0 ? yTo : atAxis, yTo: yFrom })
    if (to > 0) positive.push({ from: Math.max(0, from), to, yFrom: from >= 0 ? yFrom : atAxis, yTo })
  }
  negative.reverse()
  const breaks = [...new Set([...negative, ...positive].flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b)
  const sides = [negative, positive]
  const cursors = [0, 0]
  const result: SweepSection[] = []
  for (let i = 1; i < breaks.length; i += 1) {
    const from = breaks[i - 1]
    const to = breaks[i]
    const live = sides.map((side, index) => {
      while (side[cursors[index]]?.to <= from) cursors[index] += 1
      const piece = side[cursors[index]]
      if (!piece || piece.from > from || piece.to < to) return null
      const at = (u: number) => lerp(piece.yFrom, piece.yTo, (u - piece.from) / (piece.to - piece.from))
      return [at(from), at(to)] as const
    })
    if (live.every(side => side === null)) continue
    const [a, b] = live.map(side => side ?? [0, 0])
    const scale = Math.max(1, Math.abs(a[0]), Math.abs(a[1]), Math.abs(b[0]), Math.abs(b[1]))
    const switches = [
      crossing(a[0], a[1]), crossing(b[0], b[1]),
      crossing(a[0] / scale - b[0] / scale, a[1] / scale - b[1] / scale),
    ].filter((value): value is number => value !== null)
    const cuts = [...new Set([0, ...switches, 1])].sort((left, right) => left - right)
    // With only two sides, the union at a radius is one vertical interval:
    // each side contains y=0. Split at all crossings so each envelope is linear.
    const band = (f: number) => {
      const left = lerp(a[0], a[1], f)
      const right = lerp(b[0], b[1], f)
      return [Math.min(0, left, right), Math.max(0, left, right)]
    }
    for (let j = 1; j < cuts.length; j += 1) {
      const u0 = lerp(from, to, cuts[j - 1])
      const u1 = lerp(from, to, cuts[j])
      if (!(u0 < u1)) continue
      const [bottomFrom, topFrom] = band(cuts[j - 1])
      const [bottomTo, topTo] = band(cuts[j])
      result.push({ from: u0, to: u1, bottomFrom, bottomTo, topFrom, topTo })
    }
  }
  return result
}

export function sweepSections(
  points: readonly ProfilePoint[], direction: number, axis: 'x' | 'y',
): { sections: SweepSection[]; missing: number } {
  const segments: Segment[] = []
  let missing = 0
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]
    const b = points[i]
    if (!finiteProfilePoint(a) || !finiteProfilePoint(b)) { missing += 1; continue }
    if (a.x === b.x) continue
    const [left, right] = a.x < b.x ? [a, b] : [b, a]
    segments.push({ from: left.x, to: right.x, yFrom: left.y, yTo: right.y })
  }
  if (direction < 0) segments.reverse()
  return { sections: axis === 'x' ? diskSections(segments) : shellSections(segments), missing }
}

/** Integrate each linear section exactly; no nested endpoint trapezoids of a squared radius. */
export function sectionVolume(section: SweepSection, axis: 'x' | 'y'): number {
  const { from, to, topFrom, topTo, bottomFrom, bottomTo } = section
  const width = to - from
  if (axis === 'x') {
    const weight = Math.sqrt(width) * Math.sqrt(Math.PI / 3)
    const a = topFrom * weight
    const b = topTo * weight
    return a * a + a * b + b * b
  }
  const left = topFrom - bottomFrom
  const right = topTo - bottomTo
  if (!left && !right) return 0
  const weight = width * (Math.PI / 3)
  // The Simpson formula for r · height(r), a quadratic in the linear band.
  const a = left ? (2 * from + to) * (left * weight) : 0
  const b = right ? (from + 2 * to) * (right * weight) : 0
  return a + b
}
