import { describe,expect,it } from 'vitest'
import fixtures from '../../../backend/tests/fixtures/assistance-s5-language-fixtures.json' with { type:'json' }
import { decodeAssistanceResponse } from './contracts.ts'

describe('S5 synthetic-only proposed language outcome',()=>{
  for(const {name,value} of fixtures.valid)it('valid '+name,()=>{
    const decoded=decodeAssistanceResponse(value)
    expect(decoded.outcome.status).toBe('language_review')
    if(decoded.outcome.status!=='language_review')throw Error('Expected private language review')
    expect(decoded.outcome.confirmation_required).toBe(true)
    expect(decoded.outcome.manual_correction).toBe(true)
    expect(decoded.outcome.metering.actual_paid_cost).toBe(0)
    expect(decoded.outcome).not.toHaveProperty('claims')
    expect(decoded.outcome).not.toHaveProperty('plot')
  })
  for(const {name,value} of fixtures.invalid)it('rejects '+name,()=>expect(()=>decodeAssistanceResponse(value)).toThrow('Invalid private assistance response.'))
})
