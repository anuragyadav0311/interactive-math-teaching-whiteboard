import { expect,it,vi } from 'vitest'
import { PrivateWorkspaceJobs, type WorkspaceTransport } from './workspaceJob.ts'
import type { DraftSnapshot, InterpretRequest, StatusRequest } from './contracts.ts'
const request:InterpretRequest={schema_version:1,kind:'interpret',request_id:'synthetic_request_1',tab_scope:'a'.repeat(64),input_revision:1,source:{kind:'typed',origin:'teacher_authored',source_version:1,text:'x=1'},operation:'solve',variables:['x'],domain:{kind:'reals'},assumptions:[],units:[]}
const ready:DraftSnapshot={schema_version:1,request_id:request.request_id,job_id:'synthetic_job_1',input_revision:1,source_kind:'typed',source_version:1,operation:'solve',created_at:new Date(Date.now()-1000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),outcome:{status:'reading_ready',reading:{operation:'solve',variables:['x'],domain:{kind:'reals'},assumptions:[],units:[],expressions:['x=1'],uncertain_spans:[]}}}
const fake=()=>({
  interpret:vi.fn(async()=>ready),verify:vi.fn(async()=>ready),preview:vi.fn(async()=>ready),
  draft:vi.fn(async(re:StatusRequest)=>({...ready,request_id:re.request_id,job_id:re.job_id,outcome:re.kind==='status'?ready.outcome:{status:'cancelled'}} as DraftSnapshot)),
})
it('polls only same-tab matching pending receipts and retires known refs',async()=>{
  const transport=fake()
  transport.interpret.mockResolvedValueOnce({...ready,outcome:{status:'pending'}})
  const jobs=new PrivateWorkspaceJobs(request.tab_scope,()=>true,transport as WorkspaceTransport,()=>Promise.resolve())
  expect(await jobs.run(request,()=>true)).toEqual(ready)
  expect(transport.draft).toHaveBeenCalledWith(expect.objectContaining({kind:'status',tab_scope:request.tab_scope,job_id:ready.job_id}),expect.any(AbortSignal))
  jobs.retire()
  expect(transport.draft).toHaveBeenCalledWith(expect.objectContaining({kind:'cancel',job_id:ready.job_id}),undefined)
})
it('discards late initial receipt on edit and cancels its exact job without touching new request',async()=>{
  const transport=fake();let release!:(r:DraftSnapshot)=>void
  transport.interpret.mockImplementationOnce(()=>new Promise<DraftSnapshot>(r=>{release=r}))
  const jobs=new PrivateWorkspaceJobs(request.tab_scope,()=>true,transport as WorkspaceTransport)
  const old=jobs.run(request,()=>true)
  jobs.retire()
  const successor={...request,request_id:'synthetic_request_2',input_revision:2,source:{...request.source,source_version:2}}
  transport.interpret.mockResolvedValueOnce({...ready,request_id:successor.request_id,input_revision:2,source_version:2,job_id:'synthetic_job_2'})
  expect(await jobs.run(successor,()=>true)).toMatchObject({job_id:'synthetic_job_2'})
  release(ready);expect(await old).toBeNull()
  expect(transport.draft).toHaveBeenCalledWith(expect.objectContaining({kind:'cancel',job_id:ready.job_id}),undefined)
  expect(transport.draft).not.toHaveBeenCalledWith(expect.objectContaining({kind:'cancel',job_id:'synthetic_job_2'}),undefined)
})
it('cannot attach or cancel under a replacement login',async()=>{
  const transport=fake();let current=true,release!:(r:DraftSnapshot)=>void
  transport.interpret.mockImplementationOnce(()=>new Promise<DraftSnapshot>(r=>{release=r}))
  const jobs=new PrivateWorkspaceJobs(request.tab_scope,()=>current,transport as WorkspaceTransport)
  const old=jobs.run(request,()=>true);current=false;release(ready)
  expect(await old).toBeNull();jobs.retire()
  expect(transport.draft).not.toHaveBeenCalled()
})
it('rejects stale source, mismatched, expired and wrong operation status',async()=>{
  const transport=fake();let sourceCurrent=true
  const jobs=new PrivateWorkspaceJobs(request.tab_scope,()=>true,transport as WorkspaceTransport,()=>Promise.resolve())
  transport.interpret.mockImplementationOnce(async()=>{sourceCurrent=false;return ready})
  expect(await jobs.run(request,()=>sourceCurrent)).toBeNull()
  transport.interpret.mockResolvedValueOnce({...ready,outcome:{status:'pending'}})
  transport.draft.mockResolvedValueOnce({...ready,operation:'evaluate'})
  await expect(jobs.run(request,()=>true)).rejects.toThrow('does not match')
  transport.interpret.mockResolvedValueOnce({...ready,expires_at:new Date(Date.now()-100).toISOString()})
  await expect(jobs.run(request,()=>true)).rejects.toThrow('expired')
})
it('late original recheck response cannot replace a newer request or cancel its authority',async()=>{
  const prior={request_id:ready.request_id,job_id:ready.job_id,input_revision:1}
  const req={...request,kind:'recheck' as const,request_id:'synthetic_recheck_1',input_revision:2,target:prior,reason:'calculation' as const}
  const oldSnap:DraftSnapshot={...ready,request_id:req.request_id,input_revision:2,job_id:'synthetic_recheck_job1',revision:{previous:prior,reason:'calculation',disposition:'ambiguous',method:'none',detail:'no_independent_method'},outcome:{status:'unresolved',reason:'unsupported_set'}}
  let release!:(r:DraftSnapshot)=>void
  const transport={...fake(),recheck:vi.fn(()=>new Promise<DraftSnapshot>(r=>{release=r}))}
  const jobs=new PrivateWorkspaceJobs(request.tab_scope,()=>true,transport as WorkspaceTransport)
  const old=jobs.run(req,()=>true)
  jobs.retire()
  const newer={...request,request_id:'synthetic_request_3',input_revision:3,source:{...request.source,source_version:3}}
  transport.interpret.mockResolvedValueOnce({...ready,request_id:newer.request_id,input_revision:3,source_version:3,job_id:'synthetic_job_3'})
  expect(await jobs.run(newer,()=>true)).toMatchObject({job_id:'synthetic_job_3'})
  release(oldSnap);expect(await old).toBeNull()
  expect(transport.draft).toHaveBeenCalledWith(expect.objectContaining({kind:'cancel',job_id:oldSnap.job_id}),undefined)
  expect(transport.draft).not.toHaveBeenCalledWith(expect.objectContaining({kind:'cancel',job_id:'synthetic_job_3'}),undefined)
})
