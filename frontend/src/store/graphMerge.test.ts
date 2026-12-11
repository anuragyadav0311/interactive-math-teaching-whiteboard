import { describe, expect, it } from 'vitest'
import type { GraphSpec } from '../types/graph.ts'
import {
  changedGraphFields,
  decideStaleWrite,
  rebaseOnto,
} from './graphMerge.ts'

function graph(overrides: Partial<GraphSpec> = {}): GraphSpec {
  return {
    id: 'grf_00000000-0000-4000-8000-000000000001',
    kind: 'cartesian-function-2d',
    schemaVersion: 1,
    title: 'Graph',
    definition: {
      independentVariable: 'x',
      domain: { min: -10, max: 10 },
      yRange: null,
      parameters: [{ name: 'a', value: 1, min: -5, max: 5, step: 0.1 }],
      curves: [
        {
          id: 'cur_1',
          expression: 'a*x',
          visible: true,
          style: { color: '#2563eb', width: 2, dash: 'solid' },
        },
      ],
    },
    placement: { x: 100, y: 100, width: 400, height: 300, zIndex: 1 },
    view: {
      xMin: -10, xMax: 10, yMin: -10, yMax: 10,
      showAxes: true, showGrid: true, showAxisLabels: true, showLegend: true, lockAspect: false,
    },
    meta: { createdBy: 'u1', createdAt: '2026-01-01T00:00:00Z', revision: 3 },
    ...overrides,
  }
}

const withParameter = (value: number, revision = 3): GraphSpec => {
  const spec = graph({ meta: { createdBy: 'u1', createdAt: '2026-01-01T00:00:00Z', revision } })
  return {
    ...spec,
    definition: {
      ...spec.definition,
      parameters: [{ name: 'a', value, min: -5, max: 5, step: 0.1 }],
    },
  }
}

const withView = (xMin: number, revision = 3): GraphSpec => ({
  ...graph({ meta: { createdBy: 'u1', createdAt: '2026-01-01T00:00:00Z', revision } }),
  view: { ...graph().view, xMin, xMax: xMin + 20 },
})

const withPlacement = (x: number, revision = 3): GraphSpec => ({
  ...graph({ meta: { createdBy: 'u1', createdAt: '2026-01-01T00:00:00Z', revision } }),
  placement: { x, y: 100, width: 400, height: 300, zIndex: 1 },
})

describe('which fields a write touched', () => {
  it('names only the field that changed', () => {
    const base = graph()
    expect(changedGraphFields(base, withParameter(2))).toEqual(['parameters'])
    expect(changedGraphFields(base, withView(-5))).toEqual(['view'])
    expect(changedGraphFields(base, withPlacement(200))).toEqual(['placement'])
  })

  it('names several when several moved together', () => {
    const base = graph()
    const both = { ...withParameter(2), placement: { ...base.placement, x: 250 } }
    expect(changedGraphFields(base, both).sort()).toEqual(['parameters', 'placement'])
  })

  it('is empty for an identical spec', () => {
    expect(changedGraphFields(graph(), graph())).toEqual([])
  })
})

