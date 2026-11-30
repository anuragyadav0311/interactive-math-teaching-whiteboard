import * as THREE from 'three'
import type {
  DifferentiateResponse,
  IntegralCell,
  VectorSample,
} from '../../services/calculus.ts'
import type { Graph3DDomain, Graph3DObject } from '../../types/board.ts'

export function createDefaultGraph3DObject(): Graph3DObject {
  return {
    id: 'graph_001',
    equation: '0.2 * (x^2 + y^2)',
    domain: {
      xMin: -5,
      xMax: 5,
      yMin: -5,
      yMax: 5,
    },
    scale: 1,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    visible: true,
    showAxes: true,
    showGrid: true,
    wireframe: false,
    selectedPoint: null,
    showTangentPlane: false,
    showGradient: false,
    showDoubleIntegral: false,
    showVectorField: false,
  }
}

export interface SampledSurfaceGrid {
  xs: number[]
  ys: number[]
  /** Row-major grid: zs[row][col] corresponds to ys[row], xs[col], or null when undefined/singular. */
  zs: (number | null)[][]
  zMin: number
  zMax: number
}

const Z_CLIP_LIMIT = 20

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'id'; value: string }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { kind: 'lparen' }
  | { kind: 'rparen' }

function tokenizeExpression(raw: string): Token[] {
  let cleaned = raw
    .trim()
    .replace(/^(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=\s*/i, '')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/[−–]/g, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/g, 'pi')

  if (!cleaned) {
    throw new Error('Please enter a mathematical function of x and y.')
  }

  const tokens: Token[] = []
  let i = 0
  while (i < cleaned.length) {
    const ch = cleaned[i]
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (/[0-9.]/.test(ch)) {
      const match = cleaned.slice(i).match(/^(?:\d+(?:\.\d*)?|\.\d+)/)
      if (!match) throw new Error(`Invalid number near "${cleaned.slice(i, i + 6)}"`)
      tokens.push({ kind: 'num', value: Number(match[0]) })
      i += match[0].length
      continue
    }
    if (/[a-zA-Z]/.test(ch)) {
      const match = cleaned.slice(i).match(/^[a-zA-Z]+/)
      if (!match) throw new Error(`Invalid identifier near "${ch}"`)
      tokens.push({ kind: 'id', value: match[0] })
      i += match[0].length
      continue
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ kind: 'op', value: ch })
      i += 1
      continue
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' })
      i += 1
      continue
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' })
      i += 1
      continue
    }
    throw new Error(`Unsupported character "${ch}" in equation.`)
  }
  return tokens
}

type EvalFn = (x: number, y: number) => number

const MATH_FUNCTIONS: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  cot: (v) => 1 / Math.tan(v),
  sec: (v) => 1 / Math.cos(v),
  csc: (v) => 1 / Math.sin(v),
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log,
  sqrt: Math.sqrt,
  abs: Math.abs,
}

