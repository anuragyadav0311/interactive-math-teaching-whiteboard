import { createElement as h } from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// The graph layer only needs one pure helper from Excalidraw. Mocking the package
// keeps this test about the graph components instead of about Excalidraw's
// bundler entry points (its dev build cannot resolve `roughjs` under node).
vi.mock('@excalidraw/excalidraw', () => ({
  sceneCoordsToViewportCoords: ({
    sceneX,
    sceneY,
  }: {
    sceneX: number
    sceneY: number
  }) => ({ x: sceneX, y: sceneY }),
}))
import { GraphCard } from './GraphCard.tsx'
import { Graph3DEditor } from '../Graph3D/Graph3DEditor.tsx'
import { GraphParameterControls } from './GraphParameterControls.tsx'
import { GraphEditor } from './GraphEditor.tsx'
import { GraphBoardLayer } from './GraphBoardLayer.tsx'
import { createCurve, createGraphSpec, DEFAULT_VIEW } from '../../graph/spec.ts'
import { finishNumberDraft, parseNumberDraft } from './EditorControls.tsx'
import type { AnyGraphSpec, GraphParameter, GraphSpec } from '../../types/graph.ts'

/**
 * Rendering assertions without a browser.
 *
 * `renderToStaticMarkup` runs the real components, so these prove what actually
 * reaches the DOM — how many paths a discontinuous function produces, which
 * controls a viewer sees, whether a slider has a range or a number input. Visual
 * confirmation was captured in a headless browser during M7.4 verification.
 */

function specWith(expressions: string[], patch: Partial<GraphSpec> = {}): GraphSpec {
  const base = createGraphSpec()
  return {
    ...base,
    ...patch,
    definition: {
      ...base.definition,
      curves: expressions.map((expression, index) =>
        createCurve(index, expression, { id: `cur_${index}` }),
      ),
      ...(patch.definition ?? {}),
    },
  }
}

const noop = vi.fn()

function cardMarkup(spec: GraphSpec, canWrite: boolean, selected = false): string {
  return renderToStaticMarkup(
    h(GraphCard, {
      spec,
      selected,
      canWrite,
      zoom: 1,
      // No marks and no highlight strokes: these cases are about the plot itself.
      annotations: [],
      myStrokes: [],
      peerStrokes: [],
      isHighlightActive: false,
      canHighlight: true,
      onAddAnnotation: noop,
      onEraseAnnotation: noop,
      onUpdateMyStrokes: noop,
      onSelect: noop,
      onEdit: noop,
      onDelete: noop,
      onResetView: noop,
      onPreviewPlacement: noop,
      onCommitPlacement: noop,
      onPreviewView: noop,
      onCommitView: noop,
      onPreviewParameter: noop,
      onCommitParameter: noop,
    }),
  )
}

function pathCount(markup: string): number {
  // The card chrome now carries vector icons, so the count has to be scoped to
  // the plot itself: otherwise a curve count would follow the number of icons.
  const start = markup.indexOf('class="graph-canvas-svg"')
  if (start === -1) return 0
  const end = markup.indexOf('</svg>', start)
  const plot = markup.slice(start, end === -1 ? undefined : end)
  return (plot.match(/<path /g) ?? []).length
}

describe('a writer sees a complete, editable card', () => {
  const markup = cardMarkup(specWith(['2x + 3', 'x^2']), true)

  it('renders the plot', () => {
    expect(markup).toContain('<svg')
    expect(pathCount(markup)).toBe(2)
  })

  it('offers fit, edit and delete', () => {
    expect(markup).toContain('aria-label="Edit graph"')
    expect(markup).toContain('aria-label="Fit graph to its curves"')
    expect(markup).toContain('aria-label="Delete graph"')
  })

  it('offers zoom in and zoom out on the plot', () => {
    // Explicit buttons, so the window can be changed without a wheel.
    expect(markup).toContain('aria-label="Zoom in"')
    expect(markup).toContain('aria-label="Zoom out"')
    expect(markup).toContain('aria-label="Zoom graph"')
  })

  it('offers a move handle and a resize handle', () => {
    expect(markup).toContain('graph-drag-handle')
    expect(markup).toContain('graph-resize-handle')
  })

  it('shows a legend entry per visible curve', () => {
    expect(markup).toContain('graph-legend')
    expect(markup).toContain('y = 2x + 3')
    expect(markup).toContain('y = x^2')
  })
})

