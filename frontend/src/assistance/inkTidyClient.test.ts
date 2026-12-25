import { createHash } from 'node:crypto'
import type { ExcalidrawFreeDrawElement } from '@excalidraw/excalidraw/element/types'
import { expect,it,vi } from 'vitest'
import { apiRequest } from '../services/api.ts'
import { applyInkSmooth,previewInkSmooth,type SmoothRequest } from './inkTidyClient.ts'
import { inkSignature } from './inkTidySource.ts'
vi.mock('../services/api.ts',()=>({apiRequest:vi.fn()}))
const sha=(v:string)=>createHash('sha256').update(v).digest('hex')
const source={id:'source-pen',type:'freedraw',x:11.5,y:22,width:80,height:11,angle:.42,strokeColor:'#112233',backgroundColor:'transparent',fillStyle:'solid',strokeWidth:2,strokeStyle:'solid',roughness:0,opacity:100,groupIds:['old-group'],frameId:null,roundness:null,seed:123,version:9,versionNonce:19,isDeleted:false,boundElements:null,updated:1700000000000,link:null,locked:false,index:'a0',points:[[0,0],[10,10],[20,9],[30,11],[40,9]],pressures:[.4,.4,.95,.4,.4],simulatePressure:false,lastCommittedPoint:null} as unknown as ExcalidrawFreeDrawElement
const request:SmoothRequest={schema_version:1,kind:'smooth_preview',request_id:'synthetic_request_123',tab_scope:'a'.repeat(64),sources:[{object_id:source.id,object_version:9,object_version_nonce:19,source_digest:sha(inkSignature(source))}],strength:100,proposal_digest:'b'.repeat(64),board_revision:3,confirmed:true}
const dest='synthetic_copy_id_123',group='synthetic_group_id_123',nonce=298,updated=1700000000123
const row={...source,id:dest,x:source.x+100,y:source.y+30,groupIds:[group],version:1,versionNonce:nonce,updated,index:undefined}
const digest=sha(inkSignature(row)),publicDigest=sha(JSON.stringify([[dest,digest]]))
const review={kind:'smooth_preview',request_id:request.request_id,ticket_id:'synthetic_ticket_123',operation_id:'synthetic_operation_123',public_digest:publicDigest,expires_at:new Date(Date.now()+60_000).toISOString(),translation:[100,30],copies:[{source_id:source.id,id:dest,x:row.x,y:row.y,groups:[group],nonce,updated,digest}]}
it('verifies translated exact binary source geometry in a compact public manifest and uses a separate ordinary copy ticket',async()=>{
  vi.mocked(apiRequest).mockResolvedValueOnce(review)
  const result=await previewInkSmooth('MATH-TEST',request,[source]);expect(result.rows).toHaveLength(1);expect(inkSignature(result.rows[0])).toBe(inkSignature(row))
  expect(apiRequest).toHaveBeenLastCalledWith('/rooms/MATH-TEST/assistance/v1/ink_tidy',{method:'POST',body:JSON.stringify(request),cache:'no-store',signal:undefined})
  vi.mocked(apiRequest).mockResolvedValueOnce({kind:'applied',request_id:request.request_id,operation_id:review.operation_id,mode:'smooth_copy',status:'accepted_live',object_ids:[dest],accepted_revision:4,duplicate:false})
  expect((await applyInkSmooth('MATH-TEST',request.tab_scope,result)).object_ids).toEqual([dest])
  expect(JSON.parse(vi.mocked(apiRequest).mock.calls.at(-1)![1]!.body as string).kind).toBe('smooth_copy_apply')
})
it('rejects mismatched source, destination, group, digest or hidden payload from copy review without issuing a write',async()=>{
  for(const patch of [{id:source.id},{groups:[source.groupIds[0]]},{source_id:'wrong-source'},{x:row.x+1},{digest:'c'.repeat(64)},{payload:'unknown extra field'}]){
    vi.mocked(apiRequest).mockResolvedValueOnce({...review,copies:[{...review.copies[0],...patch}]})
    await expect(previewInkSmooth('MATH-TEST',request,[source])).rejects.toThrow('not verified')
  }
  vi.mocked(apiRequest).mockResolvedValueOnce({...review,public_digest:'c'.repeat(64)})
  await expect(previewInkSmooth('MATH-TEST',request,[source])).rejects.toThrow('not verified')
  expect(vi.mocked(apiRequest).mock.calls.slice(-7).every(c=>JSON.parse(c[1]!.body as string).kind==='smooth_preview')).toBe(true)
})
