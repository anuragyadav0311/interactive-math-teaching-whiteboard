import { describe, expect, it, vi } from 'vitest'
import { mathEstimate } from './constructionResults.ts'
import { buildConstructionOverlay } from './constructions.ts'
import { sampleGraph } from './sampler.ts'
import { buildScene, PRINT_PLOT_PALETTE } from './scene.ts'
import { createGraphSpec } from './spec.ts'
import type { GraphConstruction } from '../types/graph.ts'

describe('construction result presentation', () => {
  it('keeps valid zero and the caller’s number formatting, never fabricating a non-finite result', () => {
    const format = vi.fn((n: number) => n.toFixed(3))
    expect(mathEstimate('Measured volume', 0, format))
      .toEqual([{ label: 'Measured volume', value: '0.000', approximate: true }])
    expect(mathEstimate('Signed integral', -8 / 3, format))
      .toEqual([{ label: 'Signed integral', value: '-2.667', approximate: true }])
    for (const unavailable of [null, NaN, Infinity, -Infinity]) {
      expect(mathEstimate('Unavailable', unavailable, format)).toEqual([])
    }
    expect(format).toHaveBeenCalledTimes(2)
  })

  it('uses the chosen ink on the measured construction, without adding a derivative chord', () => {
    const graph = createGraphSpec()
    const curve = { ...graph.definition.curves[0]!, expression: 'x^3 + 1' }
    const base = { curveId: curve.id, visible: true }
    const constructions: GraphConstruction[] = [
      { ...base, id: 'con_area', kind: 'integral', from: -1, to: 1, showValue: true, color: '#0d9488' },
      { ...base, id: 'con_line', kind: 'tangent', mode: 'tangent', at: 0, color: '#e11d48' },
      { ...base, id: 'con_secant', kind: 'tangent', mode: 'secant', at: 0, at2: 1, color: '#ea580c' },
      { ...base, id: 'con_derivative', kind: 'derivative', color: '#c026d3' },
    ]
    const spec = { ...graph, definition: { ...graph.definition, curves: [curve], constructions } }
    const uncolored = { ...spec, definition: { ...spec.definition, constructions: constructions.map(({ color: _color, ...rest }) => rest) } }
    const overlay = buildConstructionOverlay(spec)
    expect(overlay.readouts).toEqual(buildConstructionOverlay(uncolored).readouts)
    const size = { width: 480, height: 360 }
    const sampled = sampleGraph(spec, size.width)
    const built = buildScene(spec, sampled, size)
    expect(built.regions.some(region => region.fill === '#0d9488' && region.opacity > 0)).toBe(true)
    for (const stroke of ['#e11d48', '#ea580c']) {
      expect(built.regions.filter(region => region.stroke === stroke)).toEqual([
        expect.objectContaining({ fill: 'none', dash: '6 3', width: 2 }),
      ])
    }
    const derivative = built.regions.filter(region => region.stroke === '#c026d3')
    expect(derivative).toEqual([expect.objectContaining({ fill: 'none', dash: '4 3', width: 2 })])
    expect(derivative[0]!.d.split('L').length).toBeGreaterThan(20)
    expect(built.paths).toEqual(buildScene(uncolored, sampled, size).paths)
  })

  it('does not duplicate live numeric labels, but keeps geometry and the existing export labels', () => {
    const graph = createGraphSpec()
    const curve = { ...graph.definition.curves[0]!, expression: 'x' }
    const construction: GraphConstruction = {
      id: 'con_readout',
      kind: 'integral',
      curveId: curve.id,
      from: -2,
      to: 1,
      visible: true,
      showValue: true,
    }
    const graphWith = (construction: GraphConstruction) => ({
      ...graph,
      definition: { ...graph.definition, curves: [curve], constructions: [construction] },
    })
    const spec = graphWith(construction)
    const overlay = buildConstructionOverlay(spec)
    expect(overlay.readouts[0]?.result?.values).toEqual([
      { label: 'Signed integral', value: '-1.5', approximate: true },
      { label: 'Geometric area', value: '2.5', approximate: true },
    ])
    const size = { width: 440, height: 300 }
    const sampled = sampleGraph(spec, size.width)
    const liveScene = buildScene(spec, sampled, size, PRINT_PLOT_PALETTE, overlay)
    const printScene = buildScene(spec, sampled, size)
    expect(printScene.labels[0]?.text).toContain('∫ ≈ -1.5')
    expect(printScene.regions.length).toBeGreaterThan(0)
    expect(liveScene.labels).toEqual([])
    expect(liveScene.regions).toEqual(printScene.regions)
    expect(liveScene.paths).toEqual(printScene.paths)
    const hiddenValue = graphWith({ ...construction, showValue: false })
    expect(buildScene(hiddenValue, sampled, size).labels).toEqual([])
    expect(buildConstructionOverlay(hiddenValue).readouts[0]?.result?.values).toEqual(overlay.readouts[0]?.result?.values)
  })
})
