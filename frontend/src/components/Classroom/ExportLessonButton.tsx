import { useId, useState } from 'react'
import type { ExportScope, LessonExportResult } from '../../services/exportLesson.ts'
import { LessonExportError } from '../../services/exportLesson.ts'
import type { PageRange } from '../../services/exportLayout.ts'

interface ExportLessonButtonProps {
  /** Performs the export and returns what was produced. */
  onExport: (scope: ExportScope, pageRange?: PageRange) => Promise<LessonExportResult>
  /** How many pages the board needs, for the page-range control. */
  getBoardPageCount: () => number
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
  // A graph in the file is worth stating: it is the part of the export the
  // teacher cannot verify by looking at the strokes on the page.
  const graphs =
    result.graphsIncluded > 0
      ? ` and ${result.graphsIncluded} graph${result.graphsIncluded === 1 ? '' : 's'}`
      : ''
  const range = result.pageRange
    ? ` (board pages ${result.pageRange.from}–${result.pageRange.to} of ${result.boardPageCount})`
    : ''
  return `Exported ${pages}${equations}${graphs}${range}.`
}

/**
 * Teacher-only PDF export.
 *
 * Deliberately a secondary action (roadmap: progressive disclosure) that lives
 * with the other session controls. The status line is the honest part: it
 * reports what the file actually contains, including anything that could not be
 * drawn, and never claims success after a failure.
 */
export function ExportLessonButton({
  onExport,
  getBoardPageCount,
  disabled = false,
}: ExportLessonButtonProps) {
  const [scope, setScope] = useState<ExportScope>('board')
  const [state, setState] = useState<ExportState>({ status: 'idle' })
  const [boardPages, setBoardPages] = useState(1)
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(1)
  const selectId = useId()
  const fromId = useId()
  const toId = useId()
  const busy = state.status === 'working'

  const chooseScope = (next: ExportScope) => {
    setScope(next)
    setState({ status: 'idle' })
    if (next !== 'pages') return
    // The count is only knowable from the live scene, so it is read when the
    // teacher asks for a range rather than guessed.
    const count = Math.max(1, Math.trunc(getBoardPageCount()) || 1)
    setBoardPages(count)
    setFrom(1)
    setTo(count)
  }

  const rangeInvalid = scope === 'pages' && (from < 1 || to < from || to > boardPages)

  const run = async () => {
    setState({ status: 'working' })
    try {
      const result = await onExport(
        scope,
        scope === 'pages' ? { from, to } : undefined,
      )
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
    if (state.result.graphsSkipped > 0) {
      warnings.push(
        `${state.result.graphsSkipped} graph${
          state.result.graphsSkipped === 1 ? ' was' : 's were'
        } not drawn into the PDF.`,
      )
    }
    if (state.result.graphsUnsupported > 0) {
      warnings.push(
        `${state.result.graphsUnsupported} graph${
          state.result.graphsUnsupported === 1 ? ' uses a type' : 's use types'
        } this version cannot draw, so ${
          state.result.graphsUnsupported === 1 ? 'it was' : 'they were'
        } left out.`,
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
    if (state.result.layout.reducedResolution || state.result.nativeRasterReduced) {
      warnings.push('The export used a reduced scale to fit the page and rendering limits.')
    }
    if (state.result.equationsRepeated) {
      warnings.push(`${state.result.equationsRepeated} covered equation(s) were also printed in clear space.`)
    }
    if (state.result.annotationsUnavailable) {
      warnings.push(`${state.result.annotationsUnavailable} surface attachment(s) were unavailable in the exported view.`)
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
        onChange={(event) => chooseScope(event.target.value as ExportScope)}
      >
        <option value="board">Whole board</option>
        <option value="view">Current view</option>
        <option value="pages">Page range…</option>
      </select>

      {scope === 'pages' ? (
        <div className="export-lesson-range">
          <div className="export-lesson-range-fields">
            <label htmlFor={fromId}>
              From
              <input
                id={fromId}
                className="field-input"
                type="number"
                min={1}
                max={boardPages}
                value={from}
                disabled={busy}
                onChange={(event) => setFrom(Math.trunc(Number(event.target.value)) || 1)}
              />
            </label>
            <label htmlFor={toId}>
              To
              <input
                id={toId}
                className="field-input"
                type="number"
                min={1}
                max={boardPages}
                value={to}
                disabled={busy}
                onChange={(event) => setTo(Math.trunc(Number(event.target.value)) || 1)}
              />
            </label>
          </div>
          <p className="export-lesson-range-hint">
            {boardPages === 1
              ? 'This board fits on one page.'
              : `This board needs ${boardPages} pages.`}
          </p>
        </div>
      ) : null}

      <button
        type="button"
        className="btn btn-secondary btn-sm full-width-btn"
        onClick={() => void run()}
        disabled={busy || disabled || rangeInvalid}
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
