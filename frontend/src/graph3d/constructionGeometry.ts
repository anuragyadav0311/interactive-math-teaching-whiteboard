/**
 * Construction geometry — the 3D counterpart of `graph/constructions.ts`'s overlay.
 *
 * Each construction becomes (a) renderer-ready positions and indices, and (b) one
 * readout that states the approximation honestly: what was integrated, to what
 * tolerance, and whether any of it was refused or left incomplete. Meshes are
 * emitted as ordinary `RenderObject`s, so the same geometry reaches the canvas, the
 * collaboration echo and the PDF raster without a second path.
 */

import { evaluateIn, type Node } from '../graph/expr.ts'
import { compileExpression, isRenderCoordinate, type EvaluationBudget } from './evaluate.ts'
import type { RenderObject } from './renderTypes.ts'
import { GRAPH3D_LIMITS } from './limits.ts'
import { doubleIntegral, revolutionVolume, tangentPlane } from './calculus3d.ts'
import {
  SCENE_CONSTRUCTION_COLORS,
  type SceneConstructionKind,
} from './constructions.ts'
import type { SceneDefinition, SceneInterval, SceneObject } from './spec.ts'

export interface ConstructionReadout {
  id: string
  kind: SceneConstructionKind
  text: string
  detail?: string
  tone: 'ok' | 'warn' | 'error'
}

export interface ConstructionBuildContext {
  definition: SceneDefinition
  bindings: Record<string, number>
  parameterNames: string[]
  budget: EvaluationBudget
  scale: number
  roomForGeometry: () => { maxVertices: number; maxTriangles: number }
  record: (vertices: number, triangles: number) => void
}

interface MeshData {
  positions: Float32Array
  indices: Uint32Array
  vertices: number
  triangles: number
}

function formatNumber(value: number, digits = 5): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const magnitude = Math.abs(value)
  if (magnitude >= 1e6 || magnitude < 1e-4) return value.toExponential(3)
  return Number(value.toPrecision(digits)).toString()
}

function formatInterval(rect: { x: SceneInterval; y: SceneInterval }): string {
  return `[${formatNumber(rect.x.min)}, ${formatNumber(rect.x.max)}] × [${formatNumber(rect.y.min)}, ${formatNumber(rect.y.max)}]`
}

/** The status of an integral in the words a reader needs. */
function integralTone(status: string): ConstructionReadout['tone'] {
  switch (status) {
    case 'ordinary':
      return 'ok'
    case 'partial':
    case 'unresolved':
    case 'range-exceeded':
      return 'warn'
    default:
      return 'error'
  }
}

function integralDetail(status: string, cells: number): string {
  switch (status) {
    case 'ordinary':
      return `Independent integration grids (up to ${cells} cells) agree within ${formatNumber(GRAPH3D_LIMITS.constructionTolerance)}.`
    case 'partial':
      return 'Part of the rectangle is undefined; the value covers the defined cells only and the mesh leaves the holes empty.'
    case 'undefined':
      return 'The field is undefined everywhere on this rectangle.'
    case 'divergent':
      return 'Independent samples suggest a divergent boundary pole, so no finite value is reported.'
    case 'range-exceeded':
      return 'The calculation exceeds the supported numerical range; no value is shown.'
    default:
      return `The grids did not establish a reliable value (up to ${cells} cells). Narrow the interval or simplify the expression.`
  }
}

/** Compile a scene object's expression, or return null and leave a readout behind. */
function surfaceAst(
  object: SceneObject | undefined,
  context: ConstructionBuildContext,
): Node | null {
  if (!object || object.kind !== 'surface') return null
  try {
    return compileExpression(object.expression, 'surface', context.parameterNames).ast
  } catch {
    return null
  }
}

