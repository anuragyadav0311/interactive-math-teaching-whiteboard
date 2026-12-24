import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  attachmentNotice,
  effectiveAttachment3D,
  graph2DInteraction,
  graph3DInteraction,
  sceneToolFor,
} from '../../tools/drawingTools.ts'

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
const toolbar = read('components/Whiteboard/BoardMathToolbar.tsx')

describe('the layer does not steal board input', () => {
  it('is click-through except for card chrome and the named plot owner', () => {
    expect(ruleOf('.graph-board-layer')).toContain('pointer-events: none')
    // M8.Q4: the card itself is click-through so it never blocks the board;
    // its chrome always takes the pointer and only [data-plot-input] gates the plot.
    expect(ruleOf('.graph-card')).toContain('pointer-events: none')
    const chrome = css.slice(css.indexOf('.graph-card > :is('))
    expect(chrome.slice(0, 450)).toContain('pointer-events: auto')
    expect(chrome.slice(0, 450)).toContain('.graph-card-header')
    expect(chrome.slice(0, 450)).toContain('.graph-resize-handle')
    const canvasOwner = css.slice(css.indexOf(".graph-card[data-plot-input='canvas']"))
    expect(canvasOwner.slice(0, 180)).toContain('pointer-events: auto')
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

  it('the island hides the graph button without write access', () => {
    expect(toolbar).toContain('const graph = canWriteGraphs ? (')
  })

  it('a student never receives the editor handlers as enabled', () => {
    // The layer receives `canWrite` from the same gate the cards use, so a
    // read-only viewer gets no drag, resize or parameter controls.
    expect(wrapper).toContain('canWrite={canEditGraphs}')
  })
})

describe('graph editing is a board action, not a second mode', () => {
  it('does not introduce a separate graph toolbar', () => {
    // The graph action lives in the one mathematics island, beside equations.
    const graphIndex = toolbar.indexOf('aria-label="Add graph"')
    const equationIndex = toolbar.indexOf('aria-label="Insert equation"')
    expect(graphIndex).toBeGreaterThan(-1)
    expect(equationIndex).toBeGreaterThan(-1)
    expect(Math.abs(graphIndex - equationIndex)).toBeLessThan(2000)
  })

  it('opens the editor from the same page that owns the equation editor', () => {
    expect(page).toContain('<GraphEditor')
    expect(page).toContain('<EquationEditor')
  })
})

/**
 * M8.Q5: MathLive's keyboard lived on document.body, beneath the native modal
 * dialog's top layer. Clicking a keycap hit the dialog backdrop, closed the
 * editor and left the keyboard floating.
 */
describe('the equation editor keeps the MathLive keyboard inside its modal', () => {
  const equation = read('components/Equation/EquationEditor.tsx')

  it('hosts the keyboard in the dialog dock and restores the previous container', () => {
    expect(equation).toContain('keyboard.container = keyboardHost')
    expect(equation).toContain('previousKeyboardContainer')
    expect(equation).toContain('currentKeyboard.hide()')
    expect(equation).toContain('currentKeyboard.container = previousKeyboardContainer')
    expect(equation).toContain('data-equation-keyboard-dock')
    expect(ruleOf('.equation-keyboard-dock')).toContain('max-block-size')
  })

  it('routes backdrop dismissal through the dirty-draft guard and protects unload', () => {
    expect(equation).toContain("target.closest('.ML__keyboard, #mathlive-suggestion-popover, #mathlive-environment-popover, [popover]')")
    expect(equation).toContain("new Event('cancel', { cancelable: true })")
    expect(equation).toContain('beforeunload')
    expect(equation).toContain('__inkplotEquationDraftGuard')
    expect(equation).toContain("window.addEventListener('popstate', onPopState)")
    expect(page).toContain('open={isEquationEditorOpen && canViewerWrite}')
    expect(page).toContain('if (!canViewerWrite) return')
  })

  it('guards the Close button and forwards the first keycap after raw input focus', () => {
    expect(equation).toContain('aria-label="Close equation editor"')
    expect(equation).toContain('if (dirty) setConfirmDiscard(true)')
    expect(equation).toContain("window.addEventListener('message', forward, true)")
    expect(ruleOf('.equation-editor-dialog math-field:focus::part(container)')).toContain(
      'pointer-events: auto',
    )
  })

  it('isolates toolbar shortcuts from the field, open dialogs and IME composition', () => {
    expect(toolbar).toContain('event.isComposing')
    expect(toolbar).toContain('math-field')
    expect(wrapper).toContain('event.isComposing')
    expect(wrapper).toContain('math-field')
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

  it('gives the plot pointer only to the layer the shared tool names', () => {
    // The subtle one. A read-only card is click-through so the laser and the
    // board tools reach the canvas underneath — but a highlighter stroke that
    // falls through is drawn at z-index 2, *under* the graph layer, so the
    // participant sees nothing. `data-plot-input="annotation"` makes drawing
    // mode win over both rules without blocking the card's chrome.
    const override = css.slice(css.indexOf(".graph-card[data-plot-input='annotation']"))
    expect(override.slice(0, 280)).toContain('pointer-events: auto')
    expect(override.slice(0, 280)).toContain('.graph-annotation-svg.is-drawing')
    expect(card).toContain('data-plot-input={interaction.owner}')
  })

  it('replaces only its own graph\'s strokes when a mark is drawn', () => {
    // `updateMyHighlights` replaces the caller's whole list, and a card is handed
    // only its own strokes. Forwarding that list would erase the participant's
    // board highlighting the moment they drew on a graph.
    const merge = layer.slice(layer.indexOf('const updateStrokesFor'))
    expect(merge.slice(0, 600)).toContain('stroke.graphId !== graphId')
    expect(merge.slice(0, 600)).toContain('stroke.graphId === graphId')
    expect(layer).toContain('onUpdateMyStrokes={(strokes) => updateStrokesFor(graph.id, strokes)}')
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
    const durableAt = finish.indexOf('commit(points, kind,undefined,gesture.markId)')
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

  it('lets the pointer through the read-out badge to the plot underneath', () => {
    // The badge is a pill pinned over the top-centre of the plot. While it was a
    // hit target it swallowed drag-to-pan and click-to-pin in that strip, so a
    // gesture could vanish with nothing to show for it — which is precisely how a
    // re-pin click went missing in CI while passing locally.
    expect(ruleOf('.graph-pin-readout')).toContain('pointer-events: none')
    expect(ruleOf('.graph-pin-clear')).toContain('pointer-events: auto')
  })

  it('gives every rendered mark the same identity hook, labels included', () => {
    // A label used to be the one kind painted without `data-annotation-id`, so
    // nothing outside the component could name it: the DOM said "there is a
    // <text> here" and the model said "there is a mark here", and the two could
    // not be reconciled. Every kind now exposes the same pair.
    const textBranch = annotationLayer.slice(
      annotationLayer.indexOf("if (annotation.kind === 'text')"),
      annotationLayer.indexOf("if (annotation.kind === 'text')") + 700,
    )
    expect(textBranch).toContain('data-annotation-id={annotation.id}')
    expect(textBranch).toContain('data-kind={annotation.kind}')
    // …and the shapes that wrap a <path> keep theirs.
    expect(annotationLayer).toContain(
      '<g key={annotation.id} data-annotation-id={annotation.id} data-kind={annotation.kind}',
    )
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
    expect(deleted.slice(0, deleted.indexOf("if (event.type ===", 1))).toContain('removeAnnotationsForGraph')
  })

  it('takes back a mark the room refused', () => {
    // The sender is excluded from the broadcast of its own annotation, so without
    // this the refused mark would stay on screen and in the lesson.
    const errors = page.slice(page.indexOf("event.type === 'ERROR'"))
    expect(errors.slice(0, 900)).toContain('annotationId')
  })
})

describe('Q4 pointer, permission and attachment contracts', () => {
  const annotationLayer = read('components/Graph/GraphAnnotationLayer.tsx')
  const sceneLayer = read('components/Graph3D/Graph3DAnnotationLayer.tsx')
  const highlightOverlay = read('components/Whiteboard/HighlightOverlay.tsx')
  const sceneCard = read('components/Graph3D/Graph3DCard.tsx')
  const inspector = read('components/Classroom/ToolInspector.tsx')

  it('gives highlight-only participants the eraser on 2D and 3D graphs and viewers none', () => {
    expect(
      graph2DInteraction({
        tool: 'eraser',
        attachment2D: 'graph',
        canWrite: false,
        canHighlight: true,
      }),
    ).toMatchObject({ owner: 'annotation', annotationTool: 'eraser' })
    expect(
      graph2DInteraction({
        tool: 'eraser',
        attachment2D: 'graph',
        canWrite: false,
        canHighlight: false,
      }).owner,
    ).toBe('none')
    // 3D view highlights are session strokes, and only durable erase needs write permission.
    expect(
      graph3DInteraction({
        tool: 'eraser',
        attachment3D: 'surface',
        canWrite: false,
        canHighlight: true,
        hasVisibleSurface: true,
      }).owner,
    ).toBe('annotation')
    expect(
      graph3DInteraction({
        tool: 'eraser',
        attachment3D: 'view',
        canWrite: true,
        canHighlight: false,
        hasVisibleSurface: false,
      }),
    ).toMatchObject({ owner: 'annotation', annotationTool: 'eraser' })
  })

  it('scopes peer highlight erase to the host and keeps durable marks behind canAnnotate', () => {
    expect(annotationLayer).toContain('if (canAnnotate) {')
    expect(annotationLayer).toContain('if (canEraseOthers && onErasePeerStroke)')
    expect(highlightOverlay).toContain('latest.current.canEraseOthers && latest.current.onErasePeerStroke')
    expect(page).toContain('canEraseOthers={isHostView}')
    expect(page).toContain('onErasePeerStroke={handleErasePeerStroke}')
    expect(page).toContain(
      "eraseActive={tool === 'eraser' && (canViewerWrite || canViewerHighlight)}",
    )
  })

  it('cancels interrupted gestures on both layers and the highlight overlay', () => {
    expect(annotationLayer).toContain('onPointerCancel={resetGesture}')
    expect(annotationLayer).toContain('onLostPointerCapture={resetGesture}')
    expect(annotationLayer).toContain('[drawing, effectiveTool, canAnnotate, canHighlight,graphId]')
    expect(sceneLayer).toContain('onPointerCancel={cancel}')
    expect(sceneLayer).toContain('onLostPointerCapture={() => { if (gesture.current) cancel() }}')
    expect(sceneLayer).toContain('current.tool !== tool || current.mode !== mode')
    expect(highlightOverlay).toContain('onPointerCancel={cancelDraftStroke}')
    expect(highlightOverlay).toContain('onLostPointerCapture={cancelDraftStroke}')
  })

  it('keeps graph chrome clickable while board ink is active', () => {
    // The card itself is click-through; its header and controls stay above the
    // board in Pen mode rather than inheriting pointer-events: none.
    expect(ruleOf('.graph-card')).toContain('pointer-events: none')
    const chrome = css.slice(css.indexOf('.graph-card > :is('))
    expect(chrome.slice(0, 450)).toContain('pointer-events: auto')
    expect(chrome.slice(0, 450)).toContain('.graph-card-header')
    expect(css).not.toContain('.graph-card:not(.is-drawing)')
    expect(card).toContain('data-plot-input={interaction.owner}')
    expect(sceneCard).toContain('data-plot-input={')
  })

  it('falls back to a compatible 3D attachment instead of refusing the gesture', () => {
    const rectangle = graph3DInteraction({
      tool: 'rectangle',
      attachment3D: 'surface',
      canWrite: true,
      canHighlight: true,
      hasVisibleSurface: true,
    })
    expect(rectangle.effectiveAttachment).toBe('view')
    expect(rectangle.owner).toBe('annotation')
    expect(rectangle.annotationTool).toBe('rectangle')
    expect(effectiveAttachment3D('surface', 'rectangle', true)).toBe('view')
    expect(sceneToolFor('rectangle', 'surface')).toBe('rectangle')
    expect(sceneToolFor('pen', 'surface')).toBe('pen')
    expect(attachmentNotice('rectangle', 'surface')).toContain('has no surface form')
    expect(attachmentNotice('pen', 'surface')).toBeNull()
    expect(inspector).toContain("effective3D === 'view'")
    expect(inspector).toContain("effective3D === 'surface'")
    expect(inspector).toContain('effectiveAttachment3D(')
    expect(inspector).toContain('attachmentNotice(tool,')
  })
})

describe('M8.Q6 workspace inspector, menu, clear and plot theme', () => {
  const inspectorContext = read('components/Inspector/inspectorContext.tsx')
  const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
  const graphCard = read('components/Graph/GraphCard.tsx')
  const graph3dCard = read('components/Graph3D/Graph3DCard.tsx')
  const clearDialog = read('components/Classroom/ClearBoardDialog.tsx')
  const page = read('pages/ClassroomPage.tsx')

  it('A-03: a selected app graph wins over a stale native selection', () => {
    expect(inspectorContext).toContain('workspace-object-properties')
    expect(inspectorContext).toContain('workspace-drawing-properties')
    expect(wrapper).toContain('selectedElementIds: {}')
    expect(wrapper).toContain('inspector.request?.key')
  })

  it('A-04: read-only participants keep navigation and inspection without write controls', () => {
    expect(graphCard).toContain('const navigationCanvas = interaction.owner === \'canvas\' && !boardDrawing')
    expect(graphCard).toContain('const interactiveCanvas = navigationCanvas')
    expect(graphCard).toContain('readOnly={!canWrite}')
    expect(graphCard).toContain('readOnly={!canManageSelected}')
    expect(graphCard).toContain("canWrite ? 'Edit curves and colours' : 'Curves are read-only'")
    expect(graph3dCard).toContain('disabled={!canWrite}')
    expect(graph3dCard).toContain('if (!canWrite) return')
    // Inspection panel itself is not gated on write authority.
    expect(graphCard).toMatch(/inspectorOpen && inspector\.host/)
    expect(graph3dCard).toMatch(/inspectorOpen && inspector\.host/)
  })

  it('replaces Excalidraw’s native menu and hides unsafe native actions', () => {
    expect(wrapper).toContain('<MainMenu />')
    expect(wrapper).toContain('<WorkspaceBoardMenu actions={boardMenuActions} />')
    expect(wrapper).not.toContain('MainMenu.DefaultItems')
    for (const hidden of [
      'changeViewBackgroundColor: false',
      'clearCanvas: false',
      'export: false',
      'loadScene: false',
      'saveToActiveFile: false',
      'toggleTheme: false',
      'saveAsImage: false',
    ]) {
      expect(wrapper).toContain(hidden)
    }
    expect(wrapper).toContain('Export board…')
    expect(wrapper).toContain('Clear board…')
    expect(css).toContain('.excalidraw .sidebar-trigger')
    expect(css).toContain('.default-sidebar-trigger')
  })

  it('clear board is authorized, confirmed and covers every board layer', () => {
    expect(clearDialog).toContain('checked={acknowledged}')
    expect(clearDialog).toContain('disabled={busy || !canConfirm || !acknowledged}')
    expect(clearDialog).toContain('Clear board')
    expect(page).toContain('canClearBoard={isHostView && connectionStatus === \'connected\'}')
    expect(page).toContain("throw new Error('You do not have permission to clear this board.')")
    // C-04: one authoritative host operation confirmed by BOARD_ACK, never an
    // optimistic local clear followed by per-object delete messages.
    expect(page).toContain('sendBoardClear(operationId, baseRevision)')
    expect(page).toMatch(/event\.payload\?\.mode === 'clear'/)
    const peer = page.slice(page.indexOf("if (event.type === 'BOARD_CLEARED')"), page.indexOf("if (event.type === 'BOARD_UPDATE')"))
    const host = page.slice(page.indexOf("if (event.type === 'BOARD_ACK')"), page.indexOf('const isRecoveryUpload'))
    const reset = 'applyClearedCollaborationState(revision, event.payload.lessonRevision, event.payload.graphRevision)'
    expect(peer).toContain(reset)
    expect(host).toContain(reset)
    expect(host).toContain('pending.operationId === event.payload.operationId')
    expect(host).toMatch(/else\s*\{\s*applyClearedCollaborationState/)
    const resetState = page.slice(page.indexOf('const applyClearedCollaborationState ='), page.indexOf('// End-session contract'))
    expect(resetState).toContain('graphCollectionOrder.current.acceptClear(graphRevision)')
    expect(resetState).toContain('graphHistoryRef.current = clearHistory()')
    expect(resetState).toContain('pendingGraphAcksRef.current.clear()')
    expect(resetState).toContain('syncGraphHistoryView()')
    const graphEdit = page.slice(page.indexOf("if (event.type === 'GRAPH_UPDATED')"), page.indexOf("if (event.type === 'GRAPH_DELETED')"))
    const graphView = page.slice(page.indexOf("if (event.type === 'GRAPH_VIEW_CHANGED')"), page.indexOf("if (event.type === 'MEETING_ENDING')"))
    // Content events must pass both the collection boundary and local
    // presence before they change the board, even while React queues renders.
    expect(graphEdit).toMatch(/if \(!graphCollectionOrder\.current\.allowsContentChange\(\s*graph\.id, graphRevision, Boolean\(findGraph\(graphsRef\.current, graph\.id\)\),\s*\)\) return[\s\S]*adoptServerGraph\(graph\)/)
    expect(graphView).toMatch(/if \(!graphCollectionOrder\.current\.allowsContentChange\(\s*graphId, graphRevision, Boolean\(findGraph\(graphsRef\.current, graphId\)\),\s*\)\) return[\s\S]*setSharedViews\(/)
    expect(page).toContain('acceptDurableClear(lessonRevision)')
    expect(page).toContain('applyAuthoritativeReset(api, [], revision)')
    expect(page).not.toContain('sendObjectDeleted(equation.id)')
    expect(page).not.toContain('sendTrackedGraphDeleted(graph.id, graphRevisionOf(graph))')
    expect(page).toContain('adoptAnnotations([])')
    expect(page).toContain('setHighlightMap({})')
  })

  it('B-16: plots follow the app theme while export keeps its print palette', () => {
    expect(read('components/Graph/GraphCanvas.tsx')).toContain('LIVE_PLOT_PALETTE')
    expect(read('graph/scene.ts')).toContain('PRINT_PLOT_PALETTE')
    expect(css).toContain('--plot-canvas')
    expect(css).toContain('--plot-grid')
    expect(read('graph3d/plotPalette.ts')).toContain('SCENE3D_DARK_PALETTE')
    expect(read('graph3d/threeScene.ts')).toContain('setPalette(palette: Scene3DPalette)')
    expect(read('components/Graph3D/Graph3DCanvas.tsx')).toContain('renderer.setPalette(scene3dPaletteFor(themeRef.current))')
    expect(read('services/graphRaster.ts')).not.toContain('--plot-')
  })
})
