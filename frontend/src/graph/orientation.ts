import { parseExpression, type Node } from './expr.ts'
import type { GraphCurve, GraphView, IndependentVariable } from '../types/graph.ts'

export function independentVariable(curve: Pick<GraphCurve, 'independentVariable'> | undefined): IndependentVariable {
  return curve?.independentVariable ?? 'x'
}

export function dependentVariable(curve: Pick<GraphCurve, 'independentVariable'>): IndependentVariable {
  return independentVariable(curve) === 'x' ? 'y' : 'x'
}

export function curveEquation(curve: GraphCurve): string {
  return `${dependentVariable(curve)} = ${curve.expression}`
}

export function curveDisplayName(curve: GraphCurve): string {
  const name = curve.label?.trim()
  return name ? `${name} (${curveEquation(curve)})` : curveEquation(curve)
}

export function transposeView(view: GraphView): GraphView {
  return { ...view, xMin: view.yMin, xMax: view.yMax, yMin: view.xMin, yMax: view.xMax }
}

/** The scalar numerical kernels use a single internal variable x. Parse with
 * the actual independent variable first, then bind that variable to the kernel's
 * scalar slot. Parameters and source expressions are never rewritten. */
export function parseScalarCurve(expression: string, parameters: readonly string[], variable: IndependentVariable): Node {
  const source = parseExpression(expression, parameters, { variables: [variable] }).ast
  if (variable === 'x') return source
  function bind(node: Node): Node {
    switch (node.t) {
      case 'var': return { t: 'var', name: 'x' }
      case 'bin': return { ...node, a: bind(node.a), b: bind(node.b) }
      case 'neg':
      case 'call': return { ...node, a: bind(node.a) }
      default: return node
    }
  }
  return bind(source)
}
