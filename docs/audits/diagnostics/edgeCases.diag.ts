/**
 * Probe: the cases the M8.C1 brief names but a first pass misses.
 *
 * Narrow valid intervals, high-frequency aliasing, finite values clipped by the
 * magnitude rule, poles that are small in amplitude, Float32 overflow in the
 * geometry buffers, and level sets drawn through poles.
 *
 * These are measured independently of any previous audit script: same modules,
 * own cases, own numbers.
 */

import { describe, expect, it } from 'vitest'
import { sampleGraph } from '../../../frontend/src/graph/sampler.ts'
import { compileExpression, sampleCurve, sampleSurface } from '../../../frontend/src/graph3d/evaluate.ts'
import { sliceAtY, sliceAtZ } from '../../../frontend/src/graph3d/crossSection.ts'
import type { GraphCurve, GraphView } from '../../../frontend/src/types/graph.ts'

const CURVE: GraphCurve = {
  id: 'cur',
  expression: 'x',
  visible: true,
  style: { color: '#2563eb', width: 2, dash: 'solid' },
}

function plot(expression: string, view: Partial<GraphView>, widthUnits = 440) {
  return sampleGraph(
    {
      definition: {
        independentVariable: 'x',
        domain: { min: -10, max: 10 },
        yRange: null,
        parameters: [],
        curves: [{ ...CURVE, expression }],
      },
      view: { xMin: -10, xMax: 10, yMin: -1, yMax: 1, showAxes: true, showGrid: true, showAxisLabels: true, showLegend: true, lockAspect: false, ...view },
    },
    widthUnits,
  ).curves[0]
}

function pointCount(curve: ReturnType<typeof plot>): number {
  return curve.runs.reduce((n, run) => n + run.points.length, 0)
}

describe('2D: a finite value inside the viewport must be drawn', () => {
  it('the constant 2000 is visible in the window y = [1999, 2000]', () => {
    const curve = plot('2000', { yMin: 1999, yMax: 2000 })
    console.log(
      `[clip2d] y=2000 in view [1999,2000]: runs=${curve.runs.length} points=${pointCount(curve)} dropped=${curve.dropped}`,
    )
    // span 1 -> magnitude cut 1000, so a value of 2000 is thrown away although it
    // is the only thing on screen.
    expect(pointCount(curve)).toBeGreaterThan(0)
  })

  it('the same constant at 500 is drawn, isolating the cut as the cause', () => {
    const curve = plot('500', { yMin: 499, yMax: 500 })
    console.log(`[clip2d] y=500 in view [499,500]: points=${pointCount(curve)}`)
    expect(pointCount(curve)).toBeGreaterThan(0)
  })
})

describe('2D: a narrow valid interval', () => {
  it('sqrt(1e-8 - (x-0.12345)^2) is a real arc 2e-4 wide', () => {
    const curve = plot('sqrt(0.00000001-(x-0.12345)^2)', { xMin: -1, xMax: 1 })
    console.log(
      `[island] width=2e-4 in a 2-unit window: runs=${curve.runs.length} points=${pointCount(curve)} dropped=${curve.dropped}`,
    )
    // Nothing is drawn and nothing says why. The samples are ~2.3e-3 apart, so the
    // whole arc falls between two of them.
    expect(curve.runs.length).toBeGreaterThan(0)
  })

  it('the same arc in a window that resolves it is drawn', () => {
    const curve = plot('sqrt(0.00000001-(x-0.12345)^2)', { xMin: 0.12, xMax: 0.13 })
    console.log(`[island] resolved window: runs=${curve.runs.length} points=${pointCount(curve)}`)
    expect(curve.runs.length).toBeGreaterThan(0)
  })
})