export function compileLocalMathEvaluator(rawEquation: string): EvalFn {
  const tokens = tokenizeExpression(rawEquation)
  let pos = 0

  const peek = (): Token | undefined => tokens[pos]
  const consume = (): Token => {
    const tok = tokens[pos]
    pos += 1
    return tok
  }

  const parseExpr = (): EvalFn => {
    let left = parseTerm()
    while (peek()?.kind === 'op' && (peek() as { value: string }).value.match(/[+-]/)) {
      const op = (consume() as { value: '+' | '-' }).value
      const right = parseTerm()
      const prevLeft = left
      left =
        op === '+'
          ? (x, y) => prevLeft(x, y) + right(x, y)
          : (x, y) => prevLeft(x, y) - right(x, y)
    }
    return left
  }

  const parseTerm = (): EvalFn => {
    let left = parseUnary()
    while (true) {
      const next = peek()
      if (next?.kind === 'op' && (next.value === '*' || next.value === '/')) {
        consume()
        const right = parseUnary()
        const prevLeft = left
        left =
          next.value === '*'
            ? (x, y) => prevLeft(x, y) * right(x, y)
            : (x, y) => prevLeft(x, y) / right(x, y)
      } else if (next && (next.kind === 'id' || next.kind === 'lparen')) {
        const right = parseUnary()
        const prevLeft = left
        left = (x, y) => prevLeft(x, y) * right(x, y)
      } else {
        break
      }
    }
    return left
  }

  const parseUnary = (): EvalFn => {
    const next = peek()
    if (next?.kind === 'op' && (next.value === '+' || next.value === '-')) {
      consume()
      const inner = parseUnary()
      return next.value === '-' ? (x, y) => -inner(x, y) : inner
    }
    return parsePower()
  }

  const parsePower = (): EvalFn => {
    const base = parsePrimary()
    const next = peek()
    if (next?.kind === 'op' && next.value === '^') {
      consume()
      const exponent = parseUnary()
      return (x, y) => Math.pow(base(x, y), exponent(x, y))
    }
    return base
  }

  const parsePrimary = (): EvalFn => {
    const tok = peek()
    if (!tok) throw new Error('Unexpected end of expression.')
    if (tok.kind === 'num') {
      consume()
      const val = tok.value
      return () => val
    }
    if (tok.kind === 'lparen') {
      consume()
      const inner = parseExpr()
      if (peek()?.kind !== 'rparen') throw new Error('Unclosed "(" in equation.')
      consume()
      return inner
    }
    if (tok.kind === 'id') {
      consume()
      const name = tok.value
      if (name === 'x') return (x) => x
      if (name === 'y') return (_x, y) => y
      if (name === 'e' || name === 'E') return () => Math.E
      if (name === 'pi') return () => Math.PI

      const fn = MATH_FUNCTIONS[name]
      if (fn && peek()?.kind === 'lparen') {
        consume()
        const arg = parseExpr()
        if (peek()?.kind !== 'rparen') throw new Error(`Missing ")" after ${name}(...`)
        consume()
        return (x, y) => fn(arg(x, y))
      }
      throw new Error(`Unsupported symbol "${name}". Use x, y, and standard functions.`)
    }
    throw new Error('Unexpected token in equation.')
  }

  const evaluator = parseExpr()
  if (pos < tokens.length) {
    throw new Error('Unexpected trailing input in equation.')
  }
  return evaluator
}

export function sampleSurfaceLocally(
  equation: string,
  domain: Graph3DDomain,
  steps = 40,
  zClip = Z_CLIP_LIMIT,
): SampledSurfaceGrid {
  const fn = compileLocalMathEvaluator(equation)
  const xs: number[] = []
  const ys: number[] = []
  const zs: (number | null)[][] = []
  let zMin = Number.POSITIVE_INFINITY
  let zMax = Number.NEGATIVE_INFINITY
  let validPoints = 0

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    xs.push(domain.xMin + (domain.xMax - domain.xMin) * t)
    ys.push(domain.yMin + (domain.yMax - domain.yMin) * t)
  }

  for (let r = 0; r <= steps; r += 1) {
    const y = ys[r]
    const row: (number | null)[] = []
    for (let c = 0; c <= steps; c += 1) {
      const x = xs[c]
      const raw = fn(x, y)
      if (!Number.isFinite(raw) || Math.abs(raw) > zClip) {
        row.push(null)
      } else {
        row.push(raw)
        validPoints += 1
        if (raw < zMin) zMin = raw
        if (raw > zMax) zMax = raw
      }
    }
    zs.push(row)
  }

  if (validPoints === 0) {
    throw new Error('No finite real-valued points exist in the selected domain.')
  }

  return {
    xs,
    ys,
    zs,
    zMin,
    zMax,
  }
}

export function sampleFallbackParaboloid(
  domain: Graph3DDomain,
  steps = 40,
): SampledSurfaceGrid {
  return sampleSurfaceLocally('0.2 * (x^2 + y^2)', domain, steps)
}

function heightToColor(normalizedT: number): THREE.Color {
  const t = Math.max(0, Math.min(1, normalizedT))
  const stops: [number, number, number][] = [
    [0.24, 0.23, 0.72],
    [0.06, 0.65, 0.82],
    [0.14, 0.77, 0.48],
    [0.96, 0.66, 0.14],
    [0.9, 0.25, 0.34],
  ]
  const scaled = t * (stops.length - 1)
  const idx = Math.min(stops.length - 2, Math.floor(scaled))
  const frac = scaled - idx
  const c0 = stops[idx]
  const c1 = stops[idx + 1]
  return new THREE.Color(
    c0[0] + (c1[0] - c0[0]) * frac,
    c0[1] + (c1[1] - c0[1]) * frac,
    c0[2] + (c1[2] - c0[2]) * frac,
  )
}

