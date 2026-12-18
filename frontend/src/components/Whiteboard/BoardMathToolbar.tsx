import { useEffect, useRef } from 'react'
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
  equationCount: number
  graphCount: number
  isFocusMode: boolean
  isSidebarOpen: boolean
  onToggleFocusMode: () => void
  onToggleSidebar: () => void
}

function closeDetails(event: React.MouseEvent<HTMLElement>) {
  const details = event.currentTarget.closest('details')
  if (details) details.removeAttribute('open')
}

function closeOpenPopovers() {
  document
    .querySelectorAll('.math-toolbar details[open]')
    .forEach((details) => details.removeAttribute('open'))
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
  equationCount,
  graphCount,
  isFocusMode,
  isSidebarOpen,
  onToggleFocusMode,
  onToggleSidebar,
}: BoardMathToolbarProps) {
  const inspector = useInspector()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const toolPanelOpen = inspector.request?.kind === 'tool'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeOpenPopovers()
    }
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current
      const target = event.target instanceof Node ? event.target : null
      if (!root || (target && root.contains(target))) return
      closeOpenPopovers()
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [])

  useEffect(() => {
    closeOpenPopovers()
  }, [tool, toolPanelOpen])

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
        onAddEquation()
      } else if (key === 'g' && canWriteGraphs) {
        event.preventDefault()
        onAddGraph()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canWrite, canWriteGraphs, onAddEquation, onAddGraph])

  const toggleToolPanel = () => {
    if (toolPanelOpen) {
      inspector.close()
      return
    }
    inspector.open({
      key: 'tool',
      kind: 'tool',
      title: 'Tool settings',
      focusOnOpen: true,
    })
  }

  const laser = canUseLaser ? (
    <button
      type="button"
      className="math-toolbar-btn"
      aria-label="Laser pointer"
      aria-pressed={tool === 'laser'}
      aria-keyshortcuts="K"
      title="Laser pointer (K)"
      onClick={(event) => {
        closeDetails(event)
        onSelectTool(tool === 'laser' ? 'select' : 'laser')
      }}
    >
      <Icon name="laser" />
      <span className="math-toolbar-btn-label">Laser pointer</span>
    </button>
  ) : null

  const navigation = !canWrite ? (
    <>
      <button type="button" className="math-toolbar-btn" aria-label="Select" aria-pressed={tool === 'select'}
        onClick={(event) => { closeDetails(event); onSelectTool('select') }}>
        <Icon name="cursor" /><span className="math-toolbar-btn-label">Select</span>
      </button>
      <button type="button" className="math-toolbar-btn" aria-label="Hand" aria-pressed={tool === 'hand'}
        onClick={(event) => { closeDetails(event); onSelectTool('hand') }}>
        <Icon name="hand" /><span className="math-toolbar-btn-label">Hand</span>
      </button>
    </>
  ) : null

  const eraser =
    !canWrite && canHighlight ? (
      <button
        type="button"
        className="math-toolbar-btn"
          aria-label="Eraser"
        aria-pressed={tool === 'eraser'}
        title="Erase your highlights"
        onClick={(event) => {
          closeDetails(event)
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
      onClick={(event) => {
        closeDetails(event)
        onSelectTool(tool === 'highlighter' ? 'select' : 'highlighter')
      }}
    >
      <Icon name="highlighter" />
      <span className="math-toolbar-btn-label">Highlighter</span>
    </button>
  ) : null

  const equation = (
    <button
      type="button"
      className="math-toolbar-btn"
      aria-label="Insert equation"
      aria-keyshortcuts="Shift+E"
      title={canWrite ? 'Insert an equation (Shift+E)' : 'Adding an equation needs board write access'}
      disabled={!canWrite}
      onClick={(event) => {
        closeDetails(event)
        onAddEquation()
      }}
    >
      <Icon name="sigma" />
      <span className="math-toolbar-btn-label">Insert equation</span>
      {equationCount > 0 ? <span className="math-toolbar-count" aria-hidden="true">{equationCount}</span> : null}
    </button>
  )

  const graph = (
    <button
      type="button"
      className="math-toolbar-btn"
      aria-label="Add graph"
      aria-keyshortcuts="Shift+G"
      title={canWriteGraphs ? 'Add a 2D graph or a 3D scene (Shift+G)' : 'Graph editing needs board write access'}
      disabled={!canWriteGraphs}
      onClick={(event) => {
        closeDetails(event)
        onAddGraph()
      }}
    >
      <Icon name="graph" />
      <span className="math-toolbar-btn-label">Add graph</span>
      {graphCount > 0 ? <span className="math-toolbar-count" aria-hidden="true">{graphCount}</span> : null}
    </button>
  )

  const toolPanel = (
    <button
      type="button"
      className="math-toolbar-btn"
      aria-label="Tool settings"
      aria-pressed={toolPanelOpen}
      title="Tool settings, highlight controls and mark history"
      onClick={(event) => {
        closeDetails(event)
        toggleToolPanel()
      }}
    >
      <Icon name="palette" />
      <span className="math-toolbar-btn-label">Tool settings</span>
    </button>
  )

  const viewOptions = (
    <>
      <button
        type="button"
          onClick={(event) => {
          closeDetails(event)
          onToggleFocusMode()
        }}
      >
        {isFocusMode ? 'Exit full screen' : 'Enter full screen'}
      </button>
      {isFocusMode ? (
        <button
          type="button"
              onClick={(event) => {
            closeDetails(event)
            onToggleSidebar()
          }}
        >
          {isSidebarOpen ? 'Hide roster' : 'Show roster'}
        </button>
      ) : null}
    </>
  )

  return (
    <div
      ref={rootRef}
      className="math-toolbar"
      role="toolbar"
      aria-label="Mathematics tools"
      data-toolbar="math"
    >
      <div className="math-toolbar-inline">
        {navigation}
        {laser}
        {highlighter}
        {eraser}
        <span className="math-toolbar-divider" aria-hidden="true" />
        {equation}
        {graph}
        <span className="math-toolbar-divider" aria-hidden="true" />
        {toolPanel}
        <details className="math-toolbar-options">
          <summary className="math-toolbar-btn" aria-label="Board options" title="Board options">
            <Icon name="more" />
          </summary>
          <div className="math-toolbar-popover" role="group" aria-label="Board options">
            {viewOptions}
          </div>
        </details>
      </div>

      <details className="math-toolbar-overflow">
        <summary className="math-toolbar-btn" aria-label="More mathematics tools" title="Mathematics tools">
          <Icon name="more" />
        </summary>
        <div className="math-toolbar-popover" role="group" aria-label="Mathematics tools">
          <span className="math-toolbar-popover-label">Drawing</span>
          {navigation}
          {laser}
          {highlighter}
          {eraser}
          <span className="math-toolbar-popover-label">Mathematics</span>
          {equation}
          {graph}
          {toolPanel}
          <span className="math-toolbar-popover-label">Board</span>
          {viewOptions}
        </div>
      </details>
    </div>
  )
}
