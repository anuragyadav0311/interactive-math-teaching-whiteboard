import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { GraphEditor } from './GraphEditor.tsx'
import { GraphCard } from './GraphCard.tsx'
import { GraphParameterControls } from './GraphParameterControls.tsx'
import { createCurve, createGraphSpec } from '../../graph/spec.ts'
import type { GraphSpec } from '../../types/graph.ts'

/**
 * Accessibility of the graph surface.
 *
 * These are DOM assertions on the real components — labels, roles, live regions
 * and the keyboard path — not source-string checks. Colour contrast is measured
 * separately in `contrast.test.ts`, which computes the ratios.
 */

vi.mock('@excalidraw/excalidraw', () => ({
  sceneCoordsToViewportCoords: ({ sceneX, sceneY }: { sceneX: number; sceneY: number }) => ({
    x: sceneX,
    y: sceneY,
  }),
}))

const noop = vi.fn()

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

function cardMarkup(spec: GraphSpec, canWrite = true): string {
  return renderToStaticMarkup(
    h(GraphCard, {
      spec,
      selected: false,
      canWrite,
      zoom: 1,
      // No marks and no highlight strokes: these cases are about the card's own
      // labels and keyboard path.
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
      canUndo: false,
      canRedo: false,
      undoLabel: null,
      redoLabel: null,
      onUndo: noop,
      onRedo: noop,
      conflict: null,
      onResolveConflict: noop,
      onDismissConflict: noop,
    }),
  )
}

function editorMarkup(initialSpec: GraphSpec | null = null): string {
  return renderToStaticMarkup(
    h(GraphEditor, { open: true, initialSpec, onSave: noop, onClose: noop }),
  )
}

describe('the graph card', () => {
  const markup = cardMarkup(specWith(['2x + 3']))

  it('has an accessible name describing the graph', () => {
    expect(markup).toContain('aria-label="Graph: y = 2x + 3"')
  })

  it('exposes the plot as an image with a mathematical description', () => {
    expect(markup).toContain('role="img"')
    expect(markup).toMatch(/aria-label="Graph of y = 2x \+ 3, x from -10 to 10\."/)
  })

  it('labels every control', () => {
    for (const label of [
      'aria-label="Edit graph"',
      'aria-label="Delete graph"',
      'aria-label="Fit graph to its curves"',
      'aria-label="Zoom in"',
      'aria-label="Zoom out"',
      'aria-label="Move graph y = 2x + 3. Use arrow keys to nudge."',
    ]) {
      expect(markup).toContain(label)
    }
  })

  it('offers a keyboard move path on a real button', () => {
    // The handle is a <button>, so it is focusable and Enter/Space work; arrow
    // keys nudge it, which is what the aria-label promises.
    expect(markup).toMatch(/<button[^>]*class="graph-drag-handle"/)
    expect(markup).not.toMatch(/<button[^>]*class="graph-drag-handle"[^>]*tabindex="-1"/)
  })

  it('lets a viewer focus the plot, navigate it and read a coordinate off it', () => {
    // M8.Q6 A-04: an admitted read-only participant keeps contextual inspection
    // and navigation (pan, zoom, keyboard cursor) without write authority.
    const viewer = cardMarkup(specWith(['2x + 3']), false)
    const plot = viewer.slice(
      viewer.indexOf('class="graph-canvas'),
      viewer.indexOf('class="graph-canvas') + 340,
    )
    expect(plot).toContain('tabindex="0"')
    expect(plot).toContain('Arrow keys move the inspection cursor, Enter pins, Escape clears')
    expect(plot).toContain('Drag to pan, scroll to zoom, click a curve to pin')

    // Navigation is not a write: the viewer still has no editing controls.
    expect(viewer).not.toContain('aria-label="Edit graph"')
    expect(viewer).not.toContain('aria-label="Delete graph"')
    expect(viewer).not.toContain('graph-resize-handle')

    // The writer's plot keeps the fuller promise, and stays reachable too.
    expect(markup).toContain('Drag to pan, scroll to zoom, click a curve to pin')
  })

  it('lists the legend as a labelled list', () => {
    expect(markup).toContain('aria-label="Plotted functions"')
    expect(markup).toContain('<ul')
  })

  it('gives each parameter slider a label and a value readout', () => {
    // M8.P2: the sliders live in the inspector's parameter group, not on the
    // card, so the labelling contract is asserted on that component.
    const markup = renderToStaticMarkup(
      h(GraphParameterControls, {
        parameters: [{ name: 'a', value: 1, min: 0, max: 4, step: 0.5 }],
        onChange: noop,
        onCommit: noop,
      }),
    )
    expect(markup).toMatch(/<label[^>]*for="param-a"/)
    expect(markup).toContain('id="param-a"')
    expect(markup).toContain('aria-valuetext')
  })
})