describe('2D: high frequency must not masquerade as a flat line', () => {
  it('sin(1758*pi*x) over [0,1]', () => {
    const curve = plot('sin(1758*pi*x)', { xMin: 0, xMax: 1 })
    const peak = Math.max(...curve.runs.flatMap((run) => run.points.map((p) => Math.abs(p.y))))
    console.log(`[alias] sin(1758*pi*x) over [0,1]: sampled peak=${peak.toExponential(3)} (true peak 1), samples=${curve.samples}`)
    // A flat line at zero is a claim that the function is zero. It is not.
    expect(peak).toBeGreaterThan(0.5)
  })

  it('a frequency the sampler can resolve is drawn correctly', () => {
    const curve = plot('sin(20*pi*x)', { xMin: 0, xMax: 1 })
    const peak = Math.max(...curve.runs.flatMap((run) => run.points.map((p) => Math.abs(p.y))))
    console.log(`[alias] sin(20*pi*x) over [0,1]: sampled peak=${peak.toFixed(4)}`)
    expect(peak).toBeGreaterThan(0.9)
  })
})

describe('2D: poles whose values are small in the window', () => {
  it('1e-6/(x-0.12345) has a pole at 0.12345', () => {
    const curve = plot('0.000001/(x-0.12345)', { xMin: -1, xMax: 1 })
    console.log(`[pole2d] 1e-6/(x-0.12345): runs=${curve.runs.length} points=${pointCount(curve)}`)
    expect(curve.runs.length).toBe(2)
  })

  it('1/(x-0.12345) in the same window is split', () => {
    const curve = plot('1/(x-0.12345)', { xMin: -1, xMax: 1 })
    console.log(`[pole2d] 1/(x-0.12345): runs=${curve.runs.length}`)
    expect(curve.runs.length).toBe(2)
  })
})

describe('3D: Float32 buffers must not receive Infinity', () => {
  it('a finite double that overflows Float32', () => {
    const geometry = sampleCurve(
      ['t', '10^40', 't'].map((expression) => compileExpression(expression, 'curve').ast) as never,
      { t: { min: -1, max: 1 }, samples: 64 },
    )
    const values = geometry.runs.flatMap((run) => Array.from(run))
    const infinities = values.filter((value) => !Number.isFinite(value)).length
    console.log(
      `[f32] (t, 10^40, t): runs=${geometry.runs.length} points=${geometry.points} ` +
        `non-finite in buffer=${infinities} first y=${geometry.runs[0]?.[1]}`,
    )
    expect(infinities).toBe(0)
  })
})

describe('3D: cross-sections must break at a pole', () => {
  it('the y = 0 slice of 1/x is two branches', () => {
    const slice = sliceAtY(compileExpression('1/x', 'surface').ast, 'audit', {
      domain: { x: { min: -1, max: 1 }, y: { min: -1, max: 1 } },
      value: 0,
      resolution: 64,
    })
    console.log(`[slice-pole] y=0 of 1/x: runs=${slice.runs.length} kind=${slice.kind}`)
    expect(slice.runs.length).toBe(2)
  })

  it('the z = 0 level set of 1/x does not exist', () => {
    const slice = sliceAtZ(compileExpression('1/x', 'surface').ast, 'audit', {
      domain: { x: { min: -1, max: 1 }, y: { min: -1, max: 1 } },
      value: 0,
      resolution: 32,
    })
    console.log(`[slice-level] z=0 of 1/x: runs=${slice.runs.length} (the function never equals 0)`)
    expect(slice.runs.length).toBe(0)
  })
})

describe('3D: a steep continuous surface must stay visible', () => {
  it('z = 100000x with a one-unit z span', () => {
    const geometry = sampleSurface(compileExpression('100000*x', 'surface').ast, {
      x: { min: -1, max: 1 },
      y: { min: -1, max: 1 },
      resolution: 16,
      zSpan: 1,
    })
    console.log(
      `[clip3d] z=100000x zSpan=1: triangles=${geometry.triangles} undefined=${geometry.undefinedVertices}/${geometry.gridVertices}`,
    )
    expect(geometry.triangles).toBeGreaterThan(0)
  })
})
