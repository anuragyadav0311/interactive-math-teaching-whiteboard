/**
 * The bridge between the production parser and a two-variable expression.
 *
 * **The production parser is used unmodified.** `frontend/src/graph/expr.ts` is
 * imported directly — no copy, no fork, no second grammar. That is deliberate: the
 * M8.1 security argument is that 3D introduces no new execution mechanism, and the
 * only way to demonstrate it is to run the real parser.
 *
 * The catch: `expr.ts` knows exactly one independent variable, `x`. M8.1 §2.2
 * proposed an additive `variables` argument, and that change is not in this batch
 * because it touches the Python mirror and the shared corpus. So the prototype
 * bridges instead:
 *
 *   z = sin(x)*cos(y)   →   parse "sin(x)*cos(v3d0)" with v3d0 declared as a
 *                           parameter, then evaluate with { v3d0: y }
 *
 * This is **prototype-only scaffolding, and it is the limitation M8.1 §9.1
 * flagged**: `y` becomes a `{t:'param'}` node rather than a `{t:'var'}` node, so
 * the AST is not the AST production will produce, and validation must reject a
 * user parameter named `v3d0`. M8.3 replaces this file with the additive
 * `variables` argument on both sides of the contract.
 *
 * Renaming is identifier-aware: `xy` stays `xy` (and the parser rejects it, which
 * is correct), and `2e3` is untouched.
 */

import {
  evaluate,
  normaliseExpression,
  parseExpression,
  type Node,
} from '../../../frontend/src/graph/expr.ts'

const BRIDGE = 'v3d0'

export type Bindings = Record<string, number>

export interface Compiled3D {
  /** Evaluate with both variables and the declared parameter values. */
  evaluate: (first: number, second: number, bindings?: Bindings) => number
  /** Canonical S-expression, for display and error reporting. */
  sexpr: string
  /** The text actually parsed, after the bridge rename. */
  parsed: string
  nodeCount: number
  depth: number
}

/** Rename one identifier, without touching numbers, substrings or other names. */
export function renameIdentifier(source: string, from: string, to: string): string {
  let out = ''
  let index = 0
  while (index < source.length) {
    const char = source[index]
    if (/[A-Za-z_]/.test(char)) {
      let end = index
      while (end < source.length && /[A-Za-z0-9_]/.test(source[end])) end += 1
      const name = source.slice(index, end)
      out += name === from ? to : name
      index = end
      continue
    }
    out += char
    index += 1
  }
  return out
}

function bridgeNameFor(parameters: readonly string[]): string {
  if (!parameters.includes(BRIDGE)) return BRIDGE
  let suffix = 1
  while (parameters.includes(`${BRIDGE}${suffix}`)) suffix += 1
  return `${BRIDGE}${suffix}`
}

function compile(
  source: string,
  secondVariable: string,
  parameters: readonly string[],
  firstVariableValue: number | null,
): Compiled3D {
  const name = bridgeNameFor(parameters)
  const renamed = renameIdentifier(normaliseExpression(source), secondVariable, name)
  const parsed = parseExpression(renamed, [...parameters, name])
  const ast: Node = parsed.ast
  return {
    evaluate: (first: number, second: number, bindings: Bindings = {}) =>
      evaluate(ast, firstVariableValue ?? first, { ...bindings, [name]: second }),
    sexpr: parsed.sexpr,
    parsed: renamed,
    nodeCount: parsed.nodeCount,
    depth: parsed.depth,
  }
}

/** `z = f(x, y)` — `y` becomes the bridged second variable. */
export function compileSurface(source: string, parameters: readonly string[] = []): Compiled3D {
  return compile(source, 'y', parameters, null)
}

export interface CompiledCurve {
  /** Evaluate at `t`. `t` is the only variable a curve expression may use. */
  evaluateT: (t: number, bindings?: Bindings) => number
  sexpr: string
  parsed: string
  nodeCount: number
  depth: number
}

/**
 * `x(t), y(t), z(t)` — `t` becomes the bridged second variable.
 *
 * The first variable is bound to `NaN`, so a stray `x` in a curve expression
 * produces an undefined point (a gap) rather than a silent zero. The returned
 * `evaluateT` takes `t` directly, so a caller cannot accidentally pass the
 * arguments in the wrong order — which is exactly the bug this signature fixes.
 */
export function compileCurveExpression(
  source: string,
  parameters: readonly string[] = [],
): CompiledCurve {
  const compiled = compile(source, 't', parameters, Number.NaN)
  return {
    evaluateT: (t: number, bindings: Bindings = {}) => compiled.evaluate(Number.NaN, t, bindings),
    sexpr: compiled.sexpr,
    parsed: compiled.parsed,
    nodeCount: compiled.nodeCount,
    depth: compiled.depth,
  }
}
