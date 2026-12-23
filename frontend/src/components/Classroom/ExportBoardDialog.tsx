import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { PageRange } from '../../services/exportLayout.ts'
import type { ExportScope, LessonExportResult } from '../../services/exportLesson.ts'
import { LessonExportError } from '../../services/exportLesson.ts'

export interface ExportBoardDialogProps {
  open: boolean
  onClose: () => void
  onExport: (scope: ExportScope, pageRange?: PageRange, printLight?: boolean) => Promise<LessonExportResult>
  getBoardPageCount: () => number
}

type ExportState =
  | { status: 'idle' }
  | { status: 'working' }
  | { status: 'done'; result: LessonExportResult }
  | { status: 'error'; message: string }

function partialWarnings(result: LessonExportResult): string[] {
  const warnings: string[] = []
  if (result.equationsSkipped > 0) {
    warnings.push(`${result.equationsSkipped} equation${result.equationsSkipped === 1 ? '' : 's'} could not be drawn and ${result.equationsSkipped === 1 ? 'was' : 'were'} left out.`)
  }
  if (result.graphsSkipped > 0) {
    warnings.push(`${result.graphsSkipped} graph${result.graphsSkipped === 1 ? '' : 's'} could not be drawn and ${result.graphsSkipped === 1 ? 'was' : 'were'} left out.`)
  }
  if (result.graphsUnsupported > 0) {
    warnings.push(`${result.graphsUnsupported} graph${result.graphsUnsupported === 1 ? '' : 's'} use a format this build cannot render.`)
  }
  if (result.missingImages > 0) {
    warnings.push(`${result.missingImages} pasted image${result.missingImages === 1 ? '' : 's'} could not be included.`)
  }
  if ((result.annotationsUnavailable ?? 0) > 0) {
    warnings.push(`${result.annotationsUnavailable} annotation${result.annotationsUnavailable === 1 ? '' : 's'} could not be drawn.`)
  }
  if (result.nativeRasterReduced) {
    warnings.push('Some native drawings were rasterised at a reduced scale for the PDF.')
  }
  return warnings
}

