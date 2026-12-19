import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { evaluateParabolaIntegral } from './parabolaIntegral.ts'

const X_MIN = -2.35
const X_MAX = 2.65
const Y_MIN = -0.5
const Y_MAX = 6.25
const VIEW_W = 460
const VIEW_H = 300
const PAD_L = 36
const PAD_R = 20
const PAD_T = 18
const PAD_B = 34
const PLOT_W = VIEW_W - PAD_L - PAD_R
const PLOT_H = VIEW_H - PAD_T - PAD_B

const B_MIN = 0.2
const B_MAX = 2.4
const B_STEP = 0.1
const DEFAULT_B = 1.5

function toPxX(x: number): number {
  return PAD_L + ((x - X_MIN) / (X_MAX - X_MIN)) * PLOT_W
}

function toPxY(y: number): number {
  return PAD_T + ((Y_MAX - y) / (Y_MAX - Y_MIN)) * PLOT_H
}

function toMathX(px: number): number {
  return X_MIN + ((px - PAD_L) / PLOT_W) * (X_MAX - X_MIN)
}

function clampBound(value: number): number {
  const stepped = Math.round(value / B_STEP) * B_STEP
  return Math.min(B_MAX, Math.max(B_MIN, Number(stepped.toFixed(1))))
}

function parabolaPath(): string {
  const steps = 96
  const parts: string[] = []
  for (let i = 0; i <= steps; i += 1) {
    const x = -2.3 + (4.8 * i) / steps
    const y = x * x
    parts.push(`${i === 0 ? 'M' : 'L'}${toPxX(x).toFixed(2)},${toPxY(y).toFixed(2)}`)
  }
  return parts.join(' ')
}

function areaPath(bound: number): string {
  const steps = 48
  const parts: string[] = [`M${toPxX(0).toFixed(2)},${toPxY(0).toFixed(2)}`]
  for (let i = 0; i <= steps; i += 1) {
    const x = (bound * i) / steps
    parts.push(`L${toPxX(x).toFixed(2)},${toPxY(x * x).toFixed(2)}`)
  }
  parts.push(`L${toPxX(bound).toFixed(2)},${toPxY(0).toFixed(2)} Z`)
  return parts.join(' ')
}

const CURVE_PATH = parabolaPath()
const X_TICKS = [-2, -1, 1, 2]
const Y_TICKS = [1, 2, 3, 4, 5, 6]

/**
 * Lightweight interactive SVG illustration for the landing page.
 * Zero imports from the whiteboard, graph engine, KaTeX, or Three.js.
 */
