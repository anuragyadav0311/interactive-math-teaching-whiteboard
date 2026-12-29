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
  it('distinguishes stationary-empty and constant stationary sets in private worksheet text',()=>{
    const snapshot=decodeAssistanceResponse(cases.valid_responses.find(c=>c.name.startsWith('exact_checked'))!.value)
    if(snapshot.outcome.status!=='exact_checked')throw Error('Fixture must be exact')
    const outcome=snapshot.outcome
    const claim=outcome.claims.find(c=>c.kind==='exact_set');if(!claim||claim.kind!=='exact_set')throw Error('Expected set')
    const reading={...outcome.reading,operation:'critical_points' as const,expressions:['2*x+1']}
    expect(worksheetLines({...outcome,reading,claims:[{...claim,set_kind:'empty',roots:[]}]}).join('\n')).toContain('No real stationary points')
    expect(worksheetLines({...outcome,reading:{...reading,expressions:['4']},claims:[{...claim,set_kind:'all_allowed_reals',roots:[]}]}).join('\n')).toContain('Every allowed real value is stationary')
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
