import type { RevisionReview } from './contracts.ts'

import { diffReading,type DiffToken } from './readingDiff.ts'

export function ReadingDifference({original,edited}:{original:string;edited:string}){
  const diff=diffReading(original,edited)
  const show=(parts:DiffToken[])=>parts.map((part,i)=>part.changed?<mark key={i}>{part.text}</mark>:<span key={i}>{part.text}</span>)
  return <section className="assist-reading assist-revision-diff" aria-label="Reading correction comparison">
    <h3>Compare the reading</h3><p className="workspace-inspector-note">Highlighted tokens changed. Review both formulas; the previous answer and graph are no longer current.</p>
    <div><strong>Original source</strong><code aria-label="Original source">{show(diff.original)}</code></div>
    <div><strong>Edited source</strong><code aria-label="Edited source">{show(diff.edited)}</code></div>
  </section>
}
const titles:Record<RevisionReview['disposition'],string>={pending:'Recheck pending',unchanged:'Unchanged',corrected:'Corrected reading',ambiguous:'Unconfirmed',disagreement:'Disagreement'}
const details:Record<RevisionReview['detail'],string>={awaiting_check:'Waiting for private evidence.',reading_changed:'The source or mathematical intent changed. Confirm the new reading, then recompute.',reading_unchanged:'The source and intent are unchanged. Confirm the reading again.',complex_unsupported:'Complex numbers are outside the supported real domain. The previous real-only result cannot certify complex roots.',no_independent_method:'No independent method can confirm this result on the supported scope. No checked result is available from this recheck.',agreed:'The reconstructed evidence agrees with the earlier result.',contradiction:'The previous and independent evidence disagree. Do not use this as a checked answer or graph.',clarification:'The revised reading is not established. Correct the notation or domain.',timeout:'The bounded recheck timed out. Nothing is confirmed.',error:'The recheck did not establish independent evidence.'}
const methods:Record<RevisionReview['method'],string>={none:'No independent method established',reading_comparison:'Exact source and intent comparison',polynomial_roots:'Independent coefficients, discriminant or exact Descartes interval counts, multiplicity and original substitution',polynomial_derivative:'Independent sparse polynomial differentiation',polynomial_identity:'Independent sparse polynomial identity or substitution',perfect_rational_value:'Independent integer-square and exact rational arithmetic',rational_derivative:'Independent sparse quotient coefficients and original denominator exclusions',rational_identity:'Independent sparse cross-products, exact values and original exclusions',polynomial_critical_points:'Independent derivative root count, adjacent sign intervals and included extrema',native_graph:'Reconstructed native graph, independent points, bounds, aspect and orientation'}
export function RevisionNotice({review}:{review:RevisionReview}){
  return <div className="assist-note" role="status" aria-label="Recheck outcome" data-revision-outcome={review.disposition}>
    <strong>{titles[review.disposition]}</strong><p>{details[review.detail]}</p>
    {review.method!=='none'?<small>{methods[review.method]}</small>:null}
    <small>Private revision after {review.previous.input_revision} · Provider calls: 0 · Paid cost: 0</small>
    {review.teacher_comment?<p>Private note (not verifier instruction): {review.teacher_comment}</p>:null}
  </div>
}
