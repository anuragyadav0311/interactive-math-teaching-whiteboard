import { expect,it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import fixtures from '../../../backend/tests/fixtures/assistance-s5-language-fixtures.json' with {type:'json'}
import { decodeAssistanceResponse } from './contracts.ts'
import { LanguageReviewPanel } from './ReadingReview.tsx'

const fixture=(name:string)=>decodeAssistanceResponse(fixtures.valid.find(f=>f.name===name)!.value)
it('renders both ambiguous readings, source alternatives, explicit correction actions; never verifies a candidate',()=>{
  const html=renderToStaticMarkup(<LanguageReviewPanel snapshot={fixture('ambiguous_fraction')} onEdit={()=>{}}/>)
  expect(html).toContain('Candidate 1');expect(html).toContain('Candidate 2')
  expect(html).toContain('(1/2)*x');expect(html).toContain('1/(2*x)')
  expect(html).toContain('Unresolved notation');expect(html).toContain('Edit candidate 1');expect(html).toContain('Enter formula manually')
  expect(html).not.toContain('Checked result');expect(html).not.toContain('aria-label="Final answer"')
})
it('preserves actual quantities and units, clarification or unsupported input with no fabricated candidate',()=>{
  const notebooks=renderToStaticMarkup(<LanguageReviewPanel snapshot={fixture('notebooks')} onEdit={()=>{}}/>)
  expect(notebooks).toContain('3*p=90');expect(notebooks).toContain('ninety');expect(notebooks).toContain('INR/notebook')
  const unsupported=renderToStaticMarkup(<LanguageReviewPanel snapshot={fixture('unsupported_injection')} onEdit={()=>{}}/>)
  expect(unsupported).toContain('unsupported');expect(unsupported).toContain('Enter formula manually')
  expect(unsupported).not.toContain('Edit candidate');expect(unsupported).not.toContain('href=')
})
