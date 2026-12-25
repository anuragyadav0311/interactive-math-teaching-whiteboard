import type { DraftSnapshot, ProposedReading } from './contracts.ts'
import { decodeAssistanceResponse } from './contracts.ts'
import { domainLabel,operationLabels,type WorkspaceOperation } from './workspaceIntent.ts'

/** Presentation shared by exact and future language-candidate review. A
 * grammar reading and a language proposal are never mathematical claims. */
export function ReviewReading({reading,originalText,language=false,confirmed=false}:{reading:ProposedReading;originalText:string;language?:boolean;confirmed?:boolean}){
  const original=Array.from(originalText)
  return <section className="assist-reading" aria-label="Proposed interpretation">
    <span className="assist-badge" data-status="reading_ready">{language?'Unconfirmed proposal':confirmed?'Reviewed input':'Confirm the interpretation'}</span>
    <h3>Proposed reading</h3>
    {reading.expressions.map((expr,i)=><code key={i}>{expr}</code>)}
    <dl><dt>Operation</dt><dd>{operationLabels[reading.operation as WorkspaceOperation]??'Unconfirmed interpretation'}</dd>
      <dt>Variables</dt><dd>{reading.variables.join(', ')||'None'}</dd>
      <dt>Domain</dt><dd>{domainLabel(reading.domain)}</dd>
      {reading.evaluation_point?<><dt>At</dt><dd>{reading.evaluation_point.variable} = {reading.evaluation_point.value}</dd></>:null}
      {reading.units.length?<><dt>Units</dt><dd>{reading.units.map(u=>u.variable+': '+u.unit).join(', ')}</dd></>:null}
      {reading.assumptions.length?<><dt>Assumptions</dt><dd>{reading.assumptions.join('; ')}</dd></>:null}
    </dl>
    {reading.uncertain_spans.length?<div role="status"><strong>Unresolved notation — correct before checking.</strong>
      <ul>{reading.uncertain_spans.map((span,i)=><li key={i}>
        <code>{original.slice(span.start,span.end).join('')}</code>Possible readings: {span.alternatives.join(' or ')}
      </li>)}</ul>
    </div>:<p className="workspace-inspector-note">{language?'No uncertain spans were reported. That does not establish the intended reading; review all source details.':confirmed?'You confirmed this mathematical reading. It does not certify the original source.':'No uncertain spans were reported by the explicit grammar. Confirm that the formula matches your intention.'}</p>}
  </section>
}

/** Future provider-neutral candidate review. No API, provider selection,
 * authority, solver or placement in this renderer. Only callers with a current
 * authorized private snapshot may mount it. S6 verifies this presentation from
 * frozen S5 synthetic wire fixtures; actual classroom capability is false.
 *
 * Choosing a candidate returns a copy for manual editing, NOT confirmation or
 * a verify request. Ambiguities and missing details must still be resolved.
 */
export function LanguageReviewPanel({snapshot,onEdit}:{snapshot:DraftSnapshot;onEdit:(reading:ProposedReading|null)=>void}){
  const {outcome}=decodeAssistanceResponse(snapshot)
  if(outcome.status!=='language_review')return <p role="status">No language interpretation proposal.</p>
  return <section className="assist-reading" aria-label="Language interpretation review">
    <span className="assist-badge">Unconfirmed interpretation</span>
    <h3>Review the original problem</h3><code>{outcome.original_text}</code>
    <p role="status">{outcome.disposition.replaceAll('_',' ')} · teacher confirmation and manual correction required.</p>
    {outcome.missing_details.length?<ul aria-label="Missing details">{outcome.missing_details.map((detail,i)=><li key={i}>{detail}</li>)}</ul>:null}
    {outcome.candidates.map((candidate,i)=><section className="assist-source" key={i} aria-label={'Candidate '+(i+1)}>
      <h3>Candidate {i+1}</h3>
      <ReviewReading reading={candidate.reading} originalText={outcome.original_text} language/>
      <ul aria-label="Original source spans">{candidate.source_spans.map((span,n)=><li key={n}>{span.role}: <code>{span.text}</code></li>)}</ul>
      {candidate.missing_details.length?<ul aria-label="Candidate missing details">{candidate.missing_details.map((detail,n)=><li key={n}>{detail}</li>)}</ul>:null}
      <p>Suggested visual: {candidate.suggested_visuals.map(v=>v.replaceAll('_',' ')).join(', ')||'None'}. Not a validated graph.</p>
      <button type="button" className="workspace-inspector-action" onClick={()=>onEdit(structuredClone(candidate.reading))}>Edit candidate {i+1}</button>
    </section>)}
    <button type="button" className="workspace-inspector-action" onClick={()=>onEdit(null)}>Enter formula manually</button>
    <p className="workspace-inspector-note">No candidate is a checked answer. Only an explicit revised formula and domain may be submitted to the separate exact checking flow.</p>
  </section>
}
