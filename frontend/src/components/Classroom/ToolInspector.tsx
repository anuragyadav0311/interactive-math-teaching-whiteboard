import { createPortal } from 'react-dom'
import type { HighlightColorOption } from '../../types/board.ts'
import {
  attachmentNotice,
  canAttachToSurface,
  effectiveAttachment3D,
  supportsSurface,
  toolDefinition,
  type Attachment2D,
  type Attachment3D,
  type PrimaryTool,
} from '../../tools/drawingTools.ts'
import type { SelectedGraph } from '../../tools/useDrawingTools.ts'
import { InspectorFrame } from '../Inspector/InspectorFrame.tsx'
import { useInspector } from '../Inspector/inspectorContext.tsx'
import { HelpTip } from '../ui/HelpTip.tsx'

export interface ToolInspectorProps {
  tool: PrimaryTool
  canWrite: boolean
  canHighlight: boolean
  canUseLaser: boolean
  highlightColor: string
  highlightColors: readonly HighlightColorOption[]
  myStrokeCount: number
  totalHighlightCount: number
  showClassHighlights: boolean
  isHostView: boolean
  selectedGraph: SelectedGraph | null
  hasVisibleSurface: boolean
  attachment2D: Attachment2D
  attachment3D: Attachment3D
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  onSelectHighlightColor: (hex: string) => void
  onUndoHighlight: () => void
  onClearMyHighlights: () => void
  onToggleClassHighlights: () => void
  onClearAllHighlights: () => void
  onSelectAttachment2D: (attachment: Attachment2D) => void
  onSelectAttachment3D: (attachment: Attachment3D) => void
  onUndo: () => void
  onRedo: () => void
}

