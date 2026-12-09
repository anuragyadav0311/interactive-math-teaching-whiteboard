import type { ReactNode } from 'react'
import type { HighlightColorOption } from '../../types/board.ts'
import {
  attachmentNotice,
  isDrawingTool,
  TOOL_DEFINITIONS,
  type Attachment2D,
  type Attachment3D,
  type PrimaryTool,
} from '../../tools/drawingTools.ts'
import type { SelectedGraph } from '../../tools/DrawingToolsProvider.tsx'

/**
 * The single toolbar for board, graph and scene controls (M8.U4).
 *
 * Excalidraw's own island cannot be relocated, so this bar selects the tool and
 * pushes it into Excalidraw through the documented `setActiveTool` API. The same
 * selected tool is what the 2D annotation layers and the 3D scene layer read, so
 * Pen works on board content, a 2D graph and a 3D scene without a second menu.
 *
 * The 2D cards used to carry a nine-button strip and each 3D scene its own
 * Navigate/View/Surface switch. Both are gone; the contextual attachment control
 * here replaces them, and it only appears while a graph is selected.
 *
 * Deliberately excluded: session, roster, invitation, and account actions.
 */
interface BoardToolbarProps {
  tool: PrimaryTool
  onSelectTool: (tool: PrimaryTool) => void
  canUseLaser: boolean
  canHighlight: boolean
  canWrite: boolean
  isHostView: boolean
  highlightColor: string
  highlightColors: readonly HighlightColorOption[]
  myStrokeCount: number
  showClassHighlights: boolean
  totalHighlightCount: number
  equationCount: number
  graphCount: number
  canWriteGraphs: boolean
  isFocusMode: boolean
  canUndo: boolean
  canRedo: boolean
  undoLabel: string
  redoLabel: string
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
  onToggleClassHighlights: () => void
  onClearAllHighlights: () => void
  onAddEquation: () => void
  onAddGraph: () => void
  onAddScene3D: () => void
  onToggleFocusMode: () => void
  /** Rendered at the very start of the bar (used for the full-screen menu). */
  leading?: ReactNode
}

function PointerIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M2.5 1.5 13 8l-4.7 1L6.2 14z" fill="currentColor" />
    </svg>
  )
}

function HighlighterIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M10.4 1.8 14.2 5.6 6.8 13 3 14l1-3.8z" fill="currentColor" />
      <path d="M2 15.2h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

/** Which tools a participant may actually commit with their permissions. */
function toolAvailable(tool: PrimaryTool, canWrite: boolean, canHighlight: boolean, canUseLaser: boolean): boolean {
  if (tool === 'select' || tool === 'hand') return true
  if (tool === 'laser') return canUseLaser
  if (tool === 'highlighter') return canHighlight
  return canWrite
}

