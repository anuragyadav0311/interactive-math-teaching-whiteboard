import type { ReactNode } from 'react'
import type { HighlightColorOption } from '../../types/board.ts'

/**
 * The single toolbar for board-related controls.
 *
 * Excalidraw's own drawing toolbar cannot be relocated or re-parented — 0.18.1
 * only exposes `UIOptions.canvasActions` and `tools.image` — so the shape,
 * pencil, eraser and laser tools stay in Excalidraw's island. This bar sits
 * directly above it and holds only what Excalidraw has no concept of: the
 * personal highlighter, class-highlight visibility, equations, and the
 * full-screen view.
 *
 * The highlighter is a plain icon button beside the board tool, not a named
 * "layer" with a panel of its own: it behaves like any other tool, and its
 * colours appear inline only while it is active.
 *
 * Deliberately excluded: session, roster, invitation, and account actions.
 */
interface BoardToolbarProps {
  isHighlightMode: boolean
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
  onSelectBoardMode: () => void
  onToggleHighlightMode: () => void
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

export function BoardToolbar({
  isHighlightMode,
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
  onSelectBoardMode,
  onToggleHighlightMode,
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
  return (
    <div className="board-toolbar" role="region" aria-label="Board tools">
      {leading}

      <div className="board-toolbar-group" role="group" aria-label="Drawing mode">
        <button
          type="button"
          className={isHighlightMode ? 'tool-icon-btn' : 'tool-icon-btn is-current'}
          aria-label="2D Board"
          aria-pressed={!isHighlightMode}
          title="Board"
          onClick={onSelectBoardMode}
        >
          <PointerIcon />
        </button>

        <button
          type="button"
          className={isHighlightMode ? 'tool-icon-btn is-current' : 'tool-icon-btn'}
          aria-label="Highlighter"
          aria-pressed={isHighlightMode}
          title={canHighlight ? 'Highlighter' : 'Highlighter unavailable'}
          disabled={!canHighlight}
          onClick={onToggleHighlightMode}
        >
          <HighlighterIcon />
        </button>

        {isHighlightMode && canHighlight ? (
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
      </div>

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
