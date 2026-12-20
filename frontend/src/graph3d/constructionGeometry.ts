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
import { inspectBox } from '../graph/interval.ts'
import { compileExpression, isRenderCoordinate, type EvaluationBudget } from './evaluate.ts'
import type { RenderObject } from './renderTypes.ts'
import { GRAPH3D_LIMITS } from './limits.ts'
import { doubleIntegral, revolutionVolume, tangentPlane, type Rectangle3 } from './calculus3d.ts'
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
      return `Independent grid estimates (up to ${cells} cells) agree to a relative tolerance of ${formatNumber(GRAPH3D_LIMITS.constructionTolerance)}.`
    case 'partial':
      return 'Part of the rectangle is undefined; this estimate covers only the defined samples.'
    case 'undefined':
      return 'The expression is undefined on this rectangle.'
    case 'divergent':
      return 'Independent samples suggest a divergent boundary pole, so no finite value is reported.'
    case 'range-exceeded':
      return 'The calculation exceeds the supported numerical range; no value is shown.'
    default:
      return `Insufficient resolution for a reliable volume (up to ${cells} cells). Narrow the interval or simplify the expression.`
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

/** Use the expression's real numerical values, independently of mesh limits. */
function integrateExpression(ast: Node, rect: Rectangle3, context: ConstructionBuildContext) {
  return doubleIntegral((x, y) => evaluateIn(ast, { x, y }, context.bindings), rect, context.budget, {
    enclose: (box) => inspectBox(ast, {
      x: [box.x.min, box.x.max],
      y: [box.y.min, box.y.max],
    }, context.bindings).enclosure,
  })
}

const subtract = (a: Node, b: Node): Node => ({ t: 'bin', op: '-', a, b })

/**
 * Sample a field on an (n+1)² corner grid without using these points for the
 * integral. Unrenderable finite coordinates and undefined corners both leave a
 * mesh hole, but are separate explanations to the user.
 */
