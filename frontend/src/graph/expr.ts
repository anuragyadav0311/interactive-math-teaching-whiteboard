/**
 * The restricted expression grammar — the TypeScript mirror of
 * `backend/app/graphs/parser.py`.
 *
 * There is no `eval`, `new Function`, `Function`, template-generated source or
 * import anywhere in this file, and the output is a plain tree of objects that
 * the sampler walks. The production CSP would refuse `eval` anyway; this parser
 * is the primary control, not the CSP.
 *
 * The two implementations must agree, and they are held to that by one shared
 * corpus (`backend/tests/fixtures/expression-corpus.json`) read by both test
 * suites. If precedence or an error code drifts, one side fails CI.
 *
 * **One grammar, several variable sets (M8.3).** A 2D curve is `y = f(x)`; a 3D
 * surface is `z = f(x, y)`; a parametric curve is `x(t), y(t), z(t)`; a point has
 * no variable at all. Rather than grow a second parser, `parseExpression` takes
 * the variable names its caller allows. The default is `['x']`, so every 2D
 * expression parses to exactly the same tree and the same S-expression as before
 * this existed — the shared corpus is what proves it.
 */

import { ExpressionError, type GraphError } from './errors.ts'
import { GRAPH_LIMITS } from './limits.ts'
import { ambiguousMathSpan,notationMessage } from './notation.ts'

/** The 2D independent variable. Kept as a name for the 2D call sites. */
export const INDEPENDENT_VARIABLE = 'x'

/** What a 2D graph is parsed against, and the default for every caller. */
export const DEFAULT_VARIABLES: readonly string[] = [INDEPENDENT_VARIABLE]

export const FUNCTIONS: readonly string[] = [
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'sqrt',
  'abs',
  'ln',
  'log',
  'exp',
  'floor',
  'ceil',
]

export const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
}

/**
 * Names a parameter may never take **in a 2D graph**: the variable, the
 * constants and the functions.
 *
 * Deliberately computed from the 2D variable set and not from a global list of
 * every variable the app knows. `y` and `t` are still legal parameter names in a
 * 2D graph, because they were before M8.3 and a stored lesson may rely on it.
 * `reservedNamesFor` is the same rule for any other variable set.
 */
export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  ...DEFAULT_VARIABLES,
  ...Object.keys(CONSTANTS),
  ...FUNCTIONS,
])

/** The names a parameter may not take, for the variable set in use. */
export function reservedNamesFor(variables: readonly string[]): ReadonlySet<string> {
  return new Set([...variables, ...Object.keys(CONSTANTS), ...FUNCTIONS])
}

const IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{0,15}$/

const LOOKALIKES: Array<[string, string]> = [
  ['\u2212', '-'],
  ['\u2013', '-'],
  ['\u2014', '-'],
  ['\u00d7', '*'],
  ['\u00b7', '*'],
  ['\u22c5', '*'],
  ['\u00f7', '/'],
  ['\u2044', '/'],
  ['\u03c0', 'pi'],
  ['\u00b2', '^2'],
  ['\u00b3', '^3'],
  ['\u00a0', ' '],
  ['\u2009', ' '],
]

export type Node =
  | { t: 'num'; v: number }
  | { t: 'const'; name: string }
  /** `name` is one of the variable names the caller allowed. */
  | { t: 'var'; name: string }
  | { t: 'param'; name: string }
  | { t: 'neg'; a: Node }
  | { t: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Node; b: Node }
  | { t: 'call'; name: string; a: Node }

export interface ParsedExpression {
  ast: Node
  /** Canonical S-expression. Used for display and for corpus parity. */
  sexpr: string
  nodeCount: number
  depth: number
  normalised: string
  /** Original input and exact numeral tokens before binary64 conversion. */
  source: string
  numeralLexemes: readonly string[]
  /** The variable names this parse was allowed to use, in declaration order. */
  variables: readonly string[]
}

