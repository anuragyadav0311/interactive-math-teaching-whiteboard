/**
 * Construction geometry — the 3D counterpart of `graph/constructions.ts`'s overlay.
 *
 * Each construction becomes (a) renderer-ready positions and indices, and (b) one
 * readout that states the approximation honestly: what was integrated, to what
 * tolerance, and whether any of it was refused or left incomplete. Meshes are
 * emitted as ordinary `RenderObject`s, so the same geometry reaches the canvas, the
 * collaboration echo and the PDF raster without a second path.
 */

import { constantOnBox } from '../graph/directionalSlope.ts'
import { evaluateIn, type Node } from '../graph/expr.ts'
import { inspectBox } from '../graph/interval.ts'
import { compileExpression, isRenderCoordinate, type EvaluationBudget } from './evaluate.ts'
import type { RenderObject } from './renderTypes.ts'
import { GRAPH3D_LIMITS } from './limits.ts'
import { doubleIntegral, revolutionVolume, tangentPlane, type Rectangle3 } from './calculus3d.ts'
import { buildRevolutionMesh } from './revolutionMesh.ts'
import {
  sceneConstructionColor,
  type SceneConstructionKind,
} from './constructions.ts'
import type { SceneDefinition, SceneInterval, SceneObject } from './spec.ts'
import { mathEstimate, type MathResultReadout } from '../graph/constructionResults.ts'