describe('a refused write is only a conflict when the same field moved', () => {
  it('rebases a parameter edit when the other side only moved the card', () => {
    const base = graph()
    const decision = decideStaleWrite({
      base,
      mine: withParameter(2),
      theirs: withPlacement(300, 4),
    })
    expect(decision.action).toBe('rebase')
    expect(decision.fields).toEqual(['parameters'])
    expect(decision.overlapping).toEqual([])
  })

  it('rebases a second edit when its own preview never reached the server', () => {
    // Two writes in a row, both refused because the other side moved the card.
    // The classroom judges the second one against the server state the first
    // was based on. Its own unacknowledged preview is not a base: with it, the
    // other side looks as if it had moved the parameter back, and an
    // independent edit was reported as a conflict.
    const server = graph()
    const mine = withParameter(5, 4)
    const theirs = withPlacement(400, 4)

    const decision = decideStaleWrite({ base: server, mine, theirs })
    expect(decision.action).toBe('rebase')
    expect(decision.fields).toEqual(['parameters'])
    expect(decision.overlapping).toEqual([])

    const merged = rebaseOnto(theirs, mine, decision.fields)
    expect(merged.definition.parameters[0].value).toBe(5)
    expect(merged.placement.x).toBe(400)

    expect(decideStaleWrite({ base: withParameter(1.5), mine, theirs }).action).toBe('conflict')
  })

  it('rebases a parameter edit when the other side only shared a view', () => {
    // This is the case that used to interrupt a teacher: sharing a window bumps
    // the graph revision, and an unrelated parameter edit was refused with it.
    const decision = decideStaleWrite({
      base: graph(),
      mine: withParameter(2),
      theirs: withView(-5, 7),
    })
    expect(decision.action).toBe('rebase')
    expect(decision.overlapping).toEqual([])
  })

  it('rebases a placement change when the other side edited the mathematics', () => {
    const decision = decideStaleWrite({
      base: graph(),
      mine: withPlacement(220),
      theirs: withParameter(4, 5),
    })
    expect(decision.action).toBe('rebase')
    expect(decision.overlapping).toEqual([])
  })

  it('reports a conflict when both sides changed the same parameter', () => {
    const decision = decideStaleWrite({
      base: graph(),
      mine: withParameter(2),
      theirs: withParameter(5, 6),
    })
    expect(decision.action).toBe('conflict')
    expect(decision.overlapping).toEqual(['parameters'])
  })

  it('reports a conflict when both sides changed the view differently', () => {
    const decision = decideStaleWrite({
      base: graph(),
      mine: withView(-2),
      theirs: withView(4, 9),
    })
    expect(decision.action).toBe('conflict')
    expect(decision.overlapping).toEqual(['view'])
  })

  it('adopts rather than asking about a write that changes nothing', () => {
    const decision = decideStaleWrite({
      base: graph(),
      mine: graph(),
      theirs: withParameter(9, 11),
    })
    expect(decision.action).toBe('adopt')
  })

  it('treats an unknown base as a conflict instead of guessing', () => {
    // Guessing "no overlap" here would silently overwrite another person's work.
    const decision = decideStaleWrite({
      base: null,
      mine: withParameter(2),
      theirs: withParameter(5, 6),
    })
    expect(decision.action).toBe('conflict')
  })
})

describe('rebasing keeps the content and takes the revision', () => {
  it('applies my changed field on the server revision', () => {
    const mine = withParameter(2, 3)
    const theirs = withPlacement(300, 8)
    const rebased = rebaseOnto(theirs, mine, ['parameters'])
    expect(rebased.meta?.revision).toBe(8)
    expect(rebased.definition.parameters[0].value).toBe(2)
  })

  it("does not undo the other side's change to a field I did not touch", () => {
    // The write replaces the whole spec, so a rebase that started from `mine`
    // would put the card back where I had it and silently undo their move.
    const mine = withParameter(2, 3)
    const theirs = withPlacement(300, 8)
    const rebased = rebaseOnto(theirs, mine, ['parameters'])
    expect(rebased.placement.x).toBe(300)
  })

  it('keeps my placement when placement is the field I changed', () => {
    const rebased = rebaseOnto(withParameter(4, 9), withPlacement(220, 3), ['placement'])
    expect(rebased.placement.x).toBe(220)
    expect(rebased.definition.parameters[0].value).toBe(4)
    expect(rebased.meta?.revision).toBe(9)
  })

  it('keeps the original author when the server copy has none', () => {
    const theirs = { ...withPlacement(300, 8), meta: undefined as never }
    const rebased = rebaseOnto(theirs, withParameter(2, 3), ['parameters'])
    expect(rebased.meta?.createdBy).toBe('u1')
    expect(rebased.meta?.revision).toBe(0)
  })
})