export function InteractiveParabolaHero() {
  const [bound, setBound] = useState(DEFAULT_B)
  const svgRef = useRef<SVGSVGElement>(null)
  const draggingRef = useRef(false)

  const integral = evaluateParabolaIntegral(bound)
  const bX = toPxX(bound)
  const bY = toPxY(bound * bound)
  const axisX = toPxX(0)
  const axisY = toPxY(0)

  const updateFromPointer = (clientX: number) => {
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    if (!rect.width) return
    const viewX = ((clientX - rect.left) / rect.width) * VIEW_W
    setBound(clampBound(toMathX(viewX)))
  }

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!event.isPrimary || event.button !== 0) return
    draggingRef.current = true
    event.currentTarget.setPointerCapture(event.pointerId)
    updateFromPointer(event.clientX)
  }

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return
    updateFromPointer(event.clientX)
  }

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <figure className="hero-math-card" aria-label="Interactive parabola integral explorer">
      <h2 className="hero-math-title">Explore a function</h2>
      <div className="hero-math-header">
        <span className="hero-math-eq">f(x) = x²</span>
        <span className="hero-math-readout" aria-live="polite">
          <span>
            ∫<sub>0</sub><sup>{bound.toFixed(1)}</sup> x² dx{' '}
            {integral.exact ? '=' : '≈'} <strong>{integral.text}</strong>
          </span>
        </span>
      </div>

      <svg
        ref={svgRef}
        className="hero-math-svg"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-label={`Plot of f(x) = x squared with shaded area from 0 to ${bound.toFixed(1)}, ${integral.exact ? 'equal to' : 'approximately'} ${integral.text}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onLostPointerCapture={() => { draggingRef.current = false }}
      >
        {/* Subtle coordinate grid */}
        {X_TICKS.map((tick) => (
          <line
            key={`gx-${tick}`}
            className="hero-grid-line"
            x1={toPxX(tick)}
            y1={PAD_T}
            x2={toPxX(tick)}
            y2={VIEW_H - PAD_B}
          />
        ))}
        {Y_TICKS.map((tick) => (
          <line
            key={`gy-${tick}`}
            className="hero-grid-line"
            x1={PAD_L}
            y1={toPxY(tick)}
            x2={VIEW_W - PAD_R}
            y2={toPxY(tick)}
          />
        ))}

        {/* Shaded integral region */}
        <path className="hero-area-fill" d={areaPath(bound)} />

        {/* Coordinate axes */}
        <line className="hero-axis-line" x1={PAD_L} y1={axisY} x2={VIEW_W - PAD_R} y2={axisY} />
        <line className="hero-axis-line" x1={axisX} y1={PAD_T} x2={axisX} y2={VIEW_H - PAD_B} />

        {/* Axis ticks & labels */}
        {X_TICKS.map((tick) => (
          <g key={`tx-${tick}`}>
            <line
              className="hero-axis-line"
              x1={toPxX(tick)}
              y1={axisY - 3}
              x2={toPxX(tick)}
              y2={axisY + 3}
            />
            <text className="hero-axis-label" x={toPxX(tick)} y={axisY + 18} textAnchor="middle">
              {tick}
            </text>
          </g>
        ))}
        {Y_TICKS.map((tick) => (
          <g key={`ty-${tick}`}>
            <line
              className="hero-axis-line"
              x1={axisX - 3}
              y1={toPxY(tick)}
              x2={axisX + 3}
              y2={toPxY(tick)}
            />
            <text className="hero-axis-label" x={axisX - 10} y={toPxY(tick) + 4} textAnchor="end">
              {tick}
            </text>
          </g>
        ))}

        {/* Right boundary drop line */}
        <line className="hero-bound-line" x1={bX} y1={axisY} x2={bX} y2={bY} />

        {/* Parabola curve */}
        <path className="hero-curve-line" d={CURVE_PATH} />

        {/* Point on curve & draggable x-axis handle */}
        <circle className="hero-curve-dot" cx={bX} cy={bY} r="5" />
        <circle className="hero-bound-ring" cx={bX} cy={axisY} r="10" />
        <circle className="hero-bound-dot" cx={bX} cy={axisY} r="5.5" />

        {/* Coordinate annotation */}
        <text
          className="hero-point-label"
          x={bX < VIEW_W - 110 ? bX + 10 : bX - 10}
          y={Math.max(PAD_T + 14, bY - 8)}
          textAnchor={bX < VIEW_W - 110 ? 'start' : 'end'}
        >
          ({bound.toFixed(1)}, {(bound * bound).toFixed(2)})
        </text>
        <text className="hero-axis-name" x={VIEW_W - PAD_R} y={axisY - 8} textAnchor="end">
          x
        </text>
        <text className="hero-axis-name" x={axisX + 9} y={PAD_T + 10} textAnchor="start">
          y
        </text>
      </svg>

      <figcaption className="hero-math-controls">
        <label htmlFor="hero-integral-bound">Upper bound a</label>
        <input
          id="hero-integral-bound"
          type="range"
          min={B_MIN}
          max={B_MAX}
          step={B_STEP}
          value={bound}
          onChange={(event) => setBound(clampBound(Number(event.target.value)))}
          aria-valuetext={`a equals ${bound.toFixed(1)}, integral ${integral.exact ? 'equals' : 'approximately'} ${integral.text}`}
        />
        <span className="hero-bound-value">a = {bound.toFixed(1)}</span>
      </figcaption>
    </figure>
  )
}