export interface ConstructionReadout extends MathResultReadout {
  kind: SceneConstructionKind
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

function estimateStatus(status: string, domain = 'rectangle'): string | undefined {
  switch (status) {
    case 'ordinary': return undefined
    case 'partial': return 'Partial estimate: defined samples only'
    case 'undefined': return `Undefined on this ${domain}`
    case 'divergent': return 'Likely divergent'
    case 'range-exceeded': return 'Outside the supported numerical range'
    default: return 'Insufficient resolution'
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
    const color = sceneConstructionColor(construction)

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
          result: {
            values: hasEstimate ? [
              ...mathEstimate('Signed integral', signed, formatNumber),
              ...mathEstimate('Geometric volume', integral.geometric, formatNumber),
            ] : [],
            compactCount: 2,
            status: hasEstimate ? undefined : 'No volume estimate',
            context: `x × y: ${formatInterval(rect)} · relative to z = ${formatNumber(reference)}`,
            compactContext: `x × y: ${formatInterval(rect)} · z = ${formatNumber(reference)} · ${source.label ?? 'z = ' + source.expression}`,
            formula: equation,
            caveat: estimateStatus(integral.status) ?? (geometryWarning ? 'The drawing does not show the entire region.' : undefined),
          },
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
      const { status, geometric } = integral
      const signed = Math.abs(integral.signed) <= 32 * Number.EPSILON * geometric ? 0 : integral.signed
      const hasEstimate = status === 'ordinary' || status === 'partial'
      let comparison = ''
      if (status === 'ordinary') {
        // The same positive quadrature weights produce both sums. A gap
        // between geometric and |signed| measures cancellation in the
        // samples, not continuity or a geometric intersection.
        if (geometric === 0) {
          comparison = 'The estimated geometric volume is zero; this does not prove the surfaces coincide.'
        } else if (geometric - Math.abs(signed) > GRAPH3D_LIMITS.constructionTolerance * geometric) {
          comparison = 'The sampled height differences have both signs, so some contributions cancel in the signed estimate. This does not by itself prove an intersection.'
        } else {
          comparison = `The ${signed > 0 ? 'first' : 'second'} surface is higher on average in the samples.`
        }
      }
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: hasEstimate
          ? `∫∫ |f₁ − f₂| dA ≈ ${formatNumber(geometric)} · signed ∫∫(f₁ − f₂) dA ≈ ${formatNumber(signed)}`
          : '∫∫ |f₁ − f₂| dA: no volume estimate',
        detail: [
          status === 'undefined' ? 'The height difference is undefined on this rectangle.' : integralDetail(status, integral.cells),
          comparison,
          outsideDrawingRange && 'Surface heights outside the drawing range are not drawn.',
        ].filter(Boolean).join(' '),
        tone: outsideDrawingRange && integral.status === 'ordinary' ? 'warn' : integralTone(integral.status),
        result: {
          values: hasEstimate ? [
            ...mathEstimate('Geometric volume', geometric, formatNumber),
            ...mathEstimate('Signed integral', signed, formatNumber),
          ] : [],
          compactCount: 2,
          status: hasEstimate ? undefined : 'No volume estimate',
          context: `x × y: ${formatInterval(rect)} · first surface minus second`,
          compactContext: `x × y: ${formatInterval(rect)} · ${first.label ?? first.expression} vs ${second.label ?? second.expression}`,
          formula: '∫∫ |f₁ − f₂| dA',
          caveat: estimateStatus(integral.status) ?? (outsideDrawingRange ? 'The drawing does not show the entire region.' : undefined),
        },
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
      const { mesh, warning } = result.sections.length > 0 && result.volume > 0
        ? buildRevolutionMesh(construction.axis, result.sections, GRAPH3D_LIMITS.constructionRevolutionTheta, context.roomForGeometry())
        : { mesh: null, warning: undefined }
      if (mesh) {
        context.record(mesh.positions.length / 3, mesh.indices.length / 3)
        objects.push({
          kind: 'surface',
          id: `con:${construction.id}:solid`,
          ...mesh,
          style: { color, opacity: 0.4, wireframe: false },
        })
      }
      const formula = construction.axis === 'x' ? 'π∫ y² |dx|' : '2π∫ r · occupied height dr'
      const method = construction.axis === 'x' ? 'Disks' : 'Shells count overlapping heights once'
      const detail = result.reason ?? `${method}; independent grids agree (up to ${result.samples} profile samples).`
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: Number.isFinite(result.volume)
          ? `Volume of revolution ${formula} ≈ ${formatNumber(result.volume)}`
          : 'No volume is reported for this revolution.',
        detail: warning ? `${detail} ${warning}` : detail,
        tone: result.status === 'ordinary' && !warning ? 'ok'
          : ['ordinary', 'partial', 'unresolved'].includes(result.status) ? 'warn' : 'error',
        result: {
          values: mathEstimate('Volume of revolution', result.volume, formatNumber),
          status: Number.isFinite(result.volume) ? undefined : 'No volume estimate',
          formula,
          context: `About the ${construction.axis}-axis · t: ${formatNumber(interval.min)} to ${formatNumber(interval.max)}`,
          compactContext: `${construction.axis}-axis · t: ${formatNumber(interval.min)} to ${formatNumber(interval.max)}`,
          caveat: result.status === 'ordinary' ? warning : result.status === 'unsupported'
            ? result.reason ?? 'Unsupported profile' : estimateStatus(result.status, 'interval'),
        },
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
    const field = (x:number,y:number) => evaluateIn(ast,{x,y},context.bindings)
    const plane = tangentPlane(field, construction.at.x, construction.at.y, context.budget, {
      domain: source.domain, establishedFlat: h => constantOnBox(ast, {
        x:[construction.at.x-h,construction.at.x+h], y:[construction.at.y-h,construction.at.y+h],
      }, context.bindings),
    })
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
      const drawable = positions.every(isRenderCoordinate)
      if (!drawable || !roomFor(context, 5, 2)) {
        if (drawable) budgetExceeded = true
        const status = drawable ? 'Drawing budget reached' : 'Outside the supported drawing range'
        readouts.push({id:construction.id, kind:construction.kind, tone:'warn',
          text:status + '; no tangent plane is drawn.', result:{status}})
        continue
      }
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
      const equation = `z ≈ ${formatNumber(plane.z0)} + ${formatNumber(plane.fx)}(x − ${formatNumber(x0)}) + ${formatNumber(plane.fy)}(y − ${formatNumber(y0)})`
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: equation,
        detail: `∂z/∂x ≈ ${formatNumber(plane.fx)}, ∂z/∂y ≈ ${formatNumber(plane.fy)} — a numerical estimate checked across local scales and directions, not a proof.`,
        tone: 'ok',
        result: {
          values: [...mathEstimate('Slope ∂z/∂x', plane.fx, formatNumber), ...mathEstimate('Slope ∂z/∂y', plane.fy, formatNumber)],
          compactCount: 2,
          context: `At (${formatNumber(x0)}, ${formatNumber(y0)})`,
          compactContext: `At (${formatNumber(x0)}, ${formatNumber(y0)})`,
          formula: equation,
        },
      })
    } else {
      readouts.push({
        id: construction.id,
        kind: construction.kind,
        text: plane.reason ?? 'No tangent plane is shown here.',
        result: {status: plane.reason ?? 'No tangent plane is shown here.', context: `At (${formatNumber(construction.at.x)}, ${formatNumber(construction.at.y)})`},
        detail: 'Partial derivatives are only reported where they resolve reliably.',
        tone: plane.status === 'undefined' ? 'error' : 'warn',
      })
    }
  }

  return { objects, readouts, budgetExceeded }
}
