import { expect, it, vi } from 'vitest'
import { apiRequest } from '../services/api.ts'
import { privateDraftRequest, privateInterpretRequest, privateVerifyRequest } from './client.ts'
import type { StatusRequest, DraftSnapshot, InterpretRequest, VerifyRequest } from './contracts.ts'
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

it('S3 verify requires explicit confirmed reading and never dispatches on malformed input',async()=>{
  const req:VerifyRequest={schema_version:1,kind:'verify',request_id:request.request_id,
    tab_scope:request.tab_scope,input_revision:1,source:{kind:'typed',origin:'synthetic',source_version:1,text:'x^2-5*x+6=0'},
    operation:'solve',variables:['x'],domain:{kind:'reals'},assumptions:[],units:[],
    target:{request_id:'parent_fixture_1234',job_id:'parent_job_fixture',input_revision:1},
    confirmed_reading:{operation:'solve',variables:['x'],domain:{kind:'reals'},assumptions:[],units:[],
      expressions:['x^2-5*x+6=0'],uncertain_spans:[]}}
  vi.mocked(apiRequest).mockResolvedValueOnce(output)
  expect(await privateVerifyRequest('MATH-TEST',req)).toEqual(output)
  expect(apiRequest).toHaveBeenLastCalledWith('/rooms/MATH-TEST/assistance/v1/verify',
    {method:'POST',body:JSON.stringify(req),cache:'no-store',signal:undefined})
  vi.mocked(apiRequest).mockResolvedValueOnce({...output,input_revision:2})
  await expect(privateVerifyRequest('MATH-TEST',req)).rejects.toThrow('does not match')
  const before=vi.mocked(apiRequest).mock.calls.length
  await expect(privateVerifyRequest('MATH-TEST',{...req,confirmed_reading:undefined} as never)).rejects.toThrow()
  expect(vi.mocked(apiRequest).mock.calls.length).toBe(before)
})

it('discovers only exact private capability fields, no body or draft data, fails closed',async()=>{
  const {privateCapabilities}=await import('./client.ts')
  const good={schema_version:1,exact:true,checked:true,plot:false,language:false}
  vi.mocked(apiRequest).mockResolvedValueOnce(good)
  expect(await privateCapabilities('MATH-TEST')).toEqual(good)
  expect(apiRequest).toHaveBeenLastCalledWith('/rooms/MATH-TEST/assistance/v1/capabilities',{method:'GET',cache:'no-store',signal:undefined})
  for(const invalid of [{...good,language:true},{...good,model:'private'}, {...good,exact:false}, {...good,schema_version:2}]){
    vi.mocked(apiRequest).mockResolvedValueOnce(invalid)
    await expect(privateCapabilities('MATH-TEST')).rejects.toThrow('unavailable')
  }
})


it('keeps provider declarations redacted and disconnected; refuses extra or active claims',async()=>{
  const {privateCapabilities}=await import('./client.ts')
  const good={schema_version:1,exact:true,checked:true,plot:false,language:false}
  const declaration={state:'not_connected',configuration:'declared',operator_mode:'local',declared_modes:['hosted','local'],approved_modes:['local']}
  vi.mocked(apiRequest).mockResolvedValueOnce({...good,provider:declaration})
  expect(await privateCapabilities('MATH-TEST')).toEqual({...good,provider:declaration})
  for(const invalid of [
    {...declaration,endpoint:'https://private.example/v1'}, {...declaration,secret_ref:'INTERNAL_KEY'}, {...declaration,model:'model'},
    {...declaration,state:'connected'}, {...declaration,operator_mode:'hosted'}, {...declaration,approved_modes:['local','local']},
    {...declaration,declared_modes:['hosted']}, {...declaration,configuration:'invalid'}, {...declaration,approved_modes:['unknown']},
  ]){
    vi.mocked(apiRequest).mockResolvedValueOnce({...good,provider:invalid})
    await expect(privateCapabilities('MATH-TEST')).rejects.toThrow('unavailable')
  }
  const invalidConfig={state:'not_connected',configuration:'invalid',operator_mode:'disabled',declared_modes:[],approved_modes:[]}
  vi.mocked(apiRequest).mockResolvedValueOnce({...good,provider:invalidConfig})
  expect(await privateCapabilities('MATH-TEST')).toEqual({...good,provider:invalidConfig})
})

it('local teacher companion capability must be exact opt-in with an enabled visual source',async()=>{
  const {privateCapabilities}=await import('./client.ts')
  const good={schema_version:1,exact:true,checked:true,plot:false,language:false,image:true,local_companion:true}
  vi.mocked(apiRequest).mockResolvedValueOnce(good)
  expect(await privateCapabilities('MATH-TEST')).toEqual(good)
  for(const invalid of [{...good,image:undefined},{...good,local_companion:false},{...good,local_companion:'true'},{...good,local_companion:{url:'http://127.0.0.1:17643'}},{...good,exact:false}]){
    vi.mocked(apiRequest).mockResolvedValueOnce(invalid)
    await expect(privateCapabilities('MATH-TEST')).rejects.toThrow('unavailable')
  }
})
