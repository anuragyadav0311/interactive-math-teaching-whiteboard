import { useEffect, useId, useRef, useState } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { EquationObject } from '../../types/board.ts'
import { isGraphSpec, isScene3DSpec, type AnyGraphSpec } from '../../types/graph.ts'
import { summariseGraph } from '../../graph/spec.ts'
import { useTheme } from '../../store/useTheme.ts'
import { useInspector } from '../Inspector/inspectorContext.tsx'
import { summariseScene } from '../../graph3d/summary.ts'

interface Props {
  mode: 'find' | 'shortcuts' | 'settings' | 'assistance-source' | null
  onClose: () => void
  api: ExcalidrawImperativeAPI | null
  equations: readonly EquationObject[]
  graphs: readonly AnyGraphSpec[]
  canEdit: boolean
  canHighlight: boolean
  gridEnabled: boolean
  onGridChange: (enabled: boolean) => void
  privateSourceReview?: import('react').ReactNode
}

export function BoardWorkspaceDialog({ mode, onClose, api, equations, graphs, canEdit, canHighlight,
  gridEnabled, onGridChange, privateSourceReview }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [query, setQuery] = useState('')
  const { theme, toggleTheme } = useTheme()
  const { propertiesVisible, toggleProperties } = useInspector()
  useEffect(() => {
    if (mode) {
      setQuery('')
      if (!dialog.current?.open) dialog.current?.showModal()
    } else if (dialog.current?.open) dialog.current.close()
  }, [mode])

  const center = (x: number, y: number) => {
    if (!api) return
    const { width, height, zoom } = api.getAppState()
    api.updateScene({ appState: { scrollX: width / (2 * zoom.value) - x, scrollY: height / (2 * zoom.value) - y } })
    onClose()
  }
  const matches = query.trim().toLowerCase()
  const results = mode === 'find' ? [
    ...(api?.getSceneElements() ?? []).flatMap((element) => element.type === 'text' ? [{
      id: element.id, label: element.text, kind: 'Text',
      go: () => { api?.scrollToContent(element, { fitToContent: false }); onClose() },
    }] : []),
    ...equations.map((equation) => ({ id: equation.id, label: equation.latex, kind: 'Equation',
      go: () => center(equation.x, equation.y) })),
    ...graphs.flatMap((graph) => {
      const label = isGraphSpec(graph) ? summariseGraph(graph) : isScene3DSpec(graph) ? summariseScene(graph) : null
      if (!label || (!isGraphSpec(graph) && !isScene3DSpec(graph))) return []
      const { x, y, width, height } = graph.placement
      return [{ id: graph.id, label, kind: isGraphSpec(graph) ? '2D graph' : '3D graph',
        go: () => {
          const state = api?.getAppState()
          const visibleWidth = state && state.width <= 720 ? Math.min(width, (state.width - 24) / state.zoom.value) : width
          center(x + visibleWidth / 2, y + height / 2)
        } }]
    }),
  ].filter((item) => `${item.kind} ${item.label}`.toLowerCase().includes(matches)) : []

  return (
    <dialog ref={dialog} className="classroom-dialog workspace-menu-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }} onClose={onClose}>
      {mode ? <div className="dialog-surface">
        <div className="dialog-header"><h1 id={titleId}>{mode === 'find' ? 'Find on canvas' : mode === 'shortcuts' ? 'Keyboard shortcuts' : mode === 'assistance-source' ? 'Review selected sources' : 'Board settings'}</h1></div>
        <div className="dialog-body">
          {mode === 'assistance-source' ? privateSourceReview : null}
          {mode === 'find' ? <>
            <label className="workspace-find-label">Search text, equations and graph labels
              <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search on canvas" />
            </label>
            <div className="workspace-find-results">
              {results.length ? results.map((result) => <button key={`${result.kind}-${result.id}`} className="workspace-inspector-action" type="button" onClick={result.go}>
                <small>{result.kind}</small> {result.label}
              </button>) : <p className="muted-copy">No matching canvas objects.</p>}
            </div>
          </> : null}
          {mode === 'shortcuts' ? <dl className="workspace-shortcuts">
            <dt>Navigate the board</dt><dd>Space + drag</dd>
            <dt>Find on canvas</dt><dd>Ctrl or Cmd + F</dd>
            {canEdit ? <><dt>Select / Hand / Pen</dt><dd>V / H / P</dd><dt>Rectangle / Diamond / Ellipse</dt><dd>R / D / O</dd><dt>Arrow / Line / Text</dt><dd>A / L / T</dd><dt>Image / Frame / Eraser / Lock tool</dt><dd>9 / F / E / Q</dd><dt>Undo / Redo</dt><dd>Ctrl or Cmd + Z / Shift + Z</dd><dt>Insert equation / Add graph</dt><dd>Shift + E / Shift + G</dd></> : null}
            {canHighlight ? <><dt>Laser pointer</dt><dd>K</dd></> : null}
            <dt>Close a dialog or properties</dt><dd>Esc</dd>
          </dl> : null}
          {mode === 'settings' ? <div className="workspace-settings">
            <label className="workspace-setting-row"><input type="checkbox" checked={gridEnabled} onChange={(event) => onGridChange(event.target.checked)} /> Show canvas grid</label>
            <label className="workspace-setting-row"><input type="checkbox" checked={propertiesVisible} onChange={toggleProperties} /> Show contextual properties</label>
            <label className="workspace-setting-row">
              <input type="checkbox" checked={theme === 'dark'} onChange={(event) => toggleTheme(event.currentTarget)} />
              Dark theme
            </label>
          </div> : null}
        </div>
        <div className="dialog-actions"><button type="button" className="btn btn-secondary" onClick={onClose}>Close</button></div>
      </div> : null}
    </dialog>
  )
}
