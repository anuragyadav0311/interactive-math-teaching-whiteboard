import type { Node } from './expr.ts'
import { inspectBox, type Range } from './interval.ts'

/** Finite directional witnesses. These test local consistency; no finite stencil proves differentiability. */
export type Direction = readonly [dx: number, dy: number]
export const LINE_DIRECTIONS: readonly Direction[] = [[1, 0]]
const root5 = Math.sqrt(5)
export const PLANE_DIRECTIONS: readonly Direction[] = [
  [1, 0], [0, 1], [Math.SQRT1_2, Math.SQRT1_2], [2 / root5, -1 / root5], [1 / root5, 2 / root5],
]
const STEP_RATIO = Math.SQRT2 - 1
const MAX_LEVELS = 20
export const MAX_TANGENT_SAMPLES = 1 + 2 * PLANE_DIRECTIONS.length * MAX_LEVELS
interface Sample { left: number; right: number; noise: number }
export type SlopeWitness = {status: 'settled'; slopes: number[]; error: number}
  | {status: 'corner' | 'undecided' | 'budget'}

/**
 * At every radius, estimate each directional derivative from both sides. The
 * symmetric slope removes the first-order curvature term; extrapolate once
 * across noncommensurate scales and check independent oblique directions
 * against the axial gradient. A corner's two distinct one-sided limits do
 * not get closer as the radius shrinks. Never classify a corner from a single
 * disagreement. Height enters only the roundoff estimate for subtraction,
 * never the tolerance for actual local shape.
 */
export function localSlopeWitness(input: {
  centre: number; radius: number; directions: readonly Direction[];
  sample: (direction: Direction, distance: number) => number;
  exhausted: () => boolean; exactSlope?: number; establishedFlat?: boolean | ((h: number) => boolean);
  admissible?: (radius: number) => boolean;
}): SlopeWitness {
  const {centre, directions} = input
  let h = input.radius
  let previous: Sample[] | undefined
  let previousPrediction: number[] | undefined
  let inAgreement = 0, persistentSplit = 0, longestSplit = 0
  for (let level = 0; level < MAX_LEVELS; level++, h *= STEP_RATIO) {
    if (input.exhausted()) return {status: 'budget'}
    if (!(h > 0) || !Number.isFinite(h)) break
    if (input.admissible && !input.admissible(h)) {
      previous = undefined; previousPrediction = undefined; inAgreement = 0
      continue
    }
    const now: Sample[] = []
    for (const d of directions) {
      const l = input.sample(d, -h), r = input.sample(d, h)
      const left = (centre - l) / h, right = (r - centre) / h
      if (!Number.isFinite(left) || !Number.isFinite(right)) break
      const noise = 4 * Number.EPSILON * Math.max(Math.abs(centre), Math.abs(l), Math.abs(r)) / h
      now.push({left, right, noise})
    }
    if (input.exhausted()) return {status: 'budget'}
    if (now.length !== directions.length) {
      previous = undefined; previousPrediction = undefined; inAgreement = 0
      continue
    }
    if (previous) {
      let stable = true, split = false, resolvedVariation = false, worst = 0
      const predictions: number[] = [], errors: number[] = []
      for (let j = 0; j < now.length; j++) {
        const n = now[j]!, p = previous[j]!
        const midpoint = (n.left + n.right) / 2, oldMid = (p.left + p.right) / 2
        const extrapolated = (midpoint - STEP_RATIO ** 2 * oldMid) / (1 - STEP_RATIO ** 2)
        const left = (n.left - STEP_RATIO * p.left) / (1 - STEP_RATIO)
        const right = (n.right - STEP_RATIO * p.right) / (1 - STEP_RATIO)
        const local = Math.max(Math.abs(n.left), Math.abs(n.right), Math.abs(p.left), Math.abs(p.right))
        const roundoff = 4 * (n.noise + p.noise) + 16 * Number.EPSILON * local
        const allowance = 5e-7 * local + roundoff
        const gap = n.right - n.left, oldGap = p.right - p.left
        if (Math.max(Math.abs(n.left),Math.abs(n.right)) > 8 * n.noise) resolvedVariation = true
        if (Math.abs(gap) > 8 * roundoff && Math.abs(gap - oldGap) < .08 * Math.abs(gap) &&
          Math.max(Math.abs(n.left-p.left),Math.abs(n.right-p.right)) < .15 * Math.abs(gap)) split = true
        const error = Math.max(Math.abs(right - left), Math.abs(extrapolated - midpoint),
          previousPrediction ? Math.abs(extrapolated - previousPrediction[j]!) : Infinity)
        if (!Number.isFinite(extrapolated) || error > allowance || Math.abs(gap) > .8 * Math.abs(oldGap) + roundoff) stable = false
        predictions.push(extrapolated); errors.push(allowance); worst = Math.max(worst,error)
      }
      for (let j = 2; j < now.length; j++) {
        const [dx,dy] = directions[j]!
        const disagreement = Math.abs(predictions[j]! - dx * predictions[0]! - dy * predictions[1]!)
        if (disagreement > errors[j]! + Math.abs(dx) * errors[0]! + Math.abs(dy) * errors[1]!) stable = false
        worst = Math.max(worst,disagreement)
      }
      if (input.exactSlope !== undefined &&
        Math.abs(predictions[0]! - input.exactSlope) > errors[0]!) stable = false
      persistentSplit = split ? persistentSplit + 1 : 0
      longestSplit = Math.max(longestSplit,persistentSplit)
      // A large offset can erase every observed change. Flat samples alone
      // cannot promote an opaque field (or a previously rejected cusp) to a plane.
      if (!resolvedVariation && input.exactSlope !== 0) {
        const flat = typeof input.establishedFlat === 'function' ? input.establishedFlat(h) : input.establishedFlat
        if (!flat) stable = false
      }
      inAgreement = stable && !split ? inAgreement + 1 : 0
      if (inAgreement >= 2) return {status:'settled', slopes:predictions.slice(0,directions.length===1?1:2), error:worst}
      previousPrediction = predictions
    }
    previous = now
  }
  return {status:longestSplit>=3 && input.exactSlope===undefined ? 'corner' : 'undecided'}
}

/** Prove a simple locally constant branch from its syntax, not from all
 * samples being equal after floating-point cancellation at a large offset. */
export function constantOnBox(ast: Node, box: Readonly<Record<string, Range>>, bindings: Readonly<Record<string,number>>): boolean {
  switch (ast.t) {
    case 'num': case 'const': case 'param': return true
    case 'var': return false
    case 'neg': return constantOnBox(ast.a,box,bindings)
    case 'bin': return constantOnBox(ast.a,box,bindings) && constantOnBox(ast.b,box,bindings)
    case 'call': {
      if (ast.name === 'floor' || ast.name === 'ceil') {
        const {enclosure,boundary,numeric} = inspectBox(ast.a,box,bindings)
        if (!enclosure || boundary || numeric || !enclosure.every(Number.isFinite)) return false
        const step = ast.name === 'floor' ? Math.floor : Math.ceil
        return step(enclosure[0]) === step(enclosure[1])
      }
      return constantOnBox(ast.a,box,bindings)
    }
  }
}