describe('a read-only student sees the graph and no management controls', () => {
  const markup = cardMarkup(specWith(['sin(x)']), false)

  it('still renders the plot', () => {
    expect(markup).toContain('<svg')
    expect(pathCount(markup)).toBe(1)
  })

  it('has no edit, delete or resize controls, but keeps navigation', () => {
    expect(markup).not.toContain('aria-label="Edit graph"')
    expect(markup).not.toContain('aria-label="Delete graph"')
    expect(markup).not.toContain('graph-resize-handle')
    // M8.Q6 A-04: read-only participants keep pan/zoom/fit navigation.
    expect(markup).toContain('aria-label="Fit graph to its curves"')
    expect(markup).toContain('aria-label="Zoom in"')
  })

  it('is marked read-only so it does not intercept board input', () => {
    expect(markup).toContain('is-readonly')
  })
})

describe('discontinuities reach the DOM as separate paths', () => {
  it('draws 1/x as two branches', () => {
    expect(pathCount(cardMarkup(specWith(['1/x']), true))).toBe(2)
  })

  it('draws tan(x) as several branches', () => {
    expect(pathCount(cardMarkup(specWith(['tan(x)']), true))).toBeGreaterThan(2)
  })
})

describe('parameter controls match the specification', () => {
  // M8.P2 moved the sliders out of the graph card into the docked inspector,
  // so the contract is on `GraphParameterControls`; the card-level assertion
  // below only pins that a read-only viewer never sees a slider.
  function controlsMarkup(parameters: GraphParameter[]): string {
    return renderToStaticMarkup(
      h(GraphParameterControls, { parameters, onChange: noop, onCommit: noop }),
    )
  }

  it('renders a slider with the declared range', () => {
    const markup = controlsMarkup([{ name: 'a', value: 1, min: -5, max: 5, step: 0.1 }])
    expect(markup).toContain('type="range"')
    expect(markup).toContain('min="-5"')
    expect(markup).toContain('max="5"')
    expect(markup).toContain('step="0.1"')
  })

  it('does not invent a range when the spec has none', () => {
    const markup = controlsMarkup([{ name: 'a', value: 2 }])
    expect(markup).not.toContain('type="range"')
    expect(markup).toContain('type="number"')
  })

  it('hides parameter controls from a read-only viewer', () => {
    const spec = specWith(['a*x'], {
      definition: {
        ...createGraphSpec().definition,
        curves: [createCurve(0, 'a*x', { id: 'cur_a' })],
        parameters: [{ name: 'a', value: 1, min: 0, max: 2 }],
      },
    })
    expect(cardMarkup(spec, false)).not.toContain('type="range"')
    expect(cardMarkup(spec, false)).not.toContain('type="number"')
  })
})

describe('empty and error states are explained, not blank', () => {
  it('says there is nothing visible rather than showing an empty axis', () => {
    const spec = specWith(['sqrt(x)'], {
      definition: {
        ...createGraphSpec().definition,
        domain: { min: -10, max: -1 },
        curves: [createCurve(0, 'sqrt(x)', { id: 'cur_a' })],
      },
      view: { ...DEFAULT_VIEW, xMin: -10, xMax: -1 },
    })
    expect(cardMarkup(spec, true)).toContain('No defined points were found in this window.')
  })

  it('distinguishes an offscreen function from an undefined expression', () => {
    const spec = specWith(['2000'])
    const markup = cardMarkup(spec, true)
    expect(pathCount(markup)).toBe(0)
    expect(markup).toContain('No curve intersects this window.')
  })

  it('announces a sampling limit even when some geometry can be drawn', () => {
    const markup = cardMarkup(specWith(['sin(1758*pi*x)'], {
      view: { ...DEFAULT_VIEW, xMin: 0, xMax: 1 },
    }), true)
    expect(markup).toContain('Some detail is unresolved.')
    expect(pathCount(markup)).toBeGreaterThan(0)
  })

  it('says an invalid expression cannot be drawn', () => {
    const markup = cardMarkup(specWith(['sin(x']), true)
    expect(markup).toContain('cannot be drawn')
  })
})

