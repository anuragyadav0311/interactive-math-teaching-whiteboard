import { expect, it, vi } from 'vitest'
import { apiRequest } from '../services/api.ts'
import { privateDraftRequest } from './client.ts'
import type { StatusRequest, DraftSnapshot } from './contracts.ts'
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
