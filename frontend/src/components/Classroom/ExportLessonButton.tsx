import { useId, useState } from 'react'
import type { ExportScope, LessonExportResult } from '../../services/exportLesson.ts'
import { LessonExportError } from '../../services/exportLesson.ts'

interface ExportLessonButtonProps {
  /** Performs the export and returns what was produced. */
  onExport: (scope: ExportScope) => Promise<LessonExportResult>
  /** Blocked while the board is not ready (no lesson context yet). */
  disabled?: boolean
}

type ExportState =
  | { status: 'idle' }
  | { status: 'working' }
  | { status: 'done'; result: LessonExportResult }
  | { status: 'error'; message: string }

function summarise(result: LessonExportResult): string {
  const pages = `${result.pageCount} page${result.pageCount === 1 ? '' : 's'}`
  const equations =
    result.equationsIncluded > 0
      ? ` with ${result.equationsIncluded} equation${
          result.equationsIncluded === 1 ? '' : 's'
        }`
      : ''
  return `Exported ${pages}${equations}.`
}

/**
 * Teacher-only PDF export.
 *
 * Deliberately a secondary action (roadmap: progressive disclosure) that lives
 * with the other session controls. The status line is the honest part: it
 * reports what the file actually contains, including anything that could not be
 * drawn, and never claims success after a failure.
 */
export function ExportLessonButton({ onExport, disabled = false }: ExportLessonButtonProps) {
  const [scope, setScope] = useState<ExportScope>('board')
  const [state, setState] = useState<ExportState>({ status: 'idle' })
  const selectId = useId()
  const busy = state.status === 'working'

  const run = async () => {
    setState({ status: 'working' })
    try {
      const result = await onExport(scope)
      setState({ status: 'done', result })
    } catch (error) {
      setState({
        status: 'error',
        message:
          error instanceof LessonExportError
            ? error.message
            : 'The PDF could not be created. Your board is unchanged — try again.',
      })
    }
  }

  const warnings: string[] = []
  if (state.status === 'done') {
    if (state.result.equationsSkipped > 0) {
      warnings.push(
        `${state.result.equationsSkipped} equation${
          state.result.equationsSkipped === 1 ? ' was' : 's were'
        } not drawn into the PDF.`,
      )
    }
    if (state.result.missingImages > 0) {
      warnings.push(
        `${state.result.missingImages} pasted image${
          state.result.missingImages === 1 ? ' is' : 's are'
        } not stored with this lesson, so ${
          state.result.missingImages === 1 ? 'it was' : 'they were'
        } not included.`,
      )
    }
    if (state.result.layout.pageCount > 1 && state.result.layout.reducedResolution) {
      warnings.push('The board was scaled down to fit the page limit.')
    }
  }

  return (
    <div className="export-lesson">
      <label htmlFor={selectId} className="export-lesson-label">
        PDF export scope
      </label>
      <select
        id={selectId}
        className="field-input export-lesson-scope"
        value={scope}
        disabled={busy || disabled}
        onChange={(event) => {
          setScope(event.target.value as ExportScope)
          setState({ status: 'idle' })
        }}
      >
        <option value="board">Whole board</option>
        <option value="view">Current view</option>
      </select>

      <button
        type="button"
        className="btn btn-secondary btn-sm full-width-btn"
        onClick={() => void run()}
        disabled={busy || disabled}
        aria-busy={busy}
      >
        {busy ? 'Preparing PDF…' : 'Download board as PDF'}
      </button>

      <p
        className={
          state.status === 'error'
            ? 'export-lesson-status is-error'
            : 'export-lesson-status'
        }
        role={state.status === 'error' ? 'alert' : 'status'}
        aria-live={state.status === 'error' ? 'assertive' : 'polite'}
      >
        {state.status === 'done' ? summarise(state.result) : null}
        {state.status === 'error' ? state.message : null}
        {warnings.length > 0 ? (
          <span className="export-lesson-warning">{warnings.join(' ')}</span>
        ) : null}
      </p>
    </div>
  )
}
