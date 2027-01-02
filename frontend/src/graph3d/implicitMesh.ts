import { evaluateIn, type Node } from '../graph/expr.ts'
import { inspectBox } from '../graph/interval.ts'
import type { EvaluationBudget, Vec3 } from './evaluate.ts'
import type { SceneRange3 } from './spec.ts'
import { GRAPH3D_LIMITS } from './limits.ts'

// Six tetrahedra around the same cube diagonal. Adjacent cubes split their
// common face the same way, including when its four corners alternate in sign.
const TETRAHEDRA = [
  [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6],
  [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6],
] as const

interface MeshOptions {
  domain: SceneRange3
  resolution: number
  bindings: Readonly<Record<string, number>>
  budget: EvaluationBudget
  maxVertices: number
  maxTriangles: number
}

/** Approximate the zero set inside a box. Undefined and possibly discontinuous
 * cells are left open. The caller supplies the scene's remaining mesh budget. */
export function sampleImplicitMesh(field: Node, options: MeshOptions) {
  const { domain, bindings, budget, maxVertices, maxTriangles } = options
  // Clamp even for direct render callers and uncommitted editor drafts.
  const n = Math.max(2, Math.min(GRAPH3D_LIMITS.maxImplicitResolution, Math.round(options.resolution)))
  const positions: number[] = []
  const indices: number[] = []
  let limited = false
  let touchesBoundary = false
  let skippedCells = false
  const result = () => ({
    positions: Float32Array.from(positions), indices: Uint32Array.from(indices),
    budgetExceeded: limited || budget.exceeded, touchesBoundary, skippedCells,
  })
  const axes = (['x', 'y', 'z'] as const).map((axis) => domain[axis])
  if (!Number.isInteger(n) || axes.some(({ min, max }) => !Number.isFinite(min) || !Number.isFinite(max) || min >= max)) return result()

  const [xs, ys, zs] = axes.map(({ min, max }) => Array.from({ length: n }, (_, i) =>
    i === n - 1 ? max : min + (max - min) * i / (n - 1)))
  const layer = n * n
  const values = new Float64Array(layer * n)
  if (!budget.spend(values.length)) return result()
  const vars = { x: 0, y: 0, z: 0 }
  let offset = 0
  for (const z of zs) for (const y of ys) for (const x of xs) {
    vars.x = x
    vars.y = y
    vars.z = z
    values[offset++] = evaluateIn(field, vars, bindings)
  }

  const point = (id: number): Vec3 => ({ x: xs[id % n], y: ys[Math.floor(id / n) % n], z: zs[Math.floor(id / layer)] })
  const edges = new Map<number, number>()
  const vertex = (from: number, to: number): number => {
    // Use a lattice-vertex key when an endpoint is exactly zero. This shares
    // that point even between distinct edges meeting at it.
    const a = values[from] === 0 ? from : values[to] === 0 ? to : Math.min(from, to)
    const b = values[a] === 0 ? a : Math.max(from, to)
    const key = a * values.length + b
    const existing = edges.get(key)
    if (existing !== undefined) return existing
    if (positions.length / 3 >= maxVertices) {
      limited = true
      return -1
    }
    const start = point(a), end = point(b)
    const magnitude = Math.max(Math.abs(values[a]), Math.abs(values[b]))
    const t = a === b ? 0 : (values[a] / magnitude) / (values[a] / magnitude - values[b] / magnitude)
    const mix = (left: number, right: number) => left + (right - left) * t
    const x = mix(start.x, end.x), y = mix(start.y, end.y), z = mix(start.z, end.z)
    touchesBoundary ||= x === xs[0] || x === xs[n - 1] || y === ys[0] || y === ys[n - 1] || z === zs[0] || z === zs[n - 1]
    const index = positions.length / 3
    positions.push(Math.fround(x), Math.fround(y), Math.fround(z))
    edges.set(key, index)
    return index
  }

  const triangle = (a: number, b: number, c: number, inside: Vec3, outside: Vec3) => {
    if (limited || a === b || a === c || b === c) return
    const ax = positions[3 * a], ay = positions[3 * a + 1], az = positions[3 * a + 2]
    const ux = positions[3 * b] - ax, uy = positions[3 * b + 1] - ay, uz = positions[3 * b + 2] - az
    const vx = positions[3 * c] - ax, vy = positions[3 * c + 1] - ay, vz = positions[3 * c + 2] - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    if (nx === 0 && ny === 0 && nz === 0) return
    if (indices.length / 3 >= maxTriangles) {
      limited = true
      return
    }
    const outward = nx * (outside.x - inside.x) + ny * (outside.y - inside.y) + nz * (outside.z - inside.z)
    if (outward > 0) indices.push(a, b, c)
    else indices.push(a, c, b)
  }

  for (let k = 0; k < n - 1 && !limited; k++) for (let j = 0; j < n - 1 && !limited; j++) {
    for (let i = 0; i < n - 1 && !limited; i++) {
      const f = k * layer + j * n + i
      const cube = [f, f + 1, f + n + 1, f + n, f + layer, f + layer + 1, f + layer + n + 1, f + layer + n]
      if (cube.some((id) => !Number.isFinite(values[id]))) {
        skippedCells = true
        continue
      }
      const below = values[f] < 0
      if (cube.every((id) => (values[id] < 0) === below)) continue
      if (!budget.inspect()) return result()
      const check = inspectBox(field, { x: [xs[i], xs[i + 1]], y: [ys[j], ys[j + 1]], z: [zs[k], zs[k + 1]] }, bindings)
      if (!check.enclosure?.every(Number.isFinite) || check.boundary || check.numeric || check.phaseSpan > Math.PI) {
        skippedCells = true
        continue
      }

      for (const tetrahedron of TETRAHEDRA) {
        const inside: number[] = [], outside: number[] = []
        for (const corner of tetrahedron) {
          const id = cube[corner]
          const side = values[id] < 0 ? inside : outside
          side.push(id)
        }
        if (!inside.length || !outside.length) continue
        const negative = point(inside[0]), positive = point(outside[0])
        if (inside.length === 2) {
          const a = vertex(inside[0], outside[0]), b = vertex(inside[0], outside[1])
          const c = vertex(inside[1], outside[0]), d = vertex(inside[1], outside[1])
          triangle(a, b, c, negative, positive)
          triangle(b, d, c, negative, positive)
        } else {
          const [single, rest] = inside.length === 1 ? [inside[0], outside] : [outside[0], inside]
          const [a, b, c] = rest.map((id) => vertex(single, id))
          triangle(a, b, c, negative, positive)
        }
        if (limited) break
      }
    }
  }
  return result()
}
