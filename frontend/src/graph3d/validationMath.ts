import { type Node } from '../graph/expr.ts'
import { inspectBox, type Range } from '../graph/interval.ts'

/** A structural proof. Parameters can occur anywhere in a scalar coefficient. */
function degree(ast: Node): number {
  switch (ast.t) {
    case 'var': return 1
    case 'num':
    case 'const':
    case 'param': return 0
    case 'neg': return degree(ast.a)
    case 'call': return degree(ast.a) === 0 ? 0 : 2
    case 'bin': {
      const left = degree(ast.a)
      const right = degree(ast.b)
      if (left === 0 && right === 0) return 0
      switch (ast.op) {
        case '+':
        case '-': return Math.max(left, right)
        case '*': return left + right
        case '/': return right === 0 ? left : 2
        case '^': return ast.b.t === 'num' && ast.b.v === 1 ? left : 2
      }
    }
  }
}

export const isAffinePlane = (ast: Node) => degree(ast) <= 1

// Restrict save-time proofs to a small arithmetic subset shared with Python.
// Uncertain or parameter-dependent expressions remain admissible and are sampled
// by the renderer. A grid that found no point is never a proof.
function supportsDomainProof(ast: Node): boolean {
  switch (ast.t) {
    case 'param': return false
    case 'neg': return supportsDomainProof(ast.a)
    case 'call': return ['sqrt', 'ln', 'log'].includes(ast.name) && supportsDomainProof(ast.a)
    case 'bin':
      if (ast.op === '^' && !(ast.b.t === 'num' && ast.b.v === 2)) return false
      return supportsDomainProof(ast.a) && supportsDomainProof(ast.b)
    default: return true
  }
}

export function provedUndefined(ast: Node, box: Readonly<Record<string, Range>>): boolean {
  const ranges = Object.values(box)
  return ranges.every(([min, max]) => Number.isFinite(min) && min < max) &&
    supportsDomainProof(ast) && inspectBox(ast, box, {}).enclosure === null
}