export function buildSurfaceGeometry(grid: SampledSurfaceGrid): THREE.BufferGeometry {
  const rows = grid.ys.length
  const cols = grid.xs.length
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []

  const zSpan = Math.max(1e-6, grid.zMax - grid.zMin)
  const vertexIndexGrid: number[][] = Array.from({ length: rows }, () =>
    Array<number>(cols).fill(-1),
  )

  let nextVertex = 0
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const z = grid.zs[r]?.[c]
      if (z === null || z === undefined || !Number.isFinite(z)) {
        continue
      }
      positions.push(grid.xs[c], grid.ys[r], z)
      const color = heightToColor((z - grid.zMin) / zSpan)
      colors.push(color.r, color.g, color.b)
      vertexIndexGrid[r][c] = nextVertex
      nextVertex += 1
    }
  }

  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      const a = vertexIndexGrid[r][c]
      const b = vertexIndexGrid[r][c + 1]
      const d = vertexIndexGrid[r + 1][c]
      const e = vertexIndexGrid[r + 1][c + 1]

      if (a >= 0 && b >= 0 && d >= 0) {
        indices.push(a, b, d)
      }
      if (b >= 0 && e >= 0 && d >= 0) {
        indices.push(b, e, d)
      }
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export function buildAxisLabelSprite(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 96
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.font = 'bold 48px ui-sans-serif, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = color
    ctx.fillText(text, 48, 48)
  }
  const texture = new THREE.CanvasTexture(canvas)
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true })
  const sprite = new THREE.Sprite(material)
  sprite.scale.set(0.85, 0.85, 0.85)
  return sprite
}