describe('the editor', () => {
  it('states the graph type it edits without advertising what it cannot do', () => {
    const markup = renderToStaticMarkup(
      h(GraphEditor, { open: true, initialSpec: null, onSave: noop, onClose: noop }),
    )
    // The type is said once, positively, in the subtitle.
    expect(markup).toContain('y = f(x)')
    // M8.U3 replaced the dead end ("other graph types are not available yet")
    // with the way back to the picker, so the note now says where the type is
    // fixed rather than that nothing else exists. The picker is only reachable
    // from a saved graph's editor when the board offers it, hence no control here.
    expect(markup).toContain('A saved graph keeps the type it was created with')
    expect(markup).not.toContain('Change graph type')
    // No 3D, polar or implicit option is offered as if it existed.
    expect(markup).not.toContain('polar')
  })

  it('returns to the type picker instead of dead-ending a new graph', () => {
    const onChangeType = vi.fn()
    const markup = renderToStaticMarkup(
      h(GraphEditor, {
        open: true,
        initialSpec: null,
        onSave: noop,
        onClose: noop,
        onChangeType,
      }),
    )
    // The 3D scene is reachable from the picker, so the editor may name it, but
    // it still offers no polar or implicit plotting of its own.
    expect(markup).toContain('← Change graph type')
    expect(markup).toContain('Need a surface instead?')
    expect(markup).not.toContain('polar')
  })

  it('offers the documented function templates', () => {
    const markup = renderToStaticMarkup(
      h(GraphEditor, { open: true, initialSpec: null, onSave: noop, onClose: noop }),
    )
    for (const label of ['Linear', 'Parabola', 'Polynomial', 'Trigonometric', 'Exponential', 'Logarithmic']) {
      expect(markup).toContain(label)
    }
  })

  it('shows the grammar help rather than a bare input', () => {
    const markup = renderToStaticMarkup(
      h(GraphEditor, { open: true, initialSpec: null, onSave: noop, onClose: noop }),
    )
    expect(markup).toContain('sin, cos, tan')
    expect(markup).toContain('base 10')
  })

  it('blocks saving while the expression is invalid', () => {
    const broken = specWith(['sin(x'])
    const markup = renderToStaticMarkup(
      h(GraphEditor, { open: true, initialSpec: broken, onSave: noop, onClose: noop }),
    )
    expect(markup).toContain('Missing a closing')
    expect(markup).toMatch(/<button[^>]*type="submit"[^>]*disabled/)
  })

  it('allows saving a valid graph', () => {
    const markup = renderToStaticMarkup(
      h(GraphEditor, { open: true, initialSpec: null, onSave: noop, onClose: noop }),
    )
    expect(markup).not.toMatch(/<button[^>]*type="submit"[^>]*disabled/)
  })

  it('previews the draft with the same renderer as the board', () => {
    const markup = renderToStaticMarkup(
      h(GraphEditor, { open: true, initialSpec: null, onSave: noop, onClose: noop }),
    )
    expect(markup).toContain('editor-preview-frame')
    expect(markup).toContain('<svg')
  })
})

describe('the layer', () => {
  const graph = createGraphSpec()

  function layerMarkup(
    graphs: AnyGraphSpec[],
    canWrite: boolean,
    overrides: Record<string, unknown> = {},
  ): string {
    return renderToStaticMarkup(
      h(GraphBoardLayer, {
        excalidrawAPI: null,
        graphs,
        selectedId: null,
        canWrite,
        isHighlightActive: false,
        canHighlight: true,
        // No marks and no highlight strokes: these cases are about the layer's
        // own controls.
        graphAnnotations: [],
        highlightMap: {},
        currentUserId: 'usr_test',
        onAddAnnotation: noop,
        onEraseAnnotation: noop,
        onUpdateMyStrokes: noop,
        onSelect: noop,
        onEdit: noop,
        onDelete: noop,
        onResetView: noop,
        onPreviewPlacement: noop,
        onCommitPlacement: noop,
        onPreviewView: noop,
        onCommitView: noop,
        onPreviewParameter: noop,
        onCommitParameter: noop,
        canUndo: false,
        canRedo: false,
        undoLabel: null,
        redoLabel: null,
        onUndo: noop,
        onRedo: noop,
        conflicts: {},
        onResolveConflict: noop,
        onDismissConflict: noop,
        ...overrides,
      }),
    )
  }

  it('renders a card per graph', () => {
    expect(layerMarkup([graph], true)).toContain('data-graph-id')
  })

  it('explains a graph it cannot draw instead of hiding it', () => {
    const opaque: AnyGraphSpec = {
      id: 'grf_00000000-0000-4000-8000-000000000000',
      schemaVersion: 2,
      kind: 'surface-3d',
      placement: { x: 0, y: 0, width: 320, height: 200, zIndex: 1 },
    }
    expect(layerMarkup([opaque], true)).toContain('newer version of the app')
  })

  it('is empty for a room with no graphs', () => {
    expect(layerMarkup([], true)).not.toContain('data-graph-id')
  })
})

