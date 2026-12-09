import { describe, expect, it } from 'vitest'
import { buildScene } from './buildScene.ts'
import { createDefaultScene3D, type Scene3DSpec } from './spec.ts'

/**
 * Performance budgets for the scene build.
 *
 * These are not micro-benchmarks of the renderer — the GPU side is measured in the
 * browser suite and in `docs/m8-1-security-and-performance.md`. This is the part that
 * runs on the **main thread on every edit**, so it is the part that can freeze the
 * board if it regresses.
 *
 * The budgets are deliberately loose: a CI machine under load is several times slower
 * than a laptop, and a tight threshold would fail for reasons unrelated to the code.
 * They exist to catch an order-of-magnitude regression — a per-frame rebuild that
 * accidentally became per-pixel, or a resolution cap that stopped applying — not to
 * police a few milliseconds.
 *
 * Each measurement is the **fastest of repeated runs**. A single reading is dominated
 * by noise this process cannot control — a GC pause, the scheduler, other suites
 * sharing the machine — and every one of those only ever *adds* time, so the minimum
 * is a cheap, stable estimate of the work itself. (M8.U6 saw 93 ms of process CPU
 * time for a build that costs ~8 ms, because a pause inside the same process counted.)
 *
 * Measured on this machine: a 96² surface builds in ~2-4 ms, three of them in ~8 ms.
 */

function scene(objects: Scene3DSpec['definition']['objects']): Scene3DSpec {
  const base = createDefaultScene3D()
  return { ...base, definition: { ...base.definition, objects } }
}

function surface(id: string, resolution: number, expression = 'x^2 + y^2') {
  return {
    id,
    kind: 'surface' as const,
    expression,
    domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
    resolution,
    visible: true,
    style: { color: '#2563eb', opacity: 1, wireframe: false },
  }
}

function time(build: () => void): number {
  // Fastest of nine runs: interruptions only ever add time, so the minimum tracks
  // the build cost even on a loaded machine or right after a GC.
  let best = Number.POSITIVE_INFINITY
  for (let run = 0; run < 9; run += 1) {
    const start = performance.now()
    build()
    const elapsed = performance.now() - start
    if (elapsed < best) best = elapsed
  }
  return best
}

describe('scene build budgets', () => {
  it('one medium surface builds well inside a frame', () => {
    const spec = scene([surface('obj_s1', 96)])
    // Warm the JIT so the first call's compile time is not the measurement.
    buildScene(spec.definition)
    const elapsed = time(() => buildScene(spec.definition))
    // Budget: 40 ms. A 60 fps frame is 16.7 ms, but a build happens on an edit, not
    // on every frame, and the interactive path halves the resolution while dragging.
    expect(elapsed).toBeLessThan(40)
  })

  it('three surfaces stay inside the same budget', () => {
    const spec = scene([surface('obj_s1', 96), surface('obj_s2', 96), surface('obj_s3', 96)])
    buildScene(spec.definition)
    expect(time(() => buildScene(spec.definition))).toBeLessThan(120)
  })

  it('a scene with slices adds one pass, not a multiplication', () => {
    const spec = scene([surface('obj_s1', 96)])
    const withSlice: Scene3DSpec = {
      ...spec,
      definition: {
        ...spec.definition,
        slices: [{ id: 'slice_z', axis: 'z', value: 2, visible: true, color: '#dc2626' }],
      },
    }
    buildScene(withSlice.definition)
    const plain = time(() => buildScene(spec.definition))
    const sliced = time(() => buildScene(withSlice.definition))
    // A z slice is one extra grid pass, so at most a few times the plain build.
    expect(sliced).toBeLessThan(plain * 6 + 40)
  })

  it('a parameter change costs the same as any other rebuild', () => {
    // The card rebuilds on a slider move; if that path were slower than an edit, a
    // drag would feel worse than typing.
    const spec = scene([surface('obj_s1', 96, 'a*x^2 + y^2')])
    spec.definition.parameters = [{ name: 'a', value: 1 }]
    buildScene(spec.definition)
    expect(time(() => buildScene(spec.definition, { parameters: { a: 3 } }))).toBeLessThan(40)
  })

  it('the interactive resolution scale really is cheaper', () => {
    const spec = scene([surface('obj_s1', 192)])
    buildScene(spec.definition)
    const full = time(() => buildScene(spec.definition))
    const half = time(() => buildScene(spec.definition, { resolutionScale: 0.5 }))
    // 192² is four times the corners of 96², so halving must be meaningfully faster.
    expect(half).toBeLessThan(full)
  })
})