export function buildTangentPlaneGeometry(
  x0: number,
  y0: number,
  z0: number,
  fx: number,
  fy: number,
  halfSpan = 1.6,
): THREE.BufferGeometry {
  const x1 = x0 - halfSpan
  const x2 = x0 + halfSpan
  const y1 = y0 - halfSpan
  const y2 = y0 + halfSpan

  const evalPlane = (x: number, y: number): number =>
    z0 + fx * (x - x0) + fy * (y - y0)

  const positions = new Float32Array([
    x1, y1, evalPlane(x1, y1),
    x2, y1, evalPlane(x2, y1),
    x2, y2, evalPlane(x2, y2),
    x1, y2, evalPlane(x1, y2),
  ])
  const indices = [0, 1, 2, 0, 2, 3]
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

export function computeLocalCalculus(
  equation: string,
  domain: Graph3DDomain,
  x0: number,
  y0: number,
  vectorFieldP?: string | null,
  vectorFieldQ?: string | null,
): DifferentiateResponse {
  const fn = compileLocalMathEvaluator(equation)
  const h = 1e-4

  const evalFinite = (x: number, y: number): number | null => {
    const v = fn(x, y)
    return Number.isFinite(v) ? v : null
  }

  const z0 = evalFinite(x0, y0)
  const fxPlus = evalFinite(x0 + h, y0)
  const fxMinus = evalFinite(x0 - h, y0)
  const fyPlus = evalFinite(x0, y0 + h)
  const fyMinus = evalFinite(x0, y0 - h)

  const fxAtPoint =
    fxPlus !== null && fxMinus !== null ? (fxPlus - fxMinus) / (2 * h) : null
  const fyAtPoint =
    fyPlus !== null && fyMinus !== null ? (fyPlus - fyMinus) / (2 * h) : null
  const gradMag =
    fxAtPoint !== null && fyAtPoint !== null
      ? Math.hypot(fxAtPoint, fyAtPoint)
      : null

  const tangentPlane =
    z0 !== null && fxAtPoint !== null && fyAtPoint !== null
      ? {
          equationText: `z = ${z0.toFixed(2)} + ${fxAtPoint.toFixed(2)}(x - ${x0.toFixed(2)}) + ${fyAtPoint.toFixed(2)}(y - ${y0.toFixed(2)})`,
          latex: `z = ${z0.toFixed(2)} ${fxAtPoint >= 0 ? '+' : '-'} ${Math.abs(fxAtPoint).toFixed(2)}(x ${x0 >= 0 ? '-' : '+'} ${Math.abs(x0).toFixed(2)}) ${fyAtPoint >= 0 ? '+' : '-'} ${Math.abs(fyAtPoint).toFixed(2)}(y ${y0 >= 0 ? '-' : '+'} ${Math.abs(y0).toFixed(2)})`,
          z0,
          fx: fxAtPoint,
          fy: fyAtPoint,
        }
      : null

  const gridN = 8
  const dx = (domain.xMax - domain.xMin) / gridN
  const dy = (domain.yMax - domain.yMin) / gridN
  const cellArea = dx * dy
  const cells: IntegralCell[] = []
  let approxValue = 0

  for (let iy = 0; iy < gridN; iy += 1) {
    const cy = domain.yMin + (iy + 0.5) * dy
    for (let ix = 0; ix < gridN; ix += 1) {
      const cx = domain.xMin + (ix + 0.5) * dx
      const val = evalFinite(cx, cy)
      if (val === null || Math.abs(val) > 25) continue
      approxValue += val * cellArea
      cells.push({
        x: cx,
        y: cy,
        width: dx,
        depth: dy,
        height: val,
      })
    }
  }

  const useCustom = Boolean(vectorFieldP?.trim() && vectorFieldQ?.trim())
  const pFn = useCustom ? compileLocalMathEvaluator(vectorFieldP ?? '') : null
  const qFn = useCustom ? compileLocalMathEvaluator(vectorFieldQ ?? '') : null

  const vectorGridN = 7
  const vectors: VectorSample[] = []
  for (let iy = 0; iy < vectorGridN; iy += 1) {
    const vy = domain.yMin + (domain.yMax - domain.yMin) * (iy / (vectorGridN - 1))
    for (let ix = 0; ix < vectorGridN; ix += 1) {
      const vx = domain.xMin + (domain.xMax - domain.xMin) * (ix / (vectorGridN - 1))
      let vxVal: number | null = null
      let vyVal: number | null = null
      if (pFn && qFn) {
        const px = pFn(vx, vy)
        const qy = qFn(vx, vy)
        vxVal = Number.isFinite(px) ? px : null
        vyVal = Number.isFinite(qy) ? qy : null
      } else {
        const pxp = evalFinite(vx + h, vy)
        const pxm = evalFinite(vx - h, vy)
        const pyp = evalFinite(vx, vy + h)
        const pym = evalFinite(vx, vy - h)
        vxVal = pxp !== null && pxm !== null ? (pxp - pxm) / (2 * h) : null
        vyVal = pyp !== null && pym !== null ? (pyp - pym) / (2 * h) : null
      }
      if (vxVal === null || vyVal === null) continue
      const mag = Math.hypot(vxVal, vyVal)
      if (!Number.isFinite(mag)) continue
      vectors.push({ x: vx, y: vy, dx: vxVal, dy: vyVal, magnitude: mag })
    }
  }

  return {
    equation,
    latex: equation,
    fxExpr: 'numerical ∂f/∂x',
    fxLatex: '\\text{(sign in for symbolic }\\partial f/\\partial x\\text{)}',
    fyExpr: 'numerical ∂f/∂y',
    fyLatex: '\\text{(sign in for symbolic }\\partial f/\\partial y\\text{)}',
    point: {
      x0,
      y0,
      z0,
      fxAtPoint,
      fyAtPoint,
      gradientMagnitude: gradMag,
    },
    tangentPlane,
    doubleIntegral: {
      approxValue: Number(approxValue.toFixed(4)),
      gridN,
      cellArea,
      cells,
    },
    vectorField: {
      mode: useCustom ? 'custom' : 'gradient',
      pExpr: useCustom ? (vectorFieldP ?? '') : '∂f/∂x',
      qExpr: useCustom ? (vectorFieldQ ?? '') : '∂f/∂y',
      vectors,
    },
  }
}
