import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Structural guards for the graph layer.
 *
 * The behaviour these protect cannot be asserted from markup: whether a click on
 * a graph reaches Excalidraw, whether a wheel over a plot zooms the board, and
 * whether the graph module ever grew an `eval`. They are pinned as source
 * invariants, the same way the M5 toolbar guards work.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')

const css = read('App.css')

/** The declarations of one rule, from its selector to its closing brace. */
function ruleOf(selector: string): string {
  // Anchor to a line start: `.graph-card {` also appears inside the
  // `.is-passthru .graph-card` selector list, which is a different rule.
  const start = css.indexOf(`\n${selector} {`)
  expect(start, `missing CSS rule ${selector}`).toBeGreaterThan(-1)
  return css.slice(start, css.indexOf('}', start))
}
const canvas = read('components/Graph/GraphCanvas.tsx')
const card = read('components/Graph/GraphCard.tsx')
const layer = read('components/Graph/GraphBoardLayer.tsx')
const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
const page = read('pages/ClassroomPage.tsx')
const toolbar = read('components/Whiteboard/BoardToolbar.tsx')

describe('the layer does not steal board input', () => {
  it('is click-through except for the cards', () => {
    expect(ruleOf('.graph-board-layer')).toContain('pointer-events: none')
    expect(ruleOf('.graph-card')).toContain('pointer-events: auto')
  })

  it('stops wheel and pointer events before they reach the canvas', () => {
    // A wheel that escapes zooms the whole board; a pointerdown that escapes
    // starts a selection rectangle behind the card.
    const wheelHandler = canvas.slice(canvas.indexOf('const handleWheel'))
    expect(wheelHandler.slice(0, 400)).toContain('event.stopPropagation()')

    const pointerHandler = canvas.slice(canvas.indexOf('const handlePointerDown'))
    expect(pointerHandler.slice(0, 400)).toContain('event.stopPropagation()')
  })

  it('stops the card from forwarding a pointerdown to the board', () => {
    expect(card).toContain('event.stopPropagation()')
  })

  it('sits above equations but below the cursor layer is not required', () => {
    // Graphs are larger than equation cards and must not be buried by them.
    const graphZ = ruleOf('.graph-board-layer').match(/z-index:\s*(\d+)/)?.[1]
    const equationZ = ruleOf('.equation-board-layer').match(/z-index:\s*(\d+)/)?.[1]
    expect(Number(graphZ)).toBeGreaterThan(Number(equationZ))
  })
})

describe('the layer is mounted alongside Excalidraw, not inside it', () => {
  it('renders as a sibling of the equation layer', () => {
    expect(wrapper).toContain('<GraphBoardLayer')
    expect(wrapper).toContain('<EquationBoardLayer')
  })

  it('does not touch Excalidraw internals', () => {
    for (const source of [layer, card, canvas]) {
      expect(source).not.toContain('__excalidraw')
      expect(source).not.toContain('document.querySelector(".excalidraw')
    }
    // The one Excalidraw API used is the public coordinate helper.
    expect(layer).toContain('sceneCoordsToViewportCoords')
  })
})

