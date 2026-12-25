import { describe,it,expect } from 'vitest'
import { wrapWorksheetLines,worksheetLines } from './privateWorksheet.ts'
import { decodeAssistanceResponse } from './contracts.ts'
import cases from '../../../backend/tests/fixtures/assistance-v1-contract.json' with { type:'json' }

describe('explicit private worksheet',()=>{
  it('wraps losslessly even for one long mathematical lexeme and preserves glyphs',()=>{
    const original='1234567890'.repeat(30)+' → x ∈ ℝ, ≤ −2'
    const rows=wrapWorksheetLines([original],s=>Array.from(s).length<=17)
    expect(rows.join('')).toBe(original)
    expect(rows.every(r=>Array.from(r).length<=17)).toBe(true)
  })
  it('retains actual checked steps, exact answer and declared domain but no private IDs',()=>{
    const snapshot=decodeAssistanceResponse(cases.valid_responses.find(c=>c.name.startsWith('exact_checked'))!.value)
    if(snapshot.outcome.status!=='exact_checked')throw Error('Fixture must be exact')
    const lines=worksheetLines(snapshot.outcome).join('\n')
    expect(lines).toContain(snapshot.outcome.reading.expressions[0])
    for(const step of snapshot.outcome.steps)expect(lines).toContain(step.explanation)
    expect(lines).not.toContain(snapshot.job_id)
    expect(lines).not.toContain(snapshot.request_id)
  })
})