export interface ParseOptions {
  /**
   * The variable names the expression may reference. Defaults to `['x']`, which
   * is the 2D contract. An empty list means "no variables", which is how a 3D
   * point is written: `(1.5, -2, 3)` cannot depend on anything.
   */
  variables?: readonly string[]
  /** Explicitly request the new-entry guard. Old lesson graphs remain v1. */
  authoring?: true
}

interface Token {
  k: 'num' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma' | 'eof'
  v: string
  pos: number
  len: number
}

function fail(
  code: GraphError['code'],
  message: string,
  position?: number,
  length?: number,
): never {
  throw new ExpressionError({ code, message, position, length })
}

export function normaliseExpression(raw: string): string {
  let text = raw
  for (const [from, to] of LOOKALIKES) {
    if (text.includes(from)) text = text.split(from).join(to)
  }
  return text
}

export function authoringNotationError(raw:string):GraphError|null {
  const span=ambiguousMathSpan(raw)
  return span?{code:'AMBIGUOUS_NOTATION',message:notationMessage,position:span.start,length:span.end-span.start}:null
}

export function isLegalParameterName(name: string): boolean {
  return IDENTIFIER_PATTERN.test(name)
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const n = text.length

  while (i < n) {
    const ch = text[i]

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i += 1
      continue
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const start = i
      while (i < n && /[0-9]/.test(text[i])) i += 1
      if (i < n && text[i] === '.') {
        // "5." is not a number: it would make "2.x" parse as 2*x, which is a
        // worse surprise than an error.
        if (i + 1 >= n || !/[0-9]/.test(text[i + 1])) {
          fail(
            'UNEXPECTED_CHARACTER',
            'A decimal point must be followed by a digit.',
            i,
            1,
          )
        }
        i += 1
        while (i < n && /[0-9]/.test(text[i])) i += 1
      }
      // Exponent form requires a digit, so "2e" stays 2*e.
      if (
        i < n &&
        (text[i] === 'e' || text[i] === 'E') &&
        i + 1 < n &&
        (/[0-9]/.test(text[i + 1]) ||
          ((text[i + 1] === '+' || text[i + 1] === '-') &&
            i + 2 < n &&
            /[0-9]/.test(text[i + 2])))
      ) {
        i += 1
        if (text[i] === '+' || text[i] === '-') i += 1
        while (i < n && /[0-9]/.test(text[i])) i += 1
      }
      tokens.push({ k: 'num', v: text.slice(start, i), pos: start, len: i - start })
      continue
    }

    if (/[a-zA-Z_]/.test(ch)) {
      const start = i
      while (i < n && /[a-zA-Z0-9_]/.test(text[i])) i += 1
      tokens.push({ k: 'ident', v: text.slice(start, i), pos: start, len: i - start })
      continue
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ k: 'op', v: ch, pos: i, len: 1 })
      i += 1
      continue
    }
    if (ch === '(') {
      tokens.push({ k: 'lparen', v: ch, pos: i, len: 1 })
      i += 1
      continue
    }
    if (ch === ')') {
      tokens.push({ k: 'rparen', v: ch, pos: i, len: 1 })
      i += 1
      continue
    }
    if (ch === ',') {
      tokens.push({ k: 'comma', v: ch, pos: i, len: 1 })
      i += 1
      continue
    }

    fail(
      'UNEXPECTED_CHARACTER',
      `Unexpected character ${JSON.stringify(ch)}. Only numbers, x, declared parameters, the listed functions and + - * / ^ ( ) are allowed.`,
      i,
      1,
    )
  }

  tokens.push({ k: 'eof', v: '', pos: n, len: 0 })
  return tokens
}

function formatNumber(value: number): string {
  // Canonical display/transport text for the bounded binary64 AST, not exact decimal evidence.
  return String(value)
}

class Parser {
  private index = 0
  private nodes = 0
  private maxDepth = 0
  private readonly tokens: Token[]
  private readonly parameters: ReadonlySet<string>
  private readonly variables: ReadonlySet<string>

  constructor(tokens: Token[], parameters: ReadonlySet<string>, variables: ReadonlySet<string>) {
    this.tokens = tokens
    this.parameters = parameters
    this.variables = variables
  }