describe('graph undo/redo controls', () => {
  const graph = createGraphSpec()

  function markup(overrides: Record<string, unknown>, canWrite = true): string {
    return renderToStaticMarkup(
      h(GraphBoardLayer, {
        excalidrawAPI: null,
        graphs: [graph],
        selectedId: null,
        canWrite,
        isHighlightActive: false,
        canHighlight: true,
        // No marks and no highlight strokes: these cases are about the layer's
        // own controls.
        graphAnnotations: [],
        highlightMap: {},
        currentUserId: 'usr_test',
        onAddAnnotation: noop,
        onEraseAnnotation: noop,
        onUpdateMyStrokes: noop,
        onSelect: noop,
        onEdit: noop,
        onDelete: noop,
        onResetView: noop,
        onPreviewPlacement: noop,
        onCommitPlacement: noop,
        onPreviewView: noop,
        onCommitView: noop,
        onPreviewParameter: noop,
        onCommitParameter: noop,
        canUndo: false,
        canRedo: false,
        undoLabel: null,
        redoLabel: null,
        onUndo: noop,
        onRedo: noop,
        conflicts: {},
        onResolveConflict: noop,
        onDismissConflict: noop,
        ...overrides,
      }),
    )
  }

  it('offers both controls but disables them with nothing to undo', () => {
    const html = markup({})
    expect(html).toContain('Undo graph edit')
    expect(html).toContain('Redo graph edit')
    // `disabled` on the buttons: an enabled control that does nothing is a lie.
    expect(html).toContain('disabled=""')
  })

  it('names the edit an undo would revert', () => {
    const html = markup({ canUndo: true, undoLabel: 'move graph' })
    expect(html).toContain('Undo move graph')
  })

  it('hides the controls from a read-only participant', () => {
    const html = markup({ canUndo: true, undoLabel: 'move graph' }, false)
    expect(html).not.toContain('Undo graph edit')
  })
})

