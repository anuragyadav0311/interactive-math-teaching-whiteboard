import { useState, type ReactNode } from 'react'
import type { AnnotationEditing } from '../../graph/annotationHistory.ts'
import { workspaceInk } from '../../graph/workspaceInk.ts'
import type { AnyAnnotationDraft, GraphAnnotation, SceneAnnotation } from '../../types/graph.ts'
import { Icon } from '../ui/Icon.tsx'

type Mark = GraphAnnotation | SceneAnnotation

const markNames: Record<Mark['kind'], string> = {
  pen: 'Pen stroke', line: 'Line', arrow: 'Arrow', rectangle: 'Rectangle',
  ellipse: 'Ellipse', highlight: 'Highlight', text: 'Label',
}

function attachmentName(mark: Mark) {
  if (mark.coordinateSpace === 'scene-screen') return 'View'
  if (mark.coordinateSpace === 'scene-surface') return 'Surface'
  return 'Graph'
}

export function GraphMarksPanel({ marks, selected, onSelect, canWrite, children }: {
  marks: readonly Mark[]
  selected: string | null
  onSelect: (id: string | null) => void
  canWrite: boolean
  children?: ReactNode
}) {
  return (
    <section className="workspace-graph-marks" aria-label="Graph marks">
      {marks.length === 0 ? <p className="workspace-inspector-note">
        {canWrite ? 'No saved marks. Use Pen or Text on the graph to add one.' : 'No saved marks on this graph yet.'}
      </p> : (
        <>
          <div className="workspace-mark-heading">
            <h3>Saved marks</h3>
            <span>{marks.length}</span>
          </div>
          <ul className="workspace-mark-list">
            {marks.map((mark, index) => {
              const active = mark.id === selected
              const name = markNames[mark.kind] + ' ' + (index + 1)
              return (
                <li key={mark.id}>
                  <button className="workspace-mark-row" type="button" data-mark-id={mark.id}
                    aria-pressed={active}
                    onClick={() => onSelect(active ? null : mark.id)}>
                    <span className="workspace-mark-swatch" style={{ backgroundColor: workspaceInk(mark.color) }} aria-hidden="true" />
                    <span className="workspace-mark-copy">
                      <strong>{name}{mark.kind === 'text' && mark.text ? ': ' + mark.text : ''}</strong>
                      <span>{attachmentName(mark)}{mark.authorName ? ' · ' + mark.authorName : ''}</span>
                    </span>
                    {active && <Icon name="check" size={15} />}
                  </button>
                </li>
              )
            })}
          </ul>
          {!selected && <p className="workspace-inspector-note">Select a mark to identify it on the graph.</p>}
          {children}
        </>
      )}
    </section>
  )
}

function markDraft(mark: Mark, color: string, width: number, text: string): AnyAnnotationDraft {
  const base = { id: mark.id, graphId: mark.graphId, kind: mark.kind, points: mark.points, color, width,
    text: mark.kind === 'text' ? text.trim() : undefined }
  if (mark.coordinateSpace === 'scene-surface') return { ...base, schemaVersion: 2, coordinateSpace: 'scene-surface', surfaceId: mark.surfaceId }
  if (mark.coordinateSpace === 'scene-screen') return { ...base, schemaVersion: 2, coordinateSpace: 'scene-screen', ...(mark.sourceAspect ? { sourceAspect: mark.sourceAspect } : {}) }
  return base
}

export function GraphMarkEditor({ mark, pending, readOnly, onEdit, onDelete, status }: {
  mark: Mark
  pending: boolean
  readOnly: boolean
  onEdit: AnnotationEditing['edit']
  onDelete: () => void
  status?: ReactNode
}) {
  const [draft, setDraft] = useState<{ base: Mark; color: string; width: string; text: string } | null>(null)
  const current = draft ?? { base: mark, color: mark.color, width: String(mark.width), text: mark.text ?? '' }
  const stale = Boolean(draft && draft.base.revision !== mark.revision)
  const is3D = mark.coordinateSpace === 'scene-screen' || mark.coordinateSpace === 'scene-surface'
  const blocked = pending || readOnly
  return (
    <form className="workspace-mark-editor graph-annotation-selection" aria-label="Edit selected annotation"
      onSubmit={(event) => {
        event.preventDefault()
        if (blocked || !draft || stale || (mark.kind === 'text' && !draft.text.trim())) return
        onEdit(draft.base, markDraft(draft.base, draft.color, Number(draft.width), draft.text))
        setDraft(null)
      }}>
      <h3>Mark details</h3>
      {status}
      {readOnly && <p className="workspace-inspector-note">Read-only mark. You can identify it but not change it.</p>}
      {mark.kind === 'text' && <label>Text
        <input aria-label={is3D ? 'Edit 3D annotation text' : 'Edit annotation text'} disabled={blocked} required maxLength={200}
          value={current.text} onChange={(event) => setDraft({ ...current, text: event.target.value })} />
      </label>}
      <div className="workspace-mark-fields">
        <label>Colour
          <input type="color" aria-label={is3D ? 'Edit 3D annotation colour' : 'Annotation colour'} disabled={blocked}
            value={current.color} onChange={(event) => setDraft({ ...current, color: event.target.value })} />
        </label>
        <label>Width (px)
          <input type="number" aria-label={is3D ? 'Edit 3D annotation width' : 'Annotation width'} disabled={blocked}
            min={0.5} max={40} step={0.5} required value={current.width}
            onChange={(event) => setDraft({ ...current, width: event.target.value })} />
        </label>
      </div>
      {stale && !readOnly && (
        <div className="workspace-mark-notice" role="status">This mark changed in the room.
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => setDraft(null)}>Use latest values</button>
        </div>
      )}
      {!readOnly && <div className="workspace-mark-actions">
        <button type="submit" className="btn btn-primary btn-xs" disabled={!draft || stale || pending}>Apply</button>
        <button type="button" className="btn btn-ghost btn-xs workspace-mark-delete" disabled={pending}
          onClick={onDelete}><Icon name="trash" size={14} />Delete mark</button>
      </div>}
    </form>
  )
}