export function ToolInspector({
  tool,
  canWrite,
  canHighlight,
  canUseLaser,
  highlightColor,
  highlightColors,
  myStrokeCount,
  totalHighlightCount,
  showClassHighlights,
  isHostView,
  selectedGraph,
  hasVisibleSurface,
  attachment2D,
  attachment3D,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onSelectHighlightColor,
  onUndoHighlight,
  onClearMyHighlights,
  onToggleClassHighlights,
  onClearAllHighlights,
  onSelectAttachment2D,
  onSelectAttachment3D,
  onUndo,
  onRedo,
}: ToolInspectorProps) {
  const inspector = useInspector()
  const open = inspector.request?.kind === 'tool'
  if (!open || !inspector.host) return null

  const surfaceNotice =
    selectedGraph?.kind === '3d'
      ? attachmentNotice(tool, attachment3D === 'surface' && hasVisibleSurface ? 'surface' : 'view')
      : null
  const surfaceAvailable =
    selectedGraph?.kind === '3d' && canAttachToSurface(tool, hasVisibleSurface)
  const effective3D =
    selectedGraph?.kind === '3d'
      ? effectiveAttachment3D(attachment3D, tool, hasVisibleSurface)
      : null

  return createPortal(
    <InspectorFrame
      kind="Tool"
      title="Tool settings"
      tabs={[{ id: 'tool', label: 'Tool' }]}
      active="tool"
      onTab={() => undefined}
      onClose={() => inspector.close()}
      focusOnOpen={inspector.request?.focusOnOpen}
    >
      <section className="tool-inspector-section" aria-label="Active tool">
        <h3>Active tool</h3>
        <p className="tool-inspector-status">
          {toolDefinition(tool).label}
          {tool === 'laser' && !canUseLaser
            ? ' — laser needs highlight permission'
            : tool === 'highlighter' && !canHighlight
              ? ' — highlighter needs highlight permission'
              : ''}
        </p>
        {tool === 'laser' ? (
          <p className="tool-inspector-note">
            Laser trails fade on their own and never enter saved content, undo history or exported
            PDFs.
          </p>
        ) : null}
      </section>

      {selectedGraph ? (
        <section className="tool-inspector-section" aria-label="Attachment">
          <h3>Attachment</h3>
          {selectedGraph.kind === '2d' ? (
            <div className="tool-inspector-actions" role="group" aria-label="2D mark attachment">
              <button
                type="button"
                className={attachment2D === 'graph' ? 'is-active' : ''}
                aria-pressed={attachment2D === 'graph'}
                onClick={() => onSelectAttachment2D('graph')}
                title="Store marks in the graph's mathematical coordinates"
              >
                Draw over graph
              </button>
              <button
                type="button"
                className={attachment2D === 'board' ? 'is-active' : ''}
                aria-pressed={attachment2D === 'board'}
                onClick={() => onSelectAttachment2D('board')}
                title="Draw an ordinary board stroke across the graph"
              >
                Draw on board
              </button>
            </div>
          ) : (
            <>
              <div className="tool-inspector-actions" role="group" aria-label="3D mark attachment">
                <button
                  type="button"
                  className={effective3D === 'view' ? 'is-active' : ''}
                  aria-pressed={effective3D === 'view'}
                  onClick={() => onSelectAttachment3D('view')}
                  title="Keep marks facing this camera, in its screen coordinates"
                >
                  Draw over graph
                </button>
                {surfaceAvailable ? (
                  <button
                    type="button"
                    className={effective3D === 'surface' ? 'is-active' : ''}
                    aria-pressed={effective3D === 'surface'}
                    disabled={!canWrite}
                    onClick={() => onSelectAttachment3D('surface')}
                    title="Pin marks to the picked surface, so they turn with the model"
                  >
                    Attach to surface
                  </button>
                ) : null}
              </div>
              <HelpTip label="About 3D mark attachment">
                Draw over graph keeps a mark facing this camera: it stays where you drew it on
                screen. Attach to surface pins it to the model, so it turns with the surface as
                the camera moves. Laser always draws over the graph in screen space.
              </HelpTip>
              {selectedGraph.kind === '3d' && supportsSurface(tool) && !hasVisibleSurface ? (
                <p className="tool-inspector-note">
                  This scene has no visible surface or plane to attach to.
                </p>
              ) : null}
            </>
          )}
          {surfaceNotice ? <p className="tool-inspector-note" role="status">{surfaceNotice}</p> : null}
        </section>
      ) : null}

      <section className="tool-inspector-section" aria-label="Highlights">
        <h3>Highlights</h3>
        {tool === 'highlighter' && canHighlight ? (
          <div className="tool-inspector-swatches" role="group" aria-label="Highlight color">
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
          </div>
        ) : null}
        <div className="tool-inspector-actions">
          <button type="button" disabled={myStrokeCount === 0} onClick={onUndoHighlight}>
            Undo highlight
          </button>
          <button type="button" disabled={myStrokeCount === 0} onClick={onClearMyHighlights}>
            Clear mine ({myStrokeCount})
          </button>
          <button type="button" aria-pressed={showClassHighlights} onClick={onToggleClassHighlights}>
            {showClassHighlights ? 'Hide class highlights' : 'Show class highlights'}
          </button>
          {isHostView && totalHighlightCount > 0 ? (
            <button type="button" className="is-danger" onClick={onClearAllHighlights}>
              Clear all highlights ({totalHighlightCount})
            </button>
          ) : null}
        </div>
      </section>

      {selectedGraph ? (
        <section className="tool-inspector-section" aria-label="Mark history">
          <h3>Mark history</h3>
          <div className="tool-inspector-actions">
            <button type="button" aria-label="Undo mark" title={undoLabel ?? undefined} disabled={!canUndo} onClick={onUndo}>
              Undo mark
            </button>
            <button type="button" aria-label="Redo mark" title={redoLabel ?? undefined} disabled={!canRedo} onClick={onRedo}>
              Redo mark
            </button>
          </div>
        </section>
      ) : null}
    </InspectorFrame>,
    inspector.host,
  )
}
