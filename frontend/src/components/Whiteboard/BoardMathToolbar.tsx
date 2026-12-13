import { useEffect, useRef, useState } from 'react'
import type { HighlightColorOption } from '../../types/board.ts'
import {
  attachmentNotice,
  isDrawingTool,
  supportsSurface,
  toolDefinition,
  type Attachment2D,
  type Attachment3D,
  type PrimaryTool,
} from '../../tools/drawingTools.ts'
import type { SelectedGraph } from '../../tools/useDrawingTools.ts'
import { HelpTip } from '../ui/HelpTip.tsx'
import { Icon } from '../ui/Icon.tsx'
import { useMathRail } from './useMathRail.ts'

export interface BoardMathToolbarProps {
  tool: PrimaryTool
  onSelectTool: (tool: PrimaryTool) => void
  canUseLaser: boolean
  canHighlight: boolean
  canWrite: boolean
  canWriteGraphs: boolean
  highlightColor: string
  highlightColors: readonly HighlightColorOption[]
  myStrokeCount: number
  showClassHighlights: boolean
  totalHighlightCount: number
  isHostView: boolean
  onToggleClassHighlights: () => void
  onClearAllHighlights: () => void
  equationCount: number
  graphCount: number
  isFocusMode: boolean
  isSidebarOpen: boolean
  onToggleSidebar: () => void
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  onUndo: () => void
  onRedo: () => void
  selectedGraph: SelectedGraph | null
  attachment2D: Attachment2D
  attachment3D: Attachment3D
  onSelectAttachment2D: (attachment: Attachment2D) => void
  onSelectAttachment3D: (attachment: Attachment3D) => void
  onSelectHighlightColor: (hex: string) => void
  onUndoHighlight: () => void
  onClearMyHighlights: () => void
  onAddEquation: () => void
  onAddGraph: () => void
  onToggleFocusMode: () => void
}

/**
 * The mathematics rail that sits shoulder to shoulder with Excalidraw's own
 * floating toolbar (M8.P2).
 *
 * It is still not a drawing toolbar: selection, hand, pen, shapes, line, arrow,
 * text, image, eraser, lock, laser and zoom stay in Excalidraw's island. The
 * rail carries only what Excalidraw has no native control for — equation and
 * graph insertion, the shared highlighter and its colours, the contextual 2D/3D
 * attachment switch, graph mark history and the board options menu — in the
 * island's own metrics: a 36px control, an 8px radius, one hairline border and
 * one elevation, from defined app tokens in both themes.
 *
 * The one pointer affordance here is the laser for participants who have no
 * native island (read-only pointer mode); writers keep Excalidraw's own laser,
 * so the rail never offers a second one. When the rail has no room beside the
 * island, `useMathRail` docks it below and the secondary graph history moves
 * into the overflow menu.
 */