describe('the editor dialog', () => {
  const markup = editorMarkup()

  it('is a modal dialog with a heading', () => {
    expect(markup).toContain('<dialog')
    expect(markup).toContain('classroom-dialog')
    expect(markup).toContain('aria-labelledby')
    expect(markup).toContain('Add graph')
  })

  it('labels the expression input', () => {
    expect(markup).toMatch(/<label[^>]*for="graph-expression-/)
  })

  it('announces a validation error and links it to the input', () => {
    const broken = editorMarkup(specWith(['sin(x']))
    expect(broken).toContain('role="alert"')
    expect(broken).toContain('aria-invalid="true"')
    expect(broken).toMatch(/aria-describedby="graph-expression-[^"]+-error"/)
    expect(broken).toMatch(/id="graph-expression-[^"]+-error"/)
  })

  it('keeps the save button disabled while an error stands', () => {
    const broken = editorMarkup(specWith(['sin(x']))
    expect(broken).toMatch(/<button[^>]*type="submit"[^>]*disabled/)
  })

  it('groups controls into named fieldsets and disclosed sections', () => {
    for (const legend of ['Graph type', 'Functions']) {
      expect(markup).toContain(legend)
    }
    expect(markup.match(/<fieldset/g)?.length).toBeGreaterThanOrEqual(2)
    // M8.U3: everything past the basic flow is a native <details> group whose
    // <summary> names it, so the controls stay grouped without a wall of fields.
    for (const section of ['Domain and range', 'Axes, grid and legend', 'Parameters and sliders']) {
      expect(markup).toContain(section)
    }
    expect(markup.match(/<summary/g)?.length).toBeGreaterThanOrEqual(3)
  })

  it('gives every template chip a title', () => {
    expect(markup).toMatch(/<button[^>]*title="y = 2x \+ 3"/)
  })
})

describe('theme independence', () => {
  it('does not hardcode a text colour that would fail in either theme', () => {
    // The card takes its ink from theme variables; the plot is a paper surface
    // with its own dark ink, so it reads in both themes.
    const markup = cardMarkup(specWith(['sin(x)']))
    expect(markup).not.toContain('color: #000')
    expect(markup).not.toContain('fill="#000"')
  })
})

describe('honest labels', () => {
  it('never promises an aspect-ratio lock or equal units', () => {
    // The stored field is `lockAspect`, but the behaviour only ties the two axis
    // zoom levels together — it does not force equal units. Wording that claimed
    // otherwise would be a promise the renderer never keeps.
    const markup = editorMarkup().toLowerCase()
    expect(markup).not.toContain('lock aspect')
    expect(markup).not.toContain('equal units')
  })

  it('names the equal-scale behaviour and warns about independent scaling', () => {
    // M8.U2: the advanced option is independent axis scaling, and the editor must
    // say out loud that it distorts apparent angles. The control lives behind the
    // "More options" disclosure, which is internal state and not reachable from a
    // static render, so the wording is read from the component that owns it.
    const source = readFileSync('src/components/Graph/GraphEditor.tsx', 'utf8')
    expect(source).toContain('Equal scale on both axes')
    expect(source).toContain('distort apparent slopes and angles')
    expect(source.toLowerCase()).not.toContain('lock aspect')
  })
})
