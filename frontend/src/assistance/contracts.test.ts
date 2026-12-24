import { describe, expect, it } from 'vitest'
import cases from '../../../backend/tests/fixtures/assistance-v1-contract.json' with { type: 'json' }
import { decodeAssistanceRequest, decodeAssistanceResponse, privateAssistancePath, createPrivateTabScope } from './contracts.ts'

describe('shared private v1 wire schema', () => {
  for (const {name,value} of cases.valid_requests) it('accepts request '+name, () => {
    expect(decodeAssistanceRequest(value)).toEqual(value)
  })
  for (const {name,value} of cases.invalid_requests) it('rejects request '+name, () => {
    expect(() => decodeAssistanceRequest(value)).toThrow('Invalid private assistance request.')
  })
  for (const {name,value} of cases.valid_responses) it('accepts response '+name, () => {
    expect(decodeAssistanceResponse(value)).toEqual(value)
  })
  for (const {name,value} of cases.invalid_responses) it('rejects response '+name, () => {
    expect(() => decodeAssistanceResponse(value)).toThrow('Invalid private assistance response.')
  })
  it('accepts a lossless 2000-character S2 reading but does not widen plotted or exact claim strings', () => {
    const fixture=structuredClone(cases.valid_responses.find(c=>c.name.startsWith('exact_checked'))!.value)
    const reading=(fixture.outcome as {reading:{expressions:string[]}}).reading
    reading.expressions=[' '.repeat(1997)+'1+2']
    expect(decodeAssistanceResponse(fixture)).toEqual(fixture)
    reading.expressions=[' '.repeat(1998)+'1+2']
    expect(()=>decodeAssistanceResponse(fixture)).toThrow()
    reading.expressions=['1+2']
    const claim=(fixture.outcome as { claims: Array<{roots:Array<{value:string}>}> }).claims[0]
    claim.roots[0].value='1'.repeat(513)
    expect(()=>decodeAssistanceResponse(fixture)).toThrow()
  })
  it('uses the existing room only in the URL and a separate random in-memory scope per tab', () => {
    expect(privateAssistancePath('MATH-TEST', 'status')).toBe('/rooms/MATH-TEST/assistance/v1/status')
    const a=createPrivateTabScope(), b=createPrivateTabScope()
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(b).not.toBe(a)
    expect(() => privateAssistancePath('room/a', 'cancel')).toThrow()
    expect(() => privateAssistancePath('MATH-TEST','unknown' as never)).toThrow()
  })
  it('rejects non-finite numbers, excessive total serialized bodies and invalid datetime', () => {
    const value=structuredClone(cases.valid_requests.find(c=>c.name==='image_crop')!.value)
    Object.assign(value.source, {crop:{x:NaN,y:0,width:0.5,height:0.5}})
    expect(()=>decodeAssistanceRequest(value)).toThrow()
    const exact=structuredClone(cases.valid_responses.find(c=>c.name.startsWith('exact_checked'))!.value)
    expect(()=>decodeAssistanceResponse({...exact,expires_at:'not-a-time'})).toThrow()
    expect(()=>decodeAssistanceRequest({...cases.valid_requests[0].value,source:{kind:'typed',origin:'synthetic',source_version:1,text:'a'.repeat(40000)}})).toThrow()
  })
})
