import { expect,it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReadingDifference,RevisionNotice } from './RevisionReview.tsx'
import { diffReading } from './readingDiff.ts'
import type { RevisionReview } from './contracts.ts'
const changed=(parts:ReturnType<typeof diffReading>['original'])=>parts.filter(x=>x.changed).map(x=>x.text).join('')
it('marks only changed tokens for +6 versus +8, preserves minus and missing parenthesis',()=>{
  const d=diffReading('x^2-5*x+6=0','x^2-5*x+8=0')
  expect(changed(d.original)).toBe('6');expect(changed(d.edited)).toBe('8')
  const sign=diffReading('(x−1)^2=0','(x+1)^2=0')
  expect(changed(sign.original)).toBe('−');expect(changed(sign.edited)).toBe('+')
  const paren=diffReading('(x-1)^2=0','(x-1^2=0')
  expect(changed(paren.original)).toBe(')');expect(changed(paren.edited)).toBe('')
  const h=renderToStaticMarkup(<ReadingDifference original="x+6" edited="x+8"/>)
  expect(h).toContain('<mark>6</mark>');expect(h).toContain('<mark>8</mark>')
})
it('handles bounded long inputs and retains every original Unicode code point',()=>{
  const a='x+'.repeat(999)+'😀',b='x-'.repeat(999)+'🙂',d=diffReading(a,b)
  expect(d.original.map(p=>p.text).join('')).toBe(a);expect(d.edited.map(p=>p.text).join('')).toBe(b)
  expect(changed(d.original).length).toBeGreaterThan(1000)
})
it('shows an explicit unconfirmed or conflicting revision, zero usage and escaped private comment',()=>{
  const base:RevisionReview={previous:{request_id:'previous_request1',job_id:'previous_job_1234',input_revision:1},reason:'calculation',disposition:'ambiguous',method:'none',detail:'no_independent_method',teacher_comment:'<svg onload=bad()>',provider_attempts:0,actual_paid_cost:0}
  const html=renderToStaticMarkup(<RevisionNotice review={base}/>)
  expect(html).toContain('No independent method');expect(html).toContain('Provider calls: 0');expect(html).toContain('&lt;svg onload=bad()&gt;');expect(html).not.toContain('<svg')
  expect(renderToStaticMarkup(<RevisionNotice review={{...base,disposition:'disagreement',detail:'contradiction'}}/>)).toContain('Do not use this as a checked answer or graph')
})
