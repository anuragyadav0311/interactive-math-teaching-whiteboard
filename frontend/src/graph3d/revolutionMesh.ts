import { isRenderCoordinate } from './evaluate.ts'
import type { SweepSection } from './revolutionSections.ts'

type Mesh = { positions: Float32Array; indices: Uint32Array; resolution: number }
type BuildResult = { mesh: Mesh | null; warning?: string }

const MAX_SWEEP_VERTICES = 30_000
const MAX_SWEEP_TRIANGLES = 60_000
const MERGE_LIMIT = 24

function same(a: number, b: number) { return Math.fround(a) === Math.fround(b) }

/** Preserve radial jumps, tips, and holes; only combine nearly straight sections. */
function simplify(sections: readonly SweepSection[]): SweepSection[] {
  const tolerance = 5e-4 * sections.reduce((max, section) =>
    Math.max(max, ...[section.bottomFrom, section.bottomTo, section.topFrom, section.topTo].map(Math.abs)),
  0)
  const result: SweepSection[] = []
  for (let start = 0; start < sections.length;) {
    const a = sections[start]
    let end = start
    for (let i = start + 1; i < Math.min(start + MERGE_LIMIT, sections.length); i += 1) {
      const before = sections[i - 1]
      const b = sections[i]
      if (before.to !== b.from || !same(before.topTo, b.topFrom) || !same(before.bottomTo, b.bottomFrom)) break
      let straight = true
      for (let j = start; j < i; j += 1) {
        const point = sections[j]
        const f = (point.to - a.from) / (b.to - a.from)
        if (Math.abs(point.topTo - ((1 - f) * a.topFrom + f * b.topTo)) > tolerance ||
            Math.abs(point.bottomTo - ((1 - f) * a.bottomFrom + f * b.bottomTo)) > tolerance) {
          straight = false
          break
        }
      }
      if (!straight) break
      end = i
    }
    const b = sections[end]
    result.push({ ...a, to: b.to, topTo: b.topTo, bottomTo: b.bottomTo })
    start = end + 1
  }
  return result
}

/** Revolve the accepted section boundary, with outward winding and shared rings. */
export function buildRevolutionMesh(
  axis: 'x' | 'y', base: readonly SweepSection[], theta: number,
  budget: { maxVertices: number; maxTriangles: number },
): BuildResult {
  if (base.some(section => !Object.values(section).every(isRenderCoordinate))) {
    return { mesh: null, warning: 'Part of this solid exceeds the drawing range, so no mesh is shown.' }
  }
  const sections = simplify(base.filter(s => s.topFrom > s.bottomFrom || s.topTo > s.bottomTo))
  if (!sections.length) return { mesh: null }
  const maxVertices = Math.min(MAX_SWEEP_VERTICES, budget.maxVertices)
  const maxTriangles = Math.min(MAX_SWEEP_TRIANGLES, budget.maxTriangles)
  const positions: number[] = []
  const indices: number[] = []
  const rings = new Map<string, number[]>()
  const angles = Array.from({ length: theta }, (_, i) => {
    const angle = 2 * Math.PI * i / theta
    return [Math.cos(angle), Math.sin(angle)]
  })
  let exceeded = false
  const ring = (u: number, value: number): number[] => {
    const along = Math.fround(axis === 'x' ? u : value)
    const radius = Math.fround(axis === 'x' ? value : u)
    const key = along + ':' + radius
    const existing = rings.get(key)
    if (existing) return existing
    const count = radius === 0 ? 1 : theta
    const base = positions.length / 3
    if (base + count > maxVertices) { exceeded = true; return [] }
    if (radius === 0) positions.push(...(axis === 'x' ? [along, 0, 0] : [0, along, 0]))
    else for (const [cos, sin] of angles) {
      positions.push(...(axis === 'x' ? [along, radius * cos, radius * sin] : [radius * cos, along, radius * sin]))
    }
    const result = Array.from({ length: theta }, (_, i) => base + (radius === 0 ? 0 : i))
    rings.set(key, result)
    return result
  }
  const triangle = (a: number, b: number, c: number, reverse: boolean) => {
    if (a === b || b === c || c === a) return
    if (indices.length / 3 >= maxTriangles) { exceeded = true; return }
    if (reverse) indices.push(a, c, b)
    else indices.push(a, b, c)
  }
  const strip = (u0: number, v0: number, u1: number, v1: number, reverse: boolean) => {
    if (exceeded) return
    const start = ring(u0, v0)
    const end = ring(u1, v1)
    if (exceeded) return
    for (let i = 0; i < theta; i += 1) {
      const j = (i + 1) % theta
      triangle(start[i], end[i], end[j], reverse)
      triangle(start[i], end[j], start[j], reverse)
    }
  }
  for (let i = 0; i < sections.length && !exceeded; i += 1) {
    const s = sections[i]
    const previous = sections[i - 1]
    const next = sections[i + 1]
    if (axis === 'x') {
      // Lateral disk strip: increasing x × increasing θ points inward.
      strip(s.from, s.topFrom, s.to, s.topTo, true)
      if (previous?.to !== s.from) strip(s.from, 0, s.from, s.topFrom, true)
      else if (!same(previous.topTo, s.topFrom)) {
        // Only the radius removed or added at this transition is a boundary.
        strip(s.from, Math.min(previous.topTo, s.topFrom), s.from, Math.max(previous.topTo, s.topFrom),
          s.topFrom > previous.topTo)
      }
      if (next?.from !== s.to) strip(s.to, 0, s.to, s.topTo, false)
    } else {
      // Radial strip as-is points down; opposite winding is the top.
      strip(s.from, s.bottomFrom, s.to, s.bottomTo, false)
      strip(s.from, s.topFrom, s.to, s.topTo, true)
      const wall = (r: number, a: number, b: number, inward: boolean) => {
        if (!same(a, b)) strip(r, Math.min(a, b), r, Math.max(a, b), inward)
      }
      if (previous?.to !== s.from) wall(s.from, s.bottomFrom, s.topFrom, true)
      else {
        wall(s.from, previous.bottomTo, s.bottomFrom, s.bottomFrom < previous.bottomTo)
        wall(s.from, previous.topTo, s.topFrom, s.topFrom > previous.topTo)
      }
      if (next?.from !== s.to) wall(s.to, s.bottomTo, s.topTo, false)
    }
  }
  if (exceeded) return { mesh: null, warning: 'The solid exceeds the drawing budget, so no mesh is shown.' }
  if (!indices.length) return { mesh: null, warning: 'The solid is too small to draw at these coordinates.' }
  return { mesh: { positions: new Float32Array(positions), indices: new Uint32Array(indices), resolution: sections.length } }
}