function sampleField(
  ast: Node,
  rect: { x: SceneInterval; y: SceneInterval },
  n: number,
  context: ConstructionBuildContext,
): { values: Float64Array; outsideDrawingRange: boolean } | null {
  const stride = n + 1
  const values = new Float64Array(stride * stride)
  let outsideDrawingRange = false
  const dx = (rect.x.max - rect.x.min) / n
  const dy = (rect.y.max - rect.y.min) / n
  for (let j = 0; j <= n; j += 1) {
    for (let i = 0; i <= n; i += 1) {
      if (!context.budget.spend()) return null
      const value = evaluateIn(ast, { x: rect.x.min + i * dx, y: rect.y.min + j * dy }, context.bindings)
      if (isRenderCoordinate(value)) {
        values[j * stride + i] = value
      } else {
        values[j * stride + i] = NaN
        outsideDrawingRange ||= Number.isFinite(value)
      }
    }
  }
  return { values, outsideDrawingRange }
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
        if (!(rect.x.min < rect.x.max && rect.y.min < rect.y.max)) {
          readouts.push({
            id: construction.id, kind: construction.kind, tone: 'warn',
            text: 'Each lower bound must be smaller than its upper bound.',
          })
          continue
        }
        const reference = construction.reference
        const integral = integrateExpression(subtract(ast, { t: 'num', v: reference }), rect, context)
        const samples = sampleField(ast, rect, n, context)
        const notes = [integralDetail(integral.status, integral.cells)]
        let geometryWarning = false
        if (!samples) {
          budgetExceeded = true
          geometryWarning = true
          notes.push('The work budget ran out before the volume could be drawn.')
        } else if (!isRenderCoordinate(reference)) {
          geometryWarning = true
          notes.push('The reference plane exceeds the drawing range, so no volume mesh is shown.')
        } else {
          const { values, outsideDrawingRange } = samples
          const bottom = new Float64Array(values.length).fill(reference)
          if (values.some(Number.isFinite)) {
            if (roomFor(context, values.length * 2, n * n * 4)) {
              const mesh = regionMesh(rect, n, values, bottom, true)
              if (mesh.triangles > 0) {
                objects.push({
                  kind: 'surface',
                  id: `con:${construction.id}:region`,
                  positions: mesh.positions,
                  indices: mesh.indices,
                  style: { color, opacity: 0.45, wireframe: false },
                  resolution: n,
                })
              } else {
                geometryWarning = true
                notes.push('Not enough neighboring points could be drawn to form a volume mesh.')
              }
            } else {
              budgetExceeded = true
              geometryWarning = true
              notes.push('There is no drawing budget left for this volume’s mesh.')
            }
          } else if (integral.status !== 'undefined' && !outsideDrawingRange) {
            geometryWarning = true
            notes.push('None of the mesh sample points could be drawn.')
          }
          if (outsideDrawingRange) {
            geometryWarning = true
            notes.push('Surface heights outside the drawing range are not drawn.')
          }
        }
        // Remove only floating-point noise on a nearly cancelling signed sum.
        const signed = Math.abs(integral.signed) <= 32 * Number.EPSILON * integral.geometric ? 0 : integral.signed
        if (integral.status === 'ordinary' &&
            integral.geometric - Math.abs(signed) > 1e-3 * integral.geometric) {
          notes.push('Positive and negative parts cancel in the signed result, not in geometric volume.')
        }
        const hasEstimate = integral.status === 'ordinary' || integral.status === 'partial'
        const referenceText = reference < 0 ? `(${formatNumber(reference)})` : formatNumber(reference)
        const equation = `∫∫(f − ${referenceText}) dA`
        readouts.push({
          id: construction.id,
          kind: construction.kind,
          text: hasEstimate
            ? `${equation} ≈ ${formatNumber(signed)} · geometric volume ≈ ${formatNumber(integral.geometric)}`
            : `${equation}: no volume estimate`,
          detail: notes.join(' '),
          tone: geometryWarning && integral.status === 'ordinary' ? 'warn' : integralTone(integral.status),
        })
      } else {
        const samples = sampleField(ast, rect, n, context)
        if (!samples) {
          budgetExceeded = true
          readouts.push({
            id: construction.id,
            kind: construction.kind,
            text: 'The work budget ran out before this patch was sampled.',
            tone: 'warn',
          })
          continue
        }
        const { values } = samples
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
      const integral = integrateExpression(subtract(firstAst, secondAst), rect, context)
      const firstSamples = sampleField(firstAst, rect, n, context)
      const secondSamples = firstSamples ? sampleField(secondAst, rect, n, context) : null
      if (!firstSamples || !secondSamples) {
        budgetExceeded = true
        readouts.push({
          id: construction.id,
          kind: construction.kind,
          text: 'The work budget ran out before this region was sampled.',
          tone: 'warn',
        })
        continue
      }
      const { values: firstValues } = firstSamples
      const { values: secondValues } = secondSamples
      const outsideDrawingRange = firstSamples.outsideDrawingRange || secondSamples.outsideDrawingRange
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
      if (definedCorners > 0 && roomFor(context, firstValues.length * 2, n * n * 4)) {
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
      const hasEstimate = integral.status === 'ordinary' || integral.status === 'partial'
      const detail = integralDetail(integral.status, integral.cells)
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: hasEstimate
          ? `∫∫ |f₁ − f₂| dA ≈ ${formatNumber(integral.geometric)}${crossings ? ` · signed ∫∫(f₁ − f₂) dA ≈ ${formatNumber(integral.signed)}` : ''}`
          : '∫∫ |f₁ − f₂| dA: no volume estimate',
        detail: [
          detail,
          crossings && 'The surfaces exchange order on this rectangle, so the signed value cancels and the geometric volume is the valid size.',
          outsideDrawingRange && 'Surface heights outside the drawing range are not drawn.',
        ].filter(Boolean).join(' '),
        tone: outsideDrawingRange && integral.status === 'ordinary' ? 'warn' : integralTone(integral.status),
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