export function ExportBoardDialog({
  open,
  onClose,
  onExport,
  getBoardPageCount,
}: ExportBoardDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()
  const scopeName = useId()
  const fromId = useId()
  const toId = useId()
  const inFlight = useRef(false)
  const [printLight,setPrintLight] = useState(false)
  const [scope, setScope] = useState<ExportScope>('board')
  const [from, setFrom] = useState('1')
  const [to, setTo] = useState('1')
  const [pageCount, setPageCount] = useState(0)
  const [estimateError, setEstimateError] = useState<string | null>(null)
  const [state, setState] = useState<ExportState>({ status: 'idle' })

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      setPrintLight(false)
      if (!dialog.open) dialog.showModal()
      try {
        const count = Math.max(0, getBoardPageCount())
        setPageCount(count)
        setFrom('1')
        setTo(String(Math.max(1, count)))
        setEstimateError(null)
      } catch (error) {
        setPageCount(0)
        setEstimateError(
          error instanceof Error ? error.message : 'Could not estimate the board pages.',
        )
      }
      setState({ status: 'idle' })
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open, getBoardPageCount])

  useEffect(() => {
    if (!open) {
      inFlight.current = false
      setState({ status: 'idle' })
    }
  }, [open])

  const fromNumber = Number.parseInt(from, 10)
  const toNumber = Number.parseInt(to, 10)
  const rangeValid =
    scope !== 'pages' ||
    (Number.isInteger(fromNumber) &&
      Number.isInteger(toNumber) &&
      fromNumber >= 1 &&
      toNumber >= fromNumber &&
      toNumber <= pageCount)
  const validationMessage =
    scope === 'pages' && pageCount === 0
      ? 'There is nothing to export yet.'
      : scope === 'pages' && !rangeValid
        ? `Choose a range between 1 and ${Math.max(1, pageCount)} with From no greater than To.`
        : null
  const busy = state.status === 'working'
  const canSubmit = !busy && rangeValid && !(scope === 'pages' && pageCount === 0)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (inFlight.current || !canSubmit) return
    inFlight.current = true
    setState({ status: 'working' })
    try {
      const result = await onExport(
        scope,
        scope === 'pages' ? { from: fromNumber, to: toNumber } : undefined,
        printLight,
      )
      setState({ status: 'done', result })
    } catch (error) {
      const message =
        error instanceof LessonExportError
          ? error.message
          : error instanceof Error
            ? error.message
            : 'The PDF could not be exported. Please try again.'
      setState({ status: 'error', message })
    } finally {
      inFlight.current = false
    }
  }

  const result = state.status === 'done' ? state.result : null
  const warnings = result ? partialWarnings(result) : []
  const selectedPages =
    result?.pageRange
      ? `${result.pageRange.from}–${result.pageRange.to}`
      : result
        ? `1–${result.boardPageCount}`
        : ''

  return (
    <dialog
      ref={dialogRef}
      className="classroom-dialog export-board-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      onClose={() => {
        if (!busy && open) onClose()
      }}
      onPointerDown={(event) => {
        if (event.target === dialogRef.current && !busy) onClose()
      }}
    >
      <form className="dialog-surface" onSubmit={handleSubmit}>
        <div className="dialog-header">
          <h1 id={titleId}>Export board</h1>
          <p className="muted-copy">
            Save a print-ready PDF of the mathematics and annotations on this board.
          </p>
        </div>

        <div className="dialog-body">
          <label className="export-scope-option">
            <input type="checkbox" checked={printLight} disabled={busy} onChange={e=>setPrintLight(e.target.checked)} />
            <span><strong>Print on white</strong><small>Off by default: the PDF uses your board theme.</small></span>
          </label>
          <fieldset className="export-scope-group">
            <legend className="export-scope-legend">What to export</legend>
            <label className="export-scope-option">
              <input
                type="radio"
                name={scopeName}
                value="board"
                checked={scope === 'board'}
                disabled={busy}
                onChange={() => setScope('board')}
              />
              <span>
                <strong>Whole board</strong>
                <small>Every page needed to show all board content.</small>
              </span>
            </label>
            <label className="export-scope-option">
              <input
                type="radio"
                name={scopeName}
                value="view"
                checked={scope === 'view'}
                disabled={busy}
                onChange={() => setScope('view')}
              />
              <span>
                <strong>Current view</strong>
                <small>Only what is visible in your window right now.</small>
              </span>
            </label>
            <label className="export-scope-option">
              <input
                type="radio"
                name={scopeName}
                value="pages"
                checked={scope === 'pages'}
                disabled={busy}
                onChange={() => setScope('pages')}
              />
              <span>
                <strong>Page range</strong>
                <small>
                  {pageCount > 0
                    ? `Choose pages from the ${pageCount}-page board layout.`
                    : 'Choose pages from the board layout.'}
                </small>
              </span>
            </label>
          </fieldset>

          {scope === 'pages' ? (
            <div className="export-range-row">
              <label htmlFor={fromId}>
                From page
                <input
                  id={fromId}
                  type="number"
                  min={1}
                  max={Math.max(1, pageCount)}
                  step={1}
                  value={from}
                  disabled={busy}
                  aria-invalid={!rangeValid || undefined}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </label>
              <label htmlFor={toId}>
                To page
                <input
                  id={toId}
                  type="number"
                  min={1}
                  max={Math.max(1, pageCount)}
                  step={1}
                  value={to}
                  disabled={busy}
                  aria-invalid={!rangeValid || undefined}
                  onChange={(event) => setTo(event.target.value)}
                />
              </label>
              <p className="export-page-estimate" role="status">
                {estimateError ?? `Board layout: ${pageCount} page${pageCount === 1 ? '' : 's'}`}
              </p>
            </div>
          ) : null}

          {validationMessage ? (
            <p className="export-dialog-error" role="alert">
              {validationMessage}
            </p>
          ) : null}

          <p className="export-dialog-note">
            PDF is a printable copy, not an editable backup. The editable board stays in
            InkPlot; transient pointers and live cursors are never included.
          </p>

          {state.status === 'working' ? (
            <p className="export-dialog-status" role="status" aria-live="polite">
              Rendering the PDF… keep this dialog open.
            </p>
          ) : null}

          {state.status === 'error' ? (
            <p className="export-dialog-error" role="alert">
              {state.message}
            </p>
          ) : null}

          {result ? (
            <div className="export-dialog-success" role="status" aria-live="polite">
              <p>
                Exported <strong>{result.fileName}</strong> — {result.pageCount} page
                {result.pageCount === 1 ? '' : 's'} ({selectedPages} of {result.boardPageCount}).
              </p>
              <p>
                {result.equationsIncluded} equation
                {result.equationsIncluded === 1 ? '' : 's'} and {result.graphsIncluded} graph
                {result.graphsIncluded === 1 ? '' : 's'} included.
              </p>
              {warnings.length > 0 ? (
                <div className="export-dialog-warning" role="alert">
                  <strong>Partial export:</strong>
                  <ul>
                    {warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onClose}
          >
            {result ? 'Close' : 'Cancel'}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
            {busy ? 'Exporting…' : result ? 'Export again' : 'Export PDF'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
