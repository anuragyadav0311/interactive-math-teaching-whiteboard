/** Range enclosures of the safe AST over real-valued variable intervals. */
import { CONSTANTS, type Node } from './expr.ts'

export type Range = readonly [min: number, max: number]
const unbounded: Range = [-Infinity, Infinity]

function bounds(...values: number[]): Range {
  return values.some(Number.isNaN) ? unbounded : [Math.min(...values), Math.max(...values)]
}

function hasPhase(min: number, max: number, offset: number, period: number): boolean {
  return Math.ceil((min - offset) / period) <= Math.floor((max - offset) / period)
}

export function inspectInterval(
  ast: Node,
  min: number,
  max: number,
  bindings: Readonly<Record<string, number>>,
) {
  return inspectBox(ast, { x: [min, max] }, bindings)
}

export function inspectBox(
  ast: Node,
  variables: Readonly<Record<string, Range>>,
  bindings: Readonly<Record<string, number>>,
) {
  let boundary = false
  let phaseSpan = 0
  let numeric = false

  function range(node: Node): Range | null {
    switch (node.t) {
      case 'num': return [node.v, node.v]
      case 'const': return [CONSTANTS[node.name], CONSTANTS[node.name]]
      case 'var': return variables[node.name] ?? null
      case 'param': {
        const value = bindings[node.name]
        return Number.isFinite(value) ? [value, value] : null
      }
      case 'neg': {
        const part = range(node.a)
        return part && [-part[1], -part[0]]
      }
      case 'bin': {
        const left = range(node.a)
        const right = range(node.b)
        if (!left || !right) return null
        const [a, b] = left
        const [c, d] = right
        switch (node.op) {
          case '+': return bounds(a + c, b + d)
          case '-': return bounds(a - d, b - c)
          case '*': return bounds(a * c, a * d, b * c, b * d)
          case '/':
            if (c === 0 && d === 0) return null
            if (c <= 0 && d >= 0) {
              boundary = true
              return unbounded
            }
            return bounds(a / c, a / d, b / c, b / d)
          case '^': {
            if (c === d && Number.isInteger(c)) {
              if (c === 0) return [1, 1]
              if (c < 0 && a <= 0 && b >= 0) {
                if (a === b) return null
                boundary = true
                return unbounded
              }
              return c > 0 && c % 2 === 0 && a <= 0 && b >= 0
                ? [0, Math.max(a ** c, b ** c)]
                : bounds(a ** c, b ** c)
            }
            // x^x on a positive base is continuous. Negative bases with a
            // varying exponent can have isolated real values, but no certified run.
            if (b < 0 && c === d) return null
            if (a < 0 || (a === 0 && c <= 0)) {
              boundary = true
              return unbounded
            }
            // a^c = exp(c*ln(a)); extrema for a box of positive bases/exponents
            // occur at corners, with zero allowed for positive exponents.
            return bounds(a ** c, a ** d, b ** c, b ** d)
          }
        }
        break
      }
      case 'call': {
        const part = range(node.a)
        if (!part) return null
        const [a, b] = part
        switch (node.name) {
          case 'sqrt':
            if (b < 0) return null
            boundary ||= a < 0
            return [Math.sqrt(Math.max(a, 0)), Math.sqrt(b)]
          case 'ln':
          case 'log': {
            if (b <= 0) return null
            boundary ||= a <= 0
            const log = node.name === 'ln' ? Math.log : Math.log10
            return [a <= 0 ? -Infinity : log(a), log(b)]
          }
          case 'asin':
          case 'acos': {
            if (b < -1 || a > 1) return null
            boundary ||= a < -1 || b > 1
            const fn = node.name === 'asin' ? Math.asin : Math.acos
            return bounds(fn(Math.max(a, -1)), fn(Math.min(b, 1)))
          }
          case 'floor':
          case 'ceil': {
            const round = node.name === 'floor' ? Math.floor : Math.ceil
            const lo = round(a)
            const hi = round(b)
            boundary ||= lo !== hi
            return [lo, hi]
          }
          case 'abs':
            return a <= 0 && b >= 0 ? [0, Math.max(-a, b)] : bounds(Math.abs(a), Math.abs(b))
          case 'exp': return [Math.exp(a), Math.exp(b)]
          case 'atan': return [Math.atan(a), Math.atan(b)]
          case 'sin':
          case 'cos':
          case 'tan': {
            const name = node.name
            if (!Number.isFinite(a) || !Number.isFinite(b) || Math.max(Math.abs(a), Math.abs(b)) >= 2 ** 48) {
              numeric = true
              return unbounded
            }
            phaseSpan = Math.max(phaseSpan, b - a)
            if (name === 'tan') {
              if (hasPhase(a, b, Math.PI / 2, Math.PI)) {
                boundary = true
                return unbounded
              }
              return bounds(Math.tan(a), Math.tan(b))
            }
            const fn = name === 'sin' ? Math.sin : Math.cos
            const peak = name === 'sin' ? Math.PI / 2 : 0
            const period = 2 * Math.PI
            const [lo, hi] = bounds(fn(a), fn(b))
            return [
              hasPhase(a, b, peak + Math.PI, period) ? -1 : lo,
              hasPhase(a, b, peak, period) ? 1 : hi,
            ]
          }
        }
      }
    }
    return unbounded
  }

  const enclosure = range(ast)
  return { enclosure, boundary, phaseSpan, numeric }
}


/** Slope and intercept for the affine subset. Decline instead of inferring frequency from samples. */
function affine(node: Node, bindings: Readonly<Record<string, number>>): Range | null {
  switch (node.t) {
    case 'num': return [0, node.v]
    case 'const': return [0, CONSTANTS[node.name]]
    case 'param': return Number.isFinite(bindings[node.name]) ? [0, bindings[node.name]] : null
    case 'var': return [1, 0]
    case 'call': return null
    case 'neg': {
      const argument = affine(node.a, bindings)
      return argument && [-argument[0], -argument[1]]
    }
    case 'bin': {
      const left = affine(node.a, bindings)
      const right = affine(node.b, bindings)
      if (!left || !right) return null
      const [a, b] = left
      const [c, d] = right
      switch (node.op) {
        case '+': return [a + c, b + d]
        case '-': return [a - c, b - d]
        case '*':
          if (a !== 0 && c !== 0) return null
          return [a * d + c * b, b * d]
        case '/': return c === 0 && d !== 0 ? [a / d, b / d] : null
        case '^': return null
      }
    }
  }
}

export function harmonicSpan(
  ast: Node,
  min: number,
  max: number,
  bindings: Readonly<Record<string, number>>,
): number | null {
  if (ast.t !== 'call' || (ast.name !== 'sin' && ast.name !== 'cos')) return null
  const angle = affine(ast.a, bindings)
  if (!angle) return null
  const [slope, intercept] = angle
  const maximumAngle = Math.max(Math.abs(slope * min + intercept), Math.abs(slope * max + intercept))
  return maximumAngle < 2 ** 48 ? Math.abs(slope * (max - min)) : null
}
