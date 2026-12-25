import { lazy, Suspense, useEffect } from 'react'
import type { MathAssistEntryProps } from '../../assistance/MathAssistEntry.tsx'

const MathAssistEntry = import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1'
  ? lazy(() => import('../../assistance/MathAssistEntry.tsx')) : null
import type { PrimaryTool } from '../../tools/drawingTools.ts'
import { Icon } from '../ui/Icon.tsx'
import { useInspector } from '../Inspector/inspectorContext.tsx'

export interface BoardMathToolbarProps {
  tool: PrimaryTool
  onSelectTool: (tool: PrimaryTool) => void
  canUseLaser: boolean
  canHighlight: boolean
  canWrite: boolean
  canWriteGraphs: boolean
  onAddEquation: () => void
  onAddGraph: () => void
  assistance?: MathAssistEntryProps
}

export function BoardMathToolbar({
  tool,
  onSelectTool,
  canUseLaser,
  canHighlight,
  canWrite,
  canWriteGraphs,
  onAddEquation,
  onAddGraph,
  assistance,
}: BoardMathToolbarProps) {
  const inspector = useInspector()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.key === 'Process') return
      if (event.shiftKey === false) return
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target instanceof Element ? event.target : null
      if (
        target?.closest(
          'input, textarea, select, math-field, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], [aria-modal="true"]',
        ) ||
        document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')
      ) {
        return
      }
      const key = event.key.toLowerCase()
      if (key === 'e' && canWrite) {
        event.preventDefault()
        event.stopImmediatePropagation()
        onAddEquation()
      } else if (key === 'g' && canWriteGraphs) {
        event.preventDefault()
        event.stopImmediatePropagation()
        onAddGraph()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [canWrite, canWriteGraphs, onAddEquation, onAddGraph])

  const laser = canUseLaser ? (
    <button
      type="button"
      className="math-toolbar-btn"
      aria-label="Laser pointer"
      aria-pressed={tool === 'laser'}
      aria-keyshortcuts="K"
      title="Laser pointer (K)"
      onClick={() => {
        onSelectTool(tool === 'laser' ? 'select' : 'laser')
      }}
    >
      <Icon name="laser" />
      <span className="math-toolbar-btn-label">Laser pointer</span>
    </button>
  ) : null

  const navigation = !canWrite ? (
    <button type="button" className="math-toolbar-btn" aria-label="Navigate"
      aria-pressed={tool === 'select' || tool === 'hand'}
      title="Navigate the board: drag to pan, scroll or pinch to zoom"
      onClick={() => onSelectTool('hand')}>
      <Icon name="hand" /><span className="math-toolbar-btn-label">Navigate</span>
    </button>
  ) : null

  const eraser =
    !canWrite && canHighlight ? (
      <button
        type="button"
        className="math-toolbar-btn"
          aria-label="Eraser"
        aria-pressed={tool === 'eraser'}
        title="Erase your highlights"
        onClick={() => {
          onSelectTool(tool === 'eraser' ? 'select' : 'eraser')
        }}
      >
        <Icon name="eraser" />
        <span className="math-toolbar-btn-label">Eraser</span>
      </button>
    ) : null

  const highlighter = canHighlight ? (
    <button
      type="button"
      className="math-toolbar-btn"
      aria-label="Highlighter"
      aria-pressed={tool === 'highlighter'}
      title="Highlighter"
      onClick={() => {
        onSelectTool(tool === 'highlighter' ? 'select' : 'highlighter')
      }}
    >
      <Icon name="highlighter" />
      <span className="math-toolbar-btn-label">Highlighter</span>
    </button>
  ) : null

  const equation = canWrite ? (
    <button
      type="button"
      className="math-toolbar-btn"
      aria-label="Insert equation"
      aria-keyshortcuts="Shift+E"
      title="Insert an equation (Shift+E)"
      onClick={() => {
        onAddEquation()
      }}
    >
      <Icon name="sigma" />
      <span className="math-toolbar-btn-label">Insert equation</span>
    </button>
  ) : null

  const graph = canWriteGraphs ? (
    <button
      type="button"
      className="math-toolbar-btn"
      aria-label="Add graph"
      aria-keyshortcuts="Shift+G"
      title="Add a 2D graph or a 3D scene (Shift+G)"
      onClick={() => {
        onAddGraph()
      }}
    >
      <Icon name="graph" />
      <span className="math-toolbar-btn-label">Add graph</span>
    </button>
  ) : null

  return (
    <div className="math-toolbar" role="toolbar" aria-label={canWrite ? 'Mathematics tools' : 'Board navigation and pointer tools'} data-toolbar="math">
      <div className="math-toolbar-inline">
        {navigation}
        {laser}
        {highlighter}
        {eraser}
        {(canWrite || canWriteGraphs) && (canUseLaser || canHighlight) ? <span className="math-toolbar-divider" aria-hidden="true" /> : null}
        {equation}
        {graph}
        {MathAssistEntry && assistance ? <Suspense fallback={null}><MathAssistEntry key={assistance.roomId+':'+assistance.ownerId+':'+assistance.clearEpoch} {...assistance}/></Suspense> : null}
        <button type="button" className="math-toolbar-btn workspace-properties-toggle"
          aria-label={inspector.propertiesVisible ? 'Hide properties' : 'Show properties'}
          aria-expanded={inspector.propertiesVisible}
          title={inspector.propertiesVisible ? 'Hide properties' : 'Show properties'}
          onClick={inspector.toggleProperties}>
          <Icon name="palette" />
        </button>
      </div>
    </div>
  )
}