export function BoardToolbar({
  tool,
  onSelectTool,
  canUseLaser,
  canHighlight,
  canWrite,
  isHostView,
  highlightColor,
  highlightColors,
  myStrokeCount,
  showClassHighlights,
  totalHighlightCount,
  equationCount,
  graphCount,
  canWriteGraphs,
  isFocusMode,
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
  onToggleClassHighlights,
  onClearAllHighlights,
  onAddEquation,
  onAddGraph,
  onAddScene3D,
  onToggleFocusMode,
  leading,
}: BoardToolbarProps) {
  const surfaceNotice = attachmentNotice(tool, attachment3D)
  const attachmentGraph = isDrawingTool(tool) ? selectedGraph : null

  return (
    <div className="board-toolbar" role="region" aria-label="Board tools">
      {leading}

      <div className="board-toolbar-group" role="group" aria-label="Drawing tools">
        {TOOL_DEFINITIONS.map((definition) => {
          const available = toolAvailable(definition.id, canWrite, canHighlight, canUseLaser)
          const current = tool === definition.id
          return (
            <button
              key={definition.id}
              type="button"
              className={current ? 'tool-icon-btn is-current' : 'tool-icon-btn'}
              aria-label={definition.id === 'select' ? '2D Board' : definition.label}
              aria-pressed={current}
              title={available ? definition.label : `${definition.label} needs permission you do not have`}
              disabled={!available}
              onClick={() => onSelectTool(definition.id)}
            >
              {definition.id === 'select' ? <PointerIcon />
                : definition.id === 'highlighter' ? <HighlighterIcon />
                  : <span aria-hidden="true">{definition.glyph}</span>}
              {/* Readable at laptop width and up; the phone bar stays iconic. */}
          <span className="tool-icon-label" aria-hidden="true">
                {definition.id === 'select' ? '2D Board' : definition.label}
              </span>
            </button>
          )
        })}
      </div>

      <span className="board-toolbar-current" aria-live="polite">
        {(TOOL_DEFINITIONS.find((entry) => entry.id === tool) ?? TOOL_DEFINITIONS[0]).id === 'select'
          ? '2D Board'
          : (TOOL_DEFINITIONS.find((entry) => entry.id === tool) ?? TOOL_DEFINITIONS[0]).label}
      </span>

      <div className="board-toolbar-group" role="group" aria-label="History">
        <button type="button" className="btn btn-ghost btn-xs" disabled={!canUndo} onClick={onUndo}
          aria-label="Undo" title={undoLabel}>
          Undo
        </button>
        <button type="button" className="btn btn-ghost btn-xs" disabled={!canRedo} onClick={onRedo}
          aria-label="Redo" title={redoLabel}>
          Redo
        </button>
      </div>

      {attachmentGraph ? (
        <div className="board-toolbar-group" role="group" aria-label="Attachment">
          {attachmentGraph.kind === '2d' ? (
            <>
              <span className="board-toolbar-caption">2D marks</span>
              <button type="button" className="btn btn-ghost btn-xs" aria-pressed={attachment2D === 'graph'}
                onClick={() => onSelectAttachment2D('graph')}
                title="Store marks in the graph's mathematical coordinates">
                On graph
              </button>
              <button type="button" className="btn btn-ghost btn-xs" aria-pressed={attachment2D === 'board'}
                onClick={() => onSelectAttachment2D('board')}
                title="Draw an ordinary board stroke across the graph">
                On board
              </button>
            </>
          ) : (
            <>
              <span className="board-toolbar-caption">3D marks</span>
              <button type="button" className="btn btn-ghost btn-xs" aria-pressed={attachment3D === 'view'}
                onClick={() => onSelectAttachment3D('view')}
                title="Store marks in normalized screen coordinates for this camera">
                Draw on view
              </button>
              <button type="button" className="btn btn-ghost btn-xs" aria-pressed={attachment3D === 'surface'}
                disabled={!canWrite}
                onClick={() => onSelectAttachment3D('surface')}
                title="Store marks on the picked surface, in its (u, v) coordinates">
                Draw on surface
              </button>
            </>
          )}
        </div>
      ) : null}

      {surfaceNotice ? <p className="board-toolbar-notice" role="status">{surfaceNotice}</p> : null}

      {tool === 'highlighter' && canHighlight ? (
        <div className="highlight-controls" role="group" aria-label="Highlight color">
          {highlightColors.map((swatch) => (
            <button
              key={swatch.hex}
              type="button"
              className={
                highlightColor === swatch.hex
                  ? 'color-swatch-btn is-selected'
                  : 'color-swatch-btn'
              }
              aria-label={`Highlight color ${swatch.name}`}
              aria-pressed={highlightColor === swatch.hex}
              onClick={() => onSelectHighlightColor(swatch.hex)}
            >
              <span
                className="color-swatch-dot"
                style={{ backgroundColor: swatch.hex }}
                aria-hidden="true"
              />
            </button>
          ))}
          {myStrokeCount > 0 ? (
            <>
              <button type="button" className="btn btn-ghost btn-xs" onClick={onUndoHighlight}>
                Undo
              </button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={onClearMyHighlights}>
                Clear ({myStrokeCount})
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="board-toolbar-group" role="group" aria-label="Class highlights">
        <button
          type="button"
          className="btn btn-ghost btn-xs"
          aria-pressed={showClassHighlights}
          onClick={onToggleClassHighlights}
        >
          {showClassHighlights ? 'Hide class highlights' : 'Show class highlights'}
        </button>

        {isHostView && totalHighlightCount > 0 ? (
          <button type="button" className="btn btn-danger-soft btn-xs" onClick={onClearAllHighlights}>
            Clear all ({totalHighlightCount})
          </button>
        ) : null}
      </div>

      <div className="board-toolbar-group" role="group" aria-label="Equations">
        <button
          type="button"
          className="btn btn-ghost btn-xs"
          disabled={!canWrite}
          onClick={onAddEquation}
        >
          {equationCount > 0 ? `+ Equation (${equationCount})` : '+ Equation'}
        </button>
      </div>

      <div className="board-toolbar-group" role="group" aria-label="Graphs">
        <button
          type="button"
          className="btn btn-ghost btn-xs"
          disabled={!canWriteGraphs}
          onClick={onAddGraph}
          title={
            canWriteGraphs
              ? 'Add a 2D function graph'
              : 'Graph editing needs board write access'
          }
        >
          {graphCount > 0 ? `+ Graph (${graphCount})` : '+ Graph'}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-xs"
          disabled={!canWriteGraphs}
          aria-label="Add 3D graph"
          onClick={onAddScene3D}
          title={
            canWriteGraphs
              ? 'Add a 3D surface, curve, point or plane'
              : 'Graph editing needs board write access'
          }
        >
          + 3D
        </button>
      </div>

      <div className="board-toolbar-group board-toolbar-end" role="group" aria-label="Board view">
        <button
          type="button"
          className="tool-icon-btn"
          onClick={onToggleFocusMode}
          aria-pressed={isFocusMode}
          aria-label={isFocusMode ? 'Exit full screen board' : 'Enter full screen board'}
          title={isFocusMode ? 'Exit full screen' : 'Full screen'}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            {isFocusMode ? (
              <path
                d="M6 2v4H2M10 14v-4h4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            ) : (
              <path
                d="M2 6V2h4M14 10v4h-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            )}
          </svg>
        </button>
      </div>
    </div>
  )
}