  private peek(): Token {
    return this.tokens[this.index]
  }

  private advance(): Token {
    return this.tokens[this.index++]
  }

  private node<T extends Node>(node: T, depth: number): T {
    this.nodes += 1
    if (this.nodes > GRAPH_LIMITS.maxAstNodes) {
      fail(
        'AST_TOO_LARGE',
        `This expression is too complex (limit ${GRAPH_LIMITS.maxAstNodes} elements).`,
      )
    }
    if (depth > this.maxDepth) this.maxDepth = depth
    return node
  }

  private enter(depth: number): void {
    if (depth > GRAPH_LIMITS.maxAstDepth) {
      fail(
        'AST_TOO_DEEP',
        `This expression is nested too deeply (limit ${GRAPH_LIMITS.maxAstDepth}).`,
      )
    }
  }

  parse(): Node {
    const node = this.additive(0)
    const token = this.peek()
    if (token.k !== 'eof') {
      fail('UNEXPECTED_TOKEN', `Unexpected ${JSON.stringify(token.v)}.`, token.pos, token.len)
    }
    return node
  }

  private additive(depth: number): Node {
    this.enter(depth)
    let left = this.multiplicative(depth)
    for (;;) {
      const token = this.peek()
      if (token.k === 'op' && (token.v === '+' || token.v === '-')) {
        this.advance()
        const right = this.multiplicative(depth)
        left = this.node({ t: 'bin', op: token.v, a: left, b: right }, depth)
        continue
      }
      return left
    }
  }

  private multiplicative(depth: number): Node {
    let left = this.unary(depth)
    for (;;) {
      const token = this.peek()
      if (token.k === 'op' && (token.v === '*' || token.v === '/')) {
        this.advance()
        const right = this.unary(depth)
        left = this.node({ t: 'bin', op: token.v, a: left, b: right }, depth)
        continue
      }
      if (this.implicitMultiplication()) {
        const right = this.unary(depth)
        left = this.node({ t: 'bin', op: '*', a: left, b: right }, depth)
        continue
      }
      return left
    }
  }

  /**
   * `2x`, `3(x+1)`, `(x+1)(x-1)`, `x(x+1)` — but never `x y`.
   *
   * Two names in a row are refused rather than guessed: it is at least as likely
   * to be a typo as a product, and a silent `x*y` would plot a wrong line.
   */
  private implicitMultiplication(): boolean {
    const previous = this.tokens[this.index - 1]
    const upcoming = this.peek()
    if (!previous) return false
    if (!['num', 'rparen', 'ident'].includes(previous.k)) return false
    if (!['num', 'ident', 'lparen'].includes(upcoming.k)) return false
    if (previous.k === 'ident' && upcoming.k === 'ident') {
      fail(
        'AMBIGUOUS_IMPLICIT_MULTIPLICATION',
        `Write ${previous.v}*${upcoming.v} — two names in a row are ambiguous.`,
        upcoming.pos,
        upcoming.len,
      )
    }
    return true
  }

  private unary(depth: number): Node {
    this.enter(depth)
    const token = this.peek()
    if (token.k === 'op' && (token.v === '+' || token.v === '-')) {
      this.advance()
      const operand = this.unary(depth + 1)
      if (token.v === '+') return operand
      return this.node({ t: 'neg', a: operand }, depth)
    }
    return this.power(depth)
  }

  private power(depth: number): Node {
    this.enter(depth)
    const base = this.primary(depth)
    const token = this.peek()
    if (token.k === 'op' && token.v === '^') {
      this.advance()
      // Right-associative, and tighter than unary minus: -x^2 is -(x^2).
      const exponent = this.unary(depth + 1)
      return this.node({ t: 'bin', op: '^', a: base, b: exponent }, depth)
    }
    return base
  }

