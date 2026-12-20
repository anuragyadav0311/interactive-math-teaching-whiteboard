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