function curveAsts(
  object: SceneObject | undefined,
  context: ConstructionBuildContext,
): [Node, Node, Node] | null {
  if (!object || object.kind !== 'curve') return null
  try {
    return [
      compileExpression(object.x, 'curve', context.parameterNames).ast,
      compileExpression(object.y, 'curve', context.parameterNames).ast,
      compileExpression(object.z, 'curve', context.parameterNames).ast,
    ]
  } catch {
    return null
  }
}
function fieldOf(ast: Node, bindings: Record<string, number>): (x: number, y: number) => number {
  return (x, y) => {
    const value = evaluateIn(ast, { x, y }, bindings)
    return isRenderCoordinate(value) ? value : NaN
  }
}

/**
 * Sample a field on an (n+1)² corner grid. NaN marks undefined corners; the caller
 * turns those into holes rather than zeros. Returns null when the budget runs out.
 */
function sampleField(
  ast: Node,
  rect: { x: SceneInterval; y: SceneInterval },
  n: number,
  context: ConstructionBuildContext,
): Float64Array | null {
  const stride = n + 1
  const values = new Float64Array(stride * stride)
  const field = fieldOf(ast, context.bindings)
  const dx = (rect.x.max - rect.x.min) / n
  const dy = (rect.y.max - rect.y.min) / n
  for (let j = 0; j <= n; j += 1) {
    for (let i = 0; i <= n; i += 1) {
      if (!context.budget.spend()) return null
      values[j * stride + i] = field(rect.x.min + i * dx, rect.y.min + j * dy)
    }
  }
  return values
}

/**
 * A rectangular region mesh: the top sheet, an optional bottom sheet, and vertical
 * walls wherever a defined cell touches an undefined or out-of-grid cell — so a
 * hole or the domain edge is closed, never filled through.
 */
function regionMesh(
  rect: { x: SceneInterval; y: SceneInterval },
  n: number,
  top: Float64Array,
  bottom: Float64Array | null,
  withWalls: boolean,
): MeshData {
  const stride = n + 1
  const dx = (rect.x.max - rect.x.min) / n
  const dy = (rect.y.max - rect.y.min) / n
  const defined = (index: number) =>
    Number.isFinite(top[index]) && (bottom === null || Number.isFinite(bottom[index]))
  const positions: number[] = []
  const indices: number[] = []
  for (let j = 0; j <= n; j += 1) {
    for (let i = 0; i <= n; i += 1) {
      const index = j * stride + i
      positions.push(rect.x.min + i * dx, rect.y.min + j * dy, defined(index) ? top[index] : 0)
    }
  }
  const bottomBase = positions.length / 3
  if (bottom) {
    for (let j = 0; j <= n; j += 1) {
      for (let i = 0; i <= n; i += 1) {
        const index = j * stride + i
        positions.push(rect.x.min + i * dx, rect.y.min + j * dy, defined(index) ? bottom[index] : 0)
      }
    }
  }
  const topIndex = (i: number, j: number) => j * stride + i
  const lowerIndex = (i: number, j: number) => bottomBase + j * stride + i
  const cellDefined = (i: number, j: number) =>
    defined(topIndex(i, j)) &&
    defined(topIndex(i + 1, j)) &&
    defined(topIndex(i, j + 1)) &&
    defined(topIndex(i + 1, j + 1))

  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      if (!cellDefined(i, j)) continue
      indices.push(
        topIndex(i, j), topIndex(i + 1, j), topIndex(i + 1, j + 1),
        topIndex(i, j), topIndex(i + 1, j + 1), topIndex(i, j + 1),
      )
      if (bottom) {
        indices.push(
          lowerIndex(i, j), lowerIndex(i + 1, j + 1), lowerIndex(i + 1, j),
          lowerIndex(i, j), lowerIndex(i, j + 1), lowerIndex(i + 1, j + 1),
        )
      }
    }
  }

  if (withWalls && bottom) {
    const wall = (ai: number, aj: number, bi: number, bj: number) => {
      if (!defined(topIndex(ai, aj)) || !defined(topIndex(bi, bj))) return
      indices.push(
        topIndex(ai, aj), topIndex(bi, bj), lowerIndex(bi, bj),
        topIndex(ai, aj), lowerIndex(bi, bj), lowerIndex(ai, aj),
      )
    }
    const neighbourDefined = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && cellDefined(i, j)
    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) {
        if (!cellDefined(i, j)) continue
        if (!neighbourDefined(i, j - 1)) wall(i, j, i + 1, j)
        if (!neighbourDefined(i, j + 1)) wall(i + 1, j + 1, i, j + 1)
        if (!neighbourDefined(i - 1, j)) wall(i, j + 1, i, j)
        if (!neighbourDefined(i + 1, j)) wall(i + 1, j, i + 1, j + 1)
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    vertices: positions.length / 3,
    triangles: indices.length / 3,
  }
}