  private primary(depth: number): Node {
    this.enter(depth)
    const token = this.advance()

    if (token.k === 'num') {
      const value = Number(token.v)
      if (!Number.isFinite(value) || Math.abs(value) > GRAPH_LIMITS.maxNumericLiteral) {
        fail(
          'NUMBER_OUT_OF_RANGE',
          `The number ${token.v} is out of range.`,
          token.pos,
          token.len,
        )
      }
      return this.node({ t: 'num', v: value }, depth)
    }

    if (token.k === 'lparen') {
      const inner = this.additive(depth + 1)
      const closing = this.advance()
      if (closing.k !== 'rparen') {
        fail('UNBALANCED_PARENTHESIS', "Missing a closing ')'.", token.pos, token.len)
      }
      return inner
    }

    if (token.k === 'rparen') {
      fail('UNEXPECTED_TOKEN', "Unexpected ')'.", token.pos, token.len)
    }

    if (token.k === 'ident') {
      const name = token.v

      if (FUNCTIONS.includes(name)) {
        const opening = this.advance()
        if (opening.k !== 'lparen') {
          fail(
            'WRONG_ARITY',
            `${name} needs one argument in parentheses, e.g. ${name}(x).`,
            token.pos,
            token.len,
          )
        }
        const argument = this.additive(depth + 1)
        const separator = this.peek()
        if (separator.k === 'comma') {
          fail('WRONG_ARITY', `${name} takes exactly one argument.`, separator.pos, separator.len)
        }
        const closing = this.advance()
        if (closing.k !== 'rparen') {
          fail(
            'UNBALANCED_PARENTHESIS',
            `Missing a closing ')' for ${name}(`,
            opening.pos,
            opening.len,
          )
        }
        return this.node({ t: 'call', name, a: argument }, depth)
      }

      if (!isLegalParameterName(name)) {
        const hint = name.toLowerCase()
        if (FUNCTIONS.includes(hint)) {
          fail(
            'UNKNOWN_IDENTIFIER',
            `Unknown name ${JSON.stringify(name)}. Function names are lowercase: ${hint}(x).`,
            token.pos,
            token.len,
          )
        }
        fail(
          'UNKNOWN_IDENTIFIER',
          `Unknown name ${JSON.stringify(name)}. Only lowercase names are allowed.`,
          token.pos,
          token.len,
        )
      }

      if (this.variables.has(name)) return this.node({ t: 'var', name }, depth)
      if (name in CONSTANTS) return this.node({ t: 'const', name }, depth)
      if (this.parameters.has(name)) return this.node({ t: 'param', name }, depth)

      if (this.peek().k === 'lparen') {
        fail(
          'UNKNOWN_FUNCTION',
          `${name} is not a supported function.`,
          token.pos,
          token.len,
        )
      }

      // `xy` is one identifier, not `x` then `y`, so the adjacency rule cannot
      // catch it — but it is still the usual way a product gets typed. With a
      // variable set, `xy` on a surface is the one that matters; on a 2D graph it
      // is `x` followed by an undeclared name, as before.
      const firstVariable = [...this.variables].find((variable) => variable.length === 1)
      if (
        firstVariable &&
        name.length === 2 &&
        name[0] === firstVariable &&
        /[a-z]/.test(name[1])
      ) {
        fail(
          'UNDECLARED_PARAMETER',
          `Unknown name ${JSON.stringify(name)}. Write ${firstVariable}*${name[1]} to multiply.`,
          token.pos,
          token.len,
        )
      }

      fail(
        'UNDECLARED_PARAMETER',
        `${JSON.stringify(name)} is not declared. Add it as a parameter first.`,
        token.pos,
        token.len,
      )
    }

    fail('UNEXPECTED_TOKEN', `Unexpected ${JSON.stringify(token.v)}.`, token.pos, token.len)
  }

  get nodeCount(): number {
    return this.nodes
  }

  get depth(): number {
    return this.maxDepth
  }
}