export function BoardMathToolbar({
  tool,
  onSelectTool,
  canUseLaser,
  canHighlight,
  canWrite,
  canWriteGraphs,
  highlightColor,
  highlightColors,
  myStrokeCount,
  showClassHighlights,
  totalHighlightCount,
  isHostView,
  onToggleClassHighlights,
  onClearAllHighlights,
  equationCount,
  graphCount,
  isFocusMode,
  isSidebarOpen,
  onToggleSidebar,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  selectedGraph,
  attachment2D,
  attachment3D,
  onSelectAttachment2D,
  onSelectAttachment3D,
  onSelectHighlightColor,
  onUndoHighlight,
  onClearMyHighlights,
  onAddEquation,
  onAddGraph,
  onToggleFocusMode,
}: BoardMathToolbarProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)
  const rail = useMathRail(railRef)
  const compact = rail.compact

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  // Insertion shortcuts are documented in the two buttons' titles and announced
  // through aria-keyshortcuts, so they are discoverable without a tooltip hunt.
  // They stay out of the way while the teacher is typing on the board.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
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

  const attachmentGraph = isDrawingTool(tool) ? selectedGraph : null
  // Say so once when the held tool has no surface form: the chip is not offered
  // in that case, and the sentence explains why instead of leaving a gap.
  const surfaceNotice = attachmentGraph?.kind === '3d' && !supportsSurface(tool)
    ? attachmentNotice(tool, 'surface')
    : null

  return (
    <div
      ref={railRef}
      className="math-toolbar"
      style={{
        left: `${rail.left}px`,
        top: `${rail.top}px`,
        visibility: rail.placed ? 'visible' : 'hidden',
      }}
      data-placed={rail.placed ? 'true' : 'false'}
      data-compact={compact ? 'true' : 'false'}
      role="region"
      aria-label="Mathematics tools"
    >
      <div className="math-toolbar-row">
        {canUseLaser ? (
          <button
            type="button"
            className="math-toolbar-btn"
            aria-label="Laser pointer"
            aria-pressed={tool === 'laser'}
            title="Laser pointer"
            onClick={() => onSelectTool('laser')}
          >
            <Icon name="laser" />
          </button>
        ) : null}
        <button
          type="button"
          className="math-toolbar-btn"
          aria-label="Insert equation"
          aria-keyshortcuts="Shift+E"
          title={canWrite ? 'Insert an equation (Shift+E)' : 'Adding an equation needs board write access'}
          disabled={!canWrite}
          onClick={onAddEquation}
        >
          <Icon name="sigma" />
          {equationCount > 0 ? <span className="math-toolbar-count" aria-hidden="true">{equationCount}</span> : null}
        </button>
        <button
          type="button"
          className="math-toolbar-btn"
          aria-label="Add graph"
          aria-keyshortcuts="Shift+G"
          title={canWriteGraphs ? 'Add a 2D graph or a 3D scene (Shift+G)' : 'Graph editing needs board write access'}
          disabled={!canWriteGraphs}
          onClick={onAddGraph}
        >
          <Icon name="graph" />
          {graphCount > 0 ? <span className="math-toolbar-count" aria-hidden="true">{graphCount}</span> : null}
        </button>

        <span className="math-toolbar-divider" aria-hidden="true" />

        {compact ? null : (
          <button
            type="button"
            className="math-toolbar-btn"
            aria-label="Highlighter"
            aria-pressed={tool === 'highlighter'}
            title={canHighlight ? 'Highlighter' : 'Highlighter needs permission you do not have'}
            disabled={!canHighlight}
            onClick={() => onSelectTool('highlighter')}
          >
            <Icon name="highlighter" />
          </button>
        )}

        <span className="math-toolbar-divider" aria-hidden="true" />

        <div className="math-toolbar-menu" ref={menuRef}>
          <button
            type="button"
            className="math-toolbar-btn"
            aria-label="Board options"
            aria-haspopup="true"
            aria-expanded={menuOpen}
            title="Board options"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
          {menuOpen ? (
            <div className="math-toolbar-popover" role="menu" aria-label="Board options">
              <button
                type="button"
                role="menuitem"
                onClick={() => { setMenuOpen(false); onToggleFocusMode() }}
              >
                {isFocusMode ? 'Exit full screen' : 'Enter full screen'}
              </button>
              {isFocusMode ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); onToggleSidebar() }}
                >
                  {isSidebarOpen ? 'Hide roster' : 'Show roster'}
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                onClick={() => { setMenuOpen(false); onToggleClassHighlights() }}
              >
                {showClassHighlights ? 'Hide class highlights' : 'Show class highlights'}
              </button>
              {isHostView && totalHighlightCount > 0 ? (
                <button
                  type="button"
                  role="menuitem"
                  className="is-danger"
                  onClick={() => { setMenuOpen(false); onClearAllHighlights() }}
                >
                  Clear all highlights ({totalHighlightCount})
                </button>
              ) : null}
              {compact ? (
                <>
                  <span className="math-toolbar-popover-label">Drawing</span>
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={tool === 'highlighter'}
                    disabled={!canHighlight}
                    onClick={() => { setMenuOpen(false); onSelectTool('highlighter') }}
                  >
                    Highlighter
                  </button>
                </>
              ) : null}
              {compact && selectedGraph ? (
                <>
                  <span className="math-toolbar-popover-label">Graph marks</span>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canUndo}
                    onClick={() => { setMenuOpen(false); onUndo() }}
                  >
                    Undo mark
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canRedo}
                    onClick={() => { setMenuOpen(false); onRedo() }}
                  >
                    Redo mark
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {attachmentGraph ? (
        <div className="math-toolbar-row math-toolbar-context" role="group" aria-label="Attachment">
          {attachmentGraph.kind === '2d' ? (
            <>
              <span className="math-toolbar-caption">2D marks</span>
              <button type="button" className="math-toolbar-chip" aria-pressed={attachment2D === 'graph'}
                onClick={() => onSelectAttachment2D('graph')}
                title="Store marks in the graph's mathematical coordinates">
                On graph
              </button>
              <button type="button" className="math-toolbar-chip" aria-pressed={attachment2D === 'board'}
                onClick={() => onSelectAttachment2D('board')}
                title="Draw an ordinary board stroke across the graph">
                On board
              </button>
            </>
          ) : (
            <>
              <span className="math-toolbar-caption">3D marks</span>
              <HelpTip label="About 3D mark attachment">
                Draw over graph keeps a mark facing this camera: it stays where you drew it on
                screen. Attach to surface pins it to the model, so it turns with the surface as
                the camera moves.
              </HelpTip>
              <button type="button" className="math-toolbar-chip" aria-pressed={attachment3D === 'view'}
                onClick={() => onSelectAttachment3D('view')}
                title="Keep marks facing this camera, in its screen coordinates">
                Draw over graph
              </button>
              {supportsSurface(tool) ? (
                <button type="button" className="math-toolbar-chip" aria-pressed={attachment3D === 'surface'}
                  disabled={!canWrite}
                  onClick={() => onSelectAttachment3D('surface')}
                  title="Pin marks to the picked surface, so they turn with the model">
                  Attach to surface
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {surfaceNotice ? <p className="math-toolbar-notice" role="status">{surfaceNotice}</p> : null}

      {tool === 'highlighter' && canHighlight ? (
        <div className="math-toolbar-row math-toolbar-context" role="group" aria-label="Highlight color">
          {highlightColors.map((swatch) => (
            <button
              key={swatch.hex}
              type="button"
              className={highlightColor === swatch.hex ? 'color-swatch-btn is-selected' : 'color-swatch-btn'}
              aria-label={`Highlight color ${swatch.name}`}
              aria-pressed={highlightColor === swatch.hex}
              onClick={() => onSelectHighlightColor(swatch.hex)}
            >
              <span className="color-swatch-dot" style={{ backgroundColor: swatch.hex }} aria-hidden="true" />
            </button>
          ))}
          {myStrokeCount > 0 ? (
            <>
              <button type="button" className="math-toolbar-chip" onClick={onUndoHighlight}>
                Undo
              </button>
              <button type="button" className="math-toolbar-chip" onClick={onClearMyHighlights}>
                Clear ({myStrokeCount})
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {selectedGraph && !compact ? (
        <div className="math-toolbar-row math-toolbar-context" role="group" aria-label="Graph history">
          <span className="math-toolbar-caption">{toolDefinition(tool).label} mark</span>
          <button type="button" className="math-toolbar-chip" aria-label="Undo mark" title={undoLabel ?? undefined}
            disabled={!canUndo} onClick={onUndo}>
            Undo
          </button>
          <button type="button" className="math-toolbar-chip" aria-label="Redo mark" title={redoLabel ?? undefined}
            disabled={!canRedo} onClick={onRedo}>
            Redo
          </button>
        </div>
      ) : null}
    </div>
  )
}