describe('no expression is ever executed', () => {
  const graphFiles = [
    'graph/expr.ts',
    'graph/sampler.ts',
    'graph/scene.ts',
    'graph/spec.ts',
  ]

  for (const file of graphFiles) {
    it(`${file} contains no dynamic code execution`, () => {
      const source = read(file)
      expect(source).not.toMatch(/\beval\s*\(/)
      expect(source).not.toMatch(/new\s+Function\s*\(/)
      expect(source).not.toMatch(/Function\s*\(\s*["'`]/)
      expect(source).not.toContain('document.write')
    })
  }
})

describe('permissions gate the UI', () => {
  it('graph actions go through the board-write gate', () => {
    expect(page).toContain('canEditGraphObjects')
    expect(page).toContain('canEditGraphs({ canWrite: canViewerWrite })')
  })

  it('the toolbar disables the graph button without write access', () => {
    const graphGroup = toolbar.slice(toolbar.indexOf('aria-label="Graphs"'))
    expect(graphGroup.slice(0, 400)).toContain('disabled={!canWriteGraphs}')
  })

  it('a student never receives the editor handlers as enabled', () => {
    // The layer receives `canWrite` from the same gate the cards use, so a
    // read-only viewer gets no drag, resize or parameter controls.
    expect(wrapper).toContain('canWrite={canEditGraphs}')
  })
})

describe('graph editing is a board action, not a second mode', () => {
  it('does not introduce a separate graph toolbar', () => {
    expect(toolbar).toContain('aria-label="Graphs"')
    // The graph button lives in the one board toolbar, beside equations.
    const graphIndex = toolbar.indexOf('aria-label="Graphs"')
    const equationIndex = toolbar.indexOf('aria-label="Equations"')
    expect(Math.abs(graphIndex - equationIndex)).toBeLessThan(2000)
  })

  it('opens the editor from the same page that owns the equation editor', () => {
    expect(page).toContain('<GraphEditor')
    expect(page).toContain('<EquationEditor')
  })
})

/**
 * The annotation layer.
 *
 * These are the invariants that a markup assertion cannot reach: which channel a
 * mark travels on, and whether painting over a graph takes the pointer away from
 * the board.
 */
describe('graph annotations', () => {
  const annotationLayer = read('components/Graph/GraphAnnotationLayer.tsx')
  const highlightOverlay = read('components/Whiteboard/HighlightOverlay.tsx')

  it('is click-through until a drawing tool is held', () => {
    // A card with marks on it must still pan and still pin a coordinate.
    expect(ruleOf('.graph-annotation-svg')).toContain('pointer-events: none')
    expect(ruleOf('.graph-annotation-svg.is-drawing')).toContain('pointer-events: auto')
    expect(annotationLayer).toContain('is-drawing')
  })

  it('is clipped to the plot, so a stroke cannot cover the axis labels', () => {
    const host = ruleOf('.graph-overlay-host')
    expect(host).toContain('overflow: hidden')
    expect(canvas).toContain('graph-overlay-host')
  })

  it('keeps the highlighter on the ephemeral channel', () => {
    // The whole point of the permission split: a participant who may only
    // highlight must never write a durable mark, because `can_highlight` would
    // otherwise quietly become `can_write`.
    const finish = annotationLayer.slice(annotationLayer.indexOf('const finish ='))
    const highlightAt = finish.indexOf("if (kind === 'highlight')")
    const durableAt = finish.indexOf('commit(points, kind)')
    expect(highlightAt).toBeGreaterThan(-1)
    expect(durableAt).toBeGreaterThan(highlightAt)

    const highlightBranch = finish.slice(highlightAt, durableAt)
    expect(highlightBranch).toContain('onUpdateMyStrokes')
    // Anchored to the graph, so the card renders it and the board does not.
    expect(highlightBranch).toContain('graphId')
    expect(highlightBranch).not.toContain('onAdd(')
  })

  it('does not also paint a graph-anchored stroke over the board', () => {
    // A stroke whose points are graph data coordinates would land in the wrong
    // place if the scene-space overlay drew it as well.
    expect(highlightOverlay).toContain('stroke.graphId')
  })

  it('stores nothing for the laser or the eraser', () => {
    // Both are gestures. The server rejects them, so a client that sent one would
    // only earn an error.
    const stored = read('types/graph.ts')
    const kinds = stored.slice(
      stored.indexOf('export type AnnotationKind'),
      stored.indexOf('export interface GraphAnnotation'),
    )
    expect(kinds).not.toContain("'laser'")
    expect(kinds).not.toContain("'eraser'")
  })

  it('gates both write paths on the board-write permission', () => {
    for (const handler of [
      'const handleAddGraphAnnotation',
      'const handleEraseGraphAnnotation',
    ]) {
      const start = page.indexOf(handler)
      expect(start, `missing ${handler}`).toBeGreaterThan(-1)
      expect(page.slice(start, start + 400)).toContain('canEditGraphObjects')
    }
  })

  it('refuses to erase a mark drawn by someone else', () => {
    // The server allows the author or the host. Checking here is what makes the
    // eraser say why instead of appearing to work.
    const start = page.indexOf('const handleEraseGraphAnnotation')
    const body = page.slice(start, start + 900)
    expect(body).toContain('authorId !== currentUser.id')
    expect(body).toContain('isHostView')
  })

  it('adopts a mark from another participant and drops one that was erased', () => {
    expect(page).toContain('GRAPH_ANNOTATION_ADDED')
    expect(page).toContain('GRAPH_ANNOTATION_REMOVED')
    expect(page).toContain('upsertAnnotation')
    expect(page).toContain('removeAnnotation')
  })

  it('drops the marks of a graph the room deleted', () => {
    const deleted = page.slice(page.indexOf("event.type === 'GRAPH_DELETED'"))
    expect(deleted.slice(0, 700)).toContain('removeAnnotationsForGraph')
  })

  it('takes back a mark the room refused', () => {
    // The sender is excluded from the broadcast of its own annotation, so without
    // this the refused mark would stay on screen and in the lesson.
    const errors = page.slice(page.indexOf("event.type === 'ERROR'"))
    expect(errors.slice(0, 900)).toContain('annotationId')
  })
})