export function toSexpr(node: Node): string {
  switch (node.t) {
    case 'num':
      return formatNumber(node.v)
    case 'const':
      return node.name
    case 'var':
      return node.name
    case 'param':
      return node.name
    case 'neg':
      return `(- ${toSexpr(node.a)})`
    case 'bin':
      return `(${node.op} ${toSexpr(node.a)} ${toSexpr(node.b)})`
    case 'call':
      return `(${node.name} ${toSexpr(node.a)})`
  }
}

export function parseExpression(
  raw: string,
  parameters: readonly string[] = [],
  options: ParseOptions = {},
): ParsedExpression {
  if(options.authoring){
    const issue=authoringNotationError(raw)
    if(issue)throw new ExpressionError(issue)
  }
  const text = normaliseExpression(raw).trim()
  if (!text) fail('EMPTY_EXPRESSION', 'Enter an expression.')
  if (text.length > GRAPH_LIMITS.maxExpressionChars) {
    fail(
      'EXPRESSION_TOO_LONG',
      `This expression is too long (limit ${GRAPH_LIMITS.maxExpressionChars} characters).`,
    )
  }

  const variables = options.variables ?? DEFAULT_VARIABLES
  const tokens = tokenize(text)
  const parser = new Parser(tokens, new Set(parameters), new Set(variables))
  const ast = parser.parse()
  return {
    ast,
    sexpr: toSexpr(ast),
    nodeCount: parser.nodeCount,
    depth: parser.depth,
    normalised: text,
    source: raw,
    numeralLexemes: tokens.filter(token => token.k === 'num').map(token => token.v),
    variables,
  }
}

const FUNCTION_IMPL: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  ln: Math.log,
  log: (v) => Math.log10(v),
  exp: Math.exp,
  floor: Math.floor,
  ceil: Math.ceil,
}

/**
 * Evaluate at one point. Returns NaN or Infinity rather than throwing: the
 * sampler decides what a non-finite value means, and a per-sample throw would
 * turn a 2000-point render into an exception storm.
 *
 * This is the 2D entry point and it stays `(node, x, bindings)`. It is a thin
 * wrapper over `evaluateIn` so there is exactly one evaluator — a second copy is
 * how a grammar drifts.
 */
export function evaluate(
  node: Node,
  x: number,
  bindings: Readonly<Record<string, number>> = {},
): number {
  return evaluateIn(node, { x }, bindings)
}

/**
 * Evaluate with an explicit variable environment.
 *
 * A variable that is not in `vars` yields NaN rather than an error: the parser
 * already refused any name it was not told about, so a missing key here means a
 * caller bug, and NaN surfaces it as a gap instead of a wrong number.
 */
export function evaluateIn(
  node: Node,
  vars: Readonly<Record<string, number>>,
  bindings: Readonly<Record<string, number>> = {},
): number {
  switch (node.t) {
    case 'num':
      return node.v
    case 'const':
      return CONSTANTS[node.name]
    case 'var':
      return vars[node.name] ?? NaN
    case 'param':
      return bindings[node.name] ?? NaN
    case 'neg':
      return -evaluateIn(node.a, vars, bindings)
    case 'bin': {
      const a = evaluateIn(node.a, vars, bindings)
      const b = evaluateIn(node.b, vars, bindings)
      switch (node.op) {
        case '+':
          return a + b
        case '-':
          return a - b
        case '*':
          return a * b
        case '/':
          return a / b
        case '^':
          return Math.pow(a, b)
      }
      return NaN
    }
    case 'call': {
      const fn = FUNCTION_IMPL[node.name]
      if (!fn) return NaN
      return fn(evaluateIn(node.a, vars, bindings))
    }
  }
}

/** Every variable a tree actually references, for validation and diagnostics. */
export function collectVariables(node: Node, into: Set<string> = new Set()): Set<string> {
  switch (node.t) {
    case 'var':
      into.add(node.name)
      break
    case 'neg':
      collectVariables(node.a, into)
      break
    case 'bin':
      collectVariables(node.a, into)
      collectVariables(node.b, into)
      break
    case 'call':
      collectVariables(node.a, into)
      break
    case 'num':
    case 'const':
    case 'param':
      break
  }
  return into
}