describe('a stale graph write is shown, not swallowed', () => {
  const graph = createGraphSpec()

  it('renders an explicit conflict state with a way out of it', () => {
    const html = renderToStaticMarkup(
      h(GraphBoardLayer, {
        excalidrawAPI: null,
        graphs: [graph],
        selectedId: null,
        canWrite: true,
        isHighlightActive: false,
        canHighlight: true,
        // No marks and no highlight strokes: these cases are about the layer's
        // own controls.
        graphAnnotations: [],
        highlightMap: {},
        currentUserId: 'usr_test',
        onAddAnnotation: noop,
        onEraseAnnotation: noop,
        onUpdateMyStrokes: noop,
        onSelect: noop,
        onEdit: noop,
        onDelete: noop,
        onResetView: noop,
        onPreviewPlacement: noop,
        onCommitPlacement: noop,
        onPreviewView: noop,
        onCommitView: noop,
        onPreviewParameter: noop,
        onCommitParameter: noop,
        canUndo: false,
        canRedo: false,
        undoLabel: null,
        redoLabel: null,
        onUndo: noop,
        onRedo: noop,
        conflicts: { [graph.id]: 'Your change was not saved.' },
        onResolveConflict: noop,
        onDismissConflict: noop,
      }),
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain('Your change was not saved.')
    // Both choices must be reachable: keep the local edit, or accept the server's.
    expect(html).toContain('Use my version')
    expect(html).toContain('Keep theirs')
  })

  it('shows no conflict strip for a graph that saved normally', () => {
    const html = renderToStaticMarkup(
      h(GraphBoardLayer, {
        excalidrawAPI: null,
        graphs: [graph],
        selectedId: null,
        canWrite: true,
        isHighlightActive: false,
        canHighlight: true,
        // No marks and no highlight strokes: these cases are about the layer's
        // own controls.
        graphAnnotations: [],
        highlightMap: {},
        currentUserId: 'usr_test',
        onAddAnnotation: noop,
        onEraseAnnotation: noop,
        onUpdateMyStrokes: noop,
        onSelect: noop,
        onEdit: noop,
        onDelete: noop,
        onResetView: noop,
        onPreviewPlacement: noop,
        onCommitPlacement: noop,
        onPreviewView: noop,
        onCommitView: noop,
        onPreviewParameter: noop,
        onCommitParameter: noop,
        canUndo: false,
        canRedo: false,
        undoLabel: null,
        redoLabel: null,
        onUndo: noop,
        onRedo: noop,
        conflicts: {},
        onResolveConflict: noop,
        onDismissConflict: noop,
      }),
    )
    expect(html).not.toContain('Use my version')
  })
})

// M8.P3: the 2D and 3D creation editors share one type-switching contract.
describe('the 3D editor matches the 2D type navigation', () => {
  it('offers no type switch when the caller provides none (saved scene)', () => {
    const markup = renderToStaticMarkup(
      h(Graph3DEditor, { open: true, initialSpec: null, onSave: noop, onClose: noop }),
    )
    expect(markup).not.toContain('Change graph type')
  })

  it('returns to the type picker for a new scene, like the 2D editor', () => {
    const onChangeType = vi.fn()
    const markup = renderToStaticMarkup(
      h(Graph3DEditor, {
        open: true,
        initialSpec: null,
        onSave: noop,
        onClose: noop,
        onChangeType,
      }),
    )
    expect(markup).toContain('← Change graph type')
  })
})

// ---------------------------------------------------------------------------
// M8.P5.2 §2 — what a number field accepts while it is being typed, and what a
// finished entry means. `Number(text)` maps "" and "  " to 0, so this suite pins
// the opposite contract: an unfinished entry changes nothing and never commits a
// zero the teacher did not type.
// ---------------------------------------------------------------------------

describe('M8.P5.2 §2 number field drafts', () => {
  it('accepts only a complete decimal, not whatever Number() coerces', () => {
    expect(parseNumberDraft('2.4')).toBe(2.4)
    expect(parseNumberDraft('2.')).toBe(2)
    expect(parseNumberDraft('.5')).toBe(0.5)
    expect(parseNumberDraft('-.5')).toBe(-0.5)
    expect(parseNumberDraft('+3')).toBe(3)
    expect(parseNumberDraft('1e3')).toBe(1000)
    expect(parseNumberDraft('1E-2')).toBe(0.01)
    expect(parseNumberDraft(' 8.5 ')).toBe(8.5)
    for (const unfinished of ['', ' ', '-', '+', '.', '-.', '1e', '1e-', '--2', '2,4', '0x10', 'Infinity', 'NaN']) {
      expect(parseNumberDraft(unfinished), JSON.stringify(unfinished)).toBeNull()
    }
  })

  it('treats a cleared field as unfinished: no zero is committed and the old value returns', () => {
    expect(finishNumberDraft('', 2.4)).toEqual({ text: '2.4', commit: null })
    expect(finishNumberDraft('   ', -1)).toEqual({ text: '-1', commit: null })
    expect(finishNumberDraft('-', 8.5)).toEqual({ text: '8.5', commit: null })
  })

  it('commits a completed entry exactly once and normalises its text', () => {
    expect(finishNumberDraft('2.40', 0)).toEqual({ text: '2.4', commit: 2.4 })
    expect(finishNumberDraft('8.500', 0)).toEqual({ text: '8.5', commit: 8.5 })
    expect(finishNumberDraft('1e3', 0)).toEqual({ text: '1000', commit: 1000 })
  })

  it('leaves an invalid entry alone when it loses focus', () => {
    expect(finishNumberDraft('0x10', 8.5)).toEqual({ text: '8.5', commit: null })
    expect(finishNumberDraft('abc', 8.5)).toEqual({ text: '8.5', commit: null })
  })

  // Regression: Escape blurs the input, and the blur handler still holds the
  // draft it was typed against. The discarded entry must not be committed, and
  // the text must go back to the value the field started with, not to the
  // preview the typing had already applied.
  it('never commits an entry the teacher cancelled with Escape', () => {
    expect(finishNumberDraft('5', 2, true)).toEqual({ text: '2', commit: null })
    expect(finishNumberDraft('3.75', 1.2646, true)).toEqual({ text: '1.2646', commit: null })
    // The same text on the blur path still commits: only cancel refuses it.
    expect(finishNumberDraft('5', 2)).toEqual({ text: '5', commit: 5 })
  })

  it('cancels before it blurs, so the blur handler sees the cancel', () => {
    const source = readFileSync(new URL('./EditorControls.tsx', import.meta.url), 'utf8')
    const escapes = [...source.matchAll(/event\.key === 'Escape'/g)].map((match) =>
      source.slice(match.index, match.index + 480),
    )
    expect(escapes).toHaveLength(2)
    for (const branch of escapes) {
      expect(branch).toContain('cancel()')
      expect(branch.indexOf('blur()')).toBeGreaterThan(branch.indexOf('cancel()'))
      expect(branch).not.toContain('setText(String(value))')
    }
  })
})
