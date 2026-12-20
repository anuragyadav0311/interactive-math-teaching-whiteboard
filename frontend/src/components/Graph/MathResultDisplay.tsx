import type { MathResultReadout, MathResultValue } from '../../graph/constructionResults.ts'
import { Icon } from '../ui/Icon.tsx'

function ResultNumber({ metric }: { metric: MathResultValue }) {
  return <>
    {metric.approximate && <span className="math-result-relation"><span aria-hidden="true">≈ </span><span className="sr-only">approximately </span></span>}
    {metric.value}
  </>
}

/** The sidebar separates the answer from its inputs and any diagnostics. */
export function MathResultDisplay({ readout, includeDetails, className = '', 'data-readout': id }: {
  readout: MathResultReadout
  includeDetails?: boolean
  className?: string
  'data-readout'?: string
}) {
  const result = readout.result
  const values = result?.values ?? []
  return (
    <div className={`graph-math-readout is-${readout.tone}${className ? ' ' + className : ''}`} data-readout={id}>
      {result?.status && <p className="math-result-status">{result.status}</p>}
      {values.length > 0 ? (
        <dl className="math-result-values" aria-label="Calculated values">
          {values.map(metric => <div key={metric.label}>
            <dt>{metric.label}</dt>
            <dd data-result-value={metric.value}><ResultNumber metric={metric} /></dd>
          </div>)}
        </dl>
      ) : !result?.status && <p className="math-result-status">{result?.values ? 'No reliable result' : readout.text}</p>}
      {result?.caveat && <p className="math-result-caveat">{result.caveat}</p>}
      {result?.formula && <p className="math-result-formula">{result.formula}</p>}
      {result?.context && <p className="math-result-context">{result.context}</p>}
      {includeDetails && readout.detail && <details className="math-result-details">
        <summary className="workspace-detail-trigger">
          <Icon name="info" size={14} /><span>Calculation details</span><Icon name="chevronDown" size={14} />
        </summary>
        <p className="graph-math-detail">{readout.detail}</p>
      </details>}
    </div>
  )
}

export interface MathStripEntry {
  readout: MathResultReadout
  color: string
}

/** A single scroll row outside the plot; no number can cover a curve or handle. */
export function MathResultStrip({ entries, reserveSpace }: { entries: readonly MathStripEntry[]; reserveSpace: boolean }) {
  if (!reserveSpace) return null
  const results = entries.flatMap(({ readout, color }) => {
    const result = readout.result
    return result && (result.values?.length || result.status) ? [{ readout, color, result }] : []
  })
  // Keep the viewport and attached marks in the same place while an existing
  // construction is hidden or awaiting a fresh renderer result.
  return (
    <div className="math-result-slot">
      {results.length > 0 && (
        <ul className="graph-construction-readouts math-result-strip" role="list" aria-label="Results on this graph" tabIndex={results.length > 1 ? 0 : undefined}>
          {results.map(({ readout, color, result }) => {
            const values = result.values?.slice(0, result.compactCount ?? 1) ?? []
            return (
              <li key={readout.id} className={`is-${readout.tone}`} data-construction-readout={readout.id}>
                <span className="math-result-swatch" style={{ backgroundColor: color }} aria-hidden="true" />
                <div className="math-result-strip-content">
                  {values.length > 0 ? (
                    <dl>
                      {values.map(metric => <div key={metric.label}>
                        <dt>{metric.label}</dt>
                        <dd data-result-value={metric.value}><ResultNumber metric={metric} /></dd>
                      </div>)}
                    </dl>
                  ) : <strong>{result.status}</strong>}
                  {result.compactContext && <span className="math-result-strip-context">{result.compactContext}</span>}
                  {result.caveat && readout.tone !== 'ok' && <span className="math-result-strip-caveat">{result.caveat}</span>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
