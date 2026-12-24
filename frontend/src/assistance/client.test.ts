import { expect, it, vi } from 'vitest'
import { apiRequest } from '../services/api.ts'
import { privateDraftRequest, privateInterpretRequest } from './client.ts'
import type { StatusRequest, DraftSnapshot, InterpretRequest } from './contracts.ts'
vi.mock('../services/api.ts', () => ({apiRequest:vi.fn()}))
const request: StatusRequest = {schema_version:1,kind:'status',request_id:'request_fixture_1234',
  job_id:'job_fixture_123456',input_revision:1,tab_scope:'a'.repeat(64)}
const output: DraftSnapshot = {schema_version:1,request_id:request.request_id,job_id:request.job_id,
  input_revision:1,source_kind:'typed',source_version:1,operation:'solve',created_at:'2026-12-23T23:45:00Z',expires_at:'2026-12-24T00:00:00Z',outcome:{status:'pending'}}
it('uses existing authenticated request handling with body-only private IDs and no caching',async()=>{
  vi.mocked(apiRequest).mockResolvedValueOnce(output)
  const signal = new AbortController().signal
  expect(await privateDraftRequest('MATH-TEST',request,signal)).toEqual(output)
  expect(apiRequest).toHaveBeenLastCalledWith('/rooms/MATH-TEST/assistance/v1/status',
    {method:'POST',body:JSON.stringify(request),cache:'no-store',signal})
})
it('refuses mismatched response identity and unsupported compute actions without client dispatch',async()=>{
  vi.mocked(apiRequest).mockResolvedValueOnce({...output,job_id:'other_fixture_1234'})
  await expect(privateDraftRequest('MATH-TEST',request)).rejects.toThrow('does not match')
  const calls=vi.mocked(apiRequest).mock.calls.length
  await expect(privateDraftRequest('MATH-TEST',{...request,kind:'interpret'} as never)).rejects.toThrow()
  expect(apiRequest).toHaveBeenCalledTimes(calls)
})


it('typed S2 transport retains the exact source and checks reply identity without auto-dispatch',async()=>{
  const req:InterpretRequest={schema_version:1,kind:'interpret',request_id:request.request_id,
    tab_scope:request.tab_scope,input_revision:1,source:{kind:'typed',origin:'synthetic',source_version:1,text:'0.10000000000000000001+0.2'},
    operation:'evaluate',variables:[],domain:{kind:'reals'},assumptions:[],units:[]}
  const response:DraftSnapshot={...output,operation:'evaluate'}
  const signal=new AbortController().signal
  vi.mocked(apiRequest).mockResolvedValueOnce(response)
  expect(await privateInterpretRequest('MATH-TEST',req,signal)).toEqual(response)
  expect(apiRequest).toHaveBeenLastCalledWith('/rooms/MATH-TEST/assistance/v1/interpret',
    {method:'POST',body:JSON.stringify(req),cache:'no-store',signal})
  vi.mocked(apiRequest).mockResolvedValueOnce({...response,source_version:2})
  await expect(privateInterpretRequest('MATH-TEST',req)).rejects.toThrow('does not match')
})