/** The grid side one construction may use, honouring the display scale. */
function gridFor(context: ConstructionBuildContext): number {
  const scaled = Math.round(24 * context.scale)
  return Math.max(8, Math.min(GRAPH3D_LIMITS.constructionGrid, scaled))
}

function roomFor(context: ConstructionBuildContext, vertices: number, triangles: number): boolean {
  const room = context.roomForGeometry()
  if (room.maxVertices < vertices || room.maxTriangles < triangles) return false
  context.record(vertices, triangles)
  return true
}

export function buildConstructionGeometry(
  definition: SceneDefinition,
  context: ConstructionBuildContext,
): { objects: RenderObject[]; readouts: ConstructionReadout[]; budgetExceeded: boolean } {
  const objects: RenderObject[] = []
  const readouts: ConstructionReadout[] = []
  let budgetExceeded = false
  const objectsById = new Map(definition.objects.map((object) => [object.id, object]))
  const sourceOf = (id: string) => objectsById.get(id)

  for (const construction of definition.constructions ?? []) {
    if (!construction.visible) continue
    const color = SCENE_CONSTRUCTION_COLORS[construction.kind]

    const missing = (what: string): ConstructionReadout => ({
      id: construction.id,
      kind: construction.kind,
      text: `This construction’s ${what} is not in the scene.`,
      detail: 'It was deleted; delete this construction or point it at another source.',
      tone: 'error',
    })

    if (construction.kind === 'volume-under' || construction.kind === 'patch') {
      const source = sourceOf(construction.surfaceId)
      if (!source || source.kind !== 'surface') {
        readouts.push(missing('surface'))
        continue
      }
      const ast = surfaceAst(source, context)
      if (!ast) {
        readouts.push({
          id: construction.id,
          kind: construction.kind,
          text: 'This surface’s expression cannot be read, so its construction is not drawn.',
          tone: 'error',
        })
        continue
      }
      const rect = { x: construction.x, y: construction.y }
      const n = gridFor(context)
      if (construction.kind === 'volume-under') {
        const field = fieldOf(ast, context.bindings)
        const integral = doubleIntegral(field, rect, context.budget)
        const values = sampleField(ast, rect, n, context)
        if (!values) {
          budgetExceeded = true
          readouts.push({
            id: construction.id,
            kind: construction.kind,
            text: 'The work budget ran out before this volume was sampled.',
            tone: 'warn',
          })
          continue
        }
        const bottom = new Float64Array(values.length)
        let definedCorners = 0
        for (let index = 0; index < values.length; index += 1) {
          bottom[index] = construction.reference
          if (Number.isFinite(values[index])) definedCorners += 1
        }
        if (definedCorners > 0 && roomFor(context, values.length * 2, n * n * 4)) {
          const mesh = regionMesh(rect, n, values, bottom, true)
          objects.push({
            kind: 'surface',
            id: `con:${construction.id}:region`,
            positions: mesh.positions,
            indices: mesh.indices,
            style: { color, opacity: 0.45, wireframe: false },
            resolution: n,
          })
          if (integral.status === 'ordinary' && Math.abs(integral.signed - integral.geometric) > 1e-3 * Math.max(1, integral.geometric)) {
            readouts.push({
              id: construction.id,
              kind: construction.kind,
              text: `∫∫(f − ${formatNumber(construction.reference)}) dA ≈ ${formatNumber(integral.signed)} · geometric volume ≈ ${formatNumber(integral.geometric)}`,
              detail: `${integralDetail(integral.status, integral.cells)} The signed value cancels where the surface crosses the plane; the geometric volume is the nonnegative one.`,
              tone: 'ok',
            })
          } else {
            readouts.push({
              id: construction.id,
              kind: construction.kind,
              text: `∫∫(f − ${formatNumber(construction.reference)}) dA ≈ ${formatNumber(integral.signed)} · geometric volume ≈ ${formatNumber(integral.geometric)}`,
              detail: integralDetail(integral.status, integral.cells),
              tone: integralTone(integral.status),
            })
          }
        } else if (definedCorners === 0) {
          readouts.push({
            id: construction.id,
            kind: construction.kind,
            text: 'This surface is undefined on the whole rectangle, so the volume is not drawn.',
            tone: 'error',
          })
        } else {
          readouts.push({
            id: construction.id,
            kind: construction.kind,
            text: `∫∫(f − ${formatNumber(construction.reference)}) dA ≈ ${formatNumber(integral.signed)}`,
            detail: 'There is no geometry budget left for this volume’s mesh.',
            tone: 'warn',
          })
          budgetExceeded = true
        }
      } else {
        const values = sampleField(ast, rect, n, context)
        if (!values) {
          budgetExceeded = true
          readouts.push({
            id: construction.id,
            kind: construction.kind,
            text: 'The work budget ran out before this patch was sampled.',
            tone: 'warn',
          })
          continue
        }
        if (roomFor(context, values.length, n * n * 2)) {
          const mesh = regionMesh(rect, n, values, null, false)
          if (mesh.triangles > 0) {
            objects.push({
              kind: 'surface',
              id: `con:${construction.id}:patch`,
              positions: mesh.positions,
              indices: mesh.indices,
              style: { color, opacity: 0.7, wireframe: false },
              resolution: n,
            })
          }
          readouts.push({
            id: construction.id,
            kind: construction.kind,
            text: `Highlighted patch over ${formatInterval(rect)}`,
            detail: 'The patch follows the surface; undefined cells are left open.',
            tone: mesh.triangles > 0 ? 'ok' : 'warn',
          })
        }
      }
      continue
    }

    if (construction.kind === 'volume-between') {
      const first = sourceOf(construction.surfaceId)
      const second = sourceOf(construction.compareSurfaceId)
      if (!first || first.kind !== 'surface' || !second || second.kind !== 'surface') {
        readouts.push(missing('surface'))
        continue
      }
      const firstAst = surfaceAst(first, context)
      const secondAst = surfaceAst(second, context)
      if (!firstAst || !secondAst) {
        readouts.push({
          id: construction.id,
          kind: construction.kind,
          text: 'One of these surfaces’ expressions cannot be read, so the region is not drawn.',
          tone: 'error',
        })
        continue
      }
      const rect = { x: construction.x, y: construction.y }
      const n = gridFor(context)
      const firstField = fieldOf(firstAst, context.bindings)
      const secondField = fieldOf(secondAst, context.bindings)
      const difference = (x: number, y: number) => firstField(x, y) - secondField(x, y)
      const integral = doubleIntegral(difference, rect, context.budget)
      const firstValues = sampleField(firstAst, rect, n, context)
      const secondValues = firstValues ? sampleField(secondAst, rect, n, context) : null
      if (!firstValues || !secondValues) {
        budgetExceeded = true
        readouts.push({
          id: construction.id,
          kind: construction.kind,
          text: 'The work budget ran out before this region was sampled.',
          tone: 'warn',
        })
        continue
      }
      const top = new Float64Array(firstValues.length)
      const bottom = new Float64Array(firstValues.length)
      let definedCorners = 0
      for (let index = 0; index < firstValues.length; index += 1) {
        const a = firstValues[index]
        const b = secondValues[index]
        if (Number.isFinite(a) && Number.isFinite(b)) {
          top[index] = Math.max(a, b)
          bottom[index] = Math.min(a, b)
          definedCorners += 1
        } else {
          top[index] = NaN
          bottom[index] = NaN
        }
      }
      if (definedCorners === 0) {
        readouts.push({
          id: construction.id,
          kind: construction.kind,
          text: 'Both surfaces are undefined on this rectangle, so the region is not drawn.',
          tone: 'error',
        })
        continue
      }
      if (roomFor(context, firstValues.length * 2, n * n * 4)) {
        const mesh = regionMesh(rect, n, top, bottom, true)
        objects.push({
          kind: 'surface',
          id: `con:${construction.id}:between`,
          positions: mesh.positions,
          indices: mesh.indices,
          style: { color, opacity: 0.4, wireframe: false },
          resolution: n,
        })
      }
      const crossings = Math.abs(integral.signed - integral.geometric) > 1e-3 * Math.max(1, integral.geometric)
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: `∫∫ |f₁ − f₂| dA ≈ ${formatNumber(integral.geometric)}${crossings ? ` · signed ∫∫(f₁ − f₂) dA ≈ ${formatNumber(integral.signed)}` : ''}`,
        detail: crossings
          ? `${integralDetail(integral.status, integral.cells)} The surfaces exchange order on this rectangle, so the signed value cancels and the geometric volume is the valid size.`
          : integralDetail(integral.status, integral.cells),
        tone: integralTone(integral.status),
      })
      continue
    }

    if (construction.kind === 'revolution') {
      const source = sourceOf(construction.curveId)
      if (!source || source.kind !== 'curve') {
        readouts.push(missing('profile curve'))
        continue
      }
      const asts = curveAsts(source, context)
      if (!asts) {
        readouts.push({
          id: construction.id,
          kind: construction.kind,
          text: 'This profile curve cannot be read, so its solid is not drawn.',
          tone: 'error',
        })
        continue
      }
      const [ax, ay, az] = asts
      const profile = (t: number) => ({
        x: evaluateIn(ax, { t }, context.bindings),
        y: evaluateIn(ay, { t }, context.bindings),
        z: evaluateIn(az, { t }, context.bindings),
      })
      const interval = construction.interval
      const result = revolutionVolume(profile, interval.min, interval.max, construction.axis, context.budget)
      if (result.status !== 'unsupported') {
        const rows = Math.max(8, Math.round(GRAPH3D_LIMITS.constructionRevolutionSamples * context.scale))
        const theta = GRAPH3D_LIMITS.constructionRevolutionTheta
        const positions: number[] = []
        const indices: number[] = []
        const definedRows: boolean[] = []
        for (let row = 0; row <= rows; row += 1) {
          const t = interval.min + ((interval.max - interval.min) * row) / rows
          const point = profile(t)
          const finite = Number.isFinite(point.x) && Number.isFinite(point.y)
          definedRows.push(finite)
          const along = construction.axis === 'x' ? point.x : point.y
          const radius = Math.abs(construction.axis === 'x' ? point.y : point.x)
          for (let step = 0; step <= theta; step += 1) {
            const angle = (2 * Math.PI * step) / theta
            if (construction.axis === 'x') {
              positions.push(along, radius * Math.cos(angle), radius * Math.sin(angle))
            } else {
              positions.push(radius * Math.cos(angle), along, radius * Math.sin(angle))
            }
          }
        }
        const rowStride = theta + 1
        for (let row = 0; row < rows; row += 1) {
          if (!definedRows[row] || !definedRows[row + 1]) continue
          for (let step = 0; step < theta; step += 1) {
            const a = row * rowStride + step
            const b = a + 1
            const c = a + rowStride
            const d = c + 1
            indices.push(a, c, d, a, d, b)
          }
        }
        const cap = (row: number) => {
          if (!definedRows[row]) return
          const t = interval.min + ((interval.max - interval.min) * row) / rows
          const point = profile(t)
          const along = construction.axis === 'x' ? point.x : point.y
          const center = positions.length / 3
          positions.push(...(construction.axis === 'x' ? [along, 0, 0] : [0, along, 0]))
          for (let step = 0; step < theta; step += 1) {
            const a = row * rowStride + step
            const b = a + 1
            indices.push(center, a, b)
          }
        }
        cap(0)
        cap(rows)
        if (roomFor(context, positions.length / 3, indices.length / 3)) {
          objects.push({
            kind: 'surface',
            id: `con:${construction.id}:solid`,
            positions: new Float32Array(positions),
            indices: new Uint32Array(indices),
            style: { color, opacity: 0.4, wireframe: false },
            resolution: rows,
          })
        }
      }
      const formula = construction.axis === 'x' ? 'π∫ y² dx' : '2π∫ |xy| dx'
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: Number.isFinite(result.volume)
          ? `Volume of revolution ${formula} ≈ ${formatNumber(result.volume)}`
          : 'No volume is reported for this revolution.',
        detail:
          result.reason ??
          `${construction.axis === 'x' ? 'Disks' : 'Shells'}, ${result.samples} profile samples${result.converged ? ', settled under refinement' : ', not settled under refinement'}.`,
        tone:
          result.status === 'ordinary'
            ? 'ok'
            : result.status === 'partial' || result.status === 'unresolved'
              ? 'warn'
              : 'error',
      })
      continue
    }

    // tangent-plane
    const source = sourceOf(construction.surfaceId)
    if (!source || source.kind !== 'surface') {
      readouts.push(missing('surface'))
      continue
    }
    const ast = surfaceAst(source, context)
    if (!ast) {
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: 'This surface’s expression cannot be read, so no tangent plane is shown.',
        tone: 'error',
      })
      continue
    }
    const field = fieldOf(ast, context.bindings)
    const plane = tangentPlane(field, construction.at.x, construction.at.y, context.budget)
    if (plane.status === 'ok') {
      const span = Math.min(
        source.domain.x.max - source.domain.x.min,
        source.domain.y.max - source.domain.y.min,
      )
      const half = Math.max(1e-6, span * GRAPH3D_LIMITS.constructionTangentHalfWidth)
      const { x: x0, y: y0 } = construction.at
      const corners: Array<[number, number]> = [
        [x0 - half, y0 - half],
        [x0 + half, y0 - half],
        [x0 + half, y0 + half],
        [x0 - half, y0 + half],
      ]
      const positions: number[] = []
      for (const [x, y] of corners) {
        positions.push(x, y, plane.z0 + plane.fx * (x - x0) + plane.fy * (y - y0))
      }
      if (roomFor(context, 5, 2)) {
        objects.push({
          kind: 'surface',
          id: `con:${construction.id}:plane`,
          positions: new Float32Array(positions),
          indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
          style: { color, opacity: 0.6, wireframe: false },
          resolution: 2,
        })
        objects.push({
          kind: 'point',
          id: `con:${construction.id}:point`,
          position: { x: x0, y: y0, z: plane.z0 },
          style: { color, opacity: 1, wireframe: false },
        })
      }
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: `z ≈ ${formatNumber(plane.z0)} + ${formatNumber(plane.fx)}(x − ${formatNumber(x0)}) + ${formatNumber(plane.fy)}(y − ${formatNumber(y0)})`,
        detail: `∂z/∂x ≈ ${formatNumber(plane.fx)}, ∂z/∂y ≈ ${formatNumber(plane.fy)} — a least-squares plane fit over a small stencil.`,
        tone: 'ok',
      })
    } else {
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: plane.reason ?? 'No tangent plane is shown here.',
        detail: 'Partial derivatives are only reported where they resolve reliably.',
        tone: plane.status === 'undefined' ? 'error' : 'warn',
      })
    }
  }

  return { objects, readouts, budgetExceeded }
}
