/** Explicit private transport. S2 typed preparation and S3 checked algebra are opt-in server-side.
 * Nothing invokes this from the ordinary board; graph placement and additional sources remain later.
 */
import { apiRequest } from '../services/api.ts'
import { decodeHostedReaders,decodeSameHostReaders,type HostedReader,type SameHostReader } from './hostedVisual.ts'
import { decodeAssistanceRequest, decodeAssistanceResponse, decodePlacementReview, decodePlacementReceipt, privateAssistancePath } from './contracts.ts'
import type { StatusRequest, CancelRequest, DraftSnapshot, InterpretRequest, VerifyRequest, PreviewRequest, RecheckRequest, PlacementPreviewRequest, PlacementRequest, PlacementDiscardRequest, PlacementReview, PlacementReceipt } from './contracts.ts'

export async function privateDraftRequest(
  roomId: string,
  request: StatusRequest | CancelRequest,
  signal?: AbortSignal,
): Promise<DraftSnapshot> {
  const checked = decodeAssistanceRequest(request)
  if (checked.kind !== 'status' && checked.kind !== 'cancel') throw new Error('Private action is unavailable.')
  const result = decodeAssistanceResponse(await apiRequest<unknown>(
    privateAssistancePath(roomId, checked.kind), {
      method: 'POST', body: JSON.stringify(checked), cache: 'no-store', signal,
    },
  ))
  if (result.request_id !== checked.request_id || result.job_id !== checked.job_id ||
      result.input_revision !== checked.input_revision) {
    throw new Error('Private draft response does not match the request.')
  }
  return result
}


export async function privateInterpretRequest(
  roomId: string,
  request: InterpretRequest,
  signal?: AbortSignal,
): Promise<DraftSnapshot> {
  const checked = decodeAssistanceRequest(request)
  if (checked.kind !== 'interpret' || checked.source.kind !== 'typed') throw new Error('Private action is unavailable.')
  const result = decodeAssistanceResponse(await apiRequest<unknown>(
    privateAssistancePath(roomId, 'interpret'), {
      method: 'POST', body: JSON.stringify(checked), cache: 'no-store', signal,
    },
  ))
  if (result.request_id !== checked.request_id || result.input_revision !== checked.input_revision ||
      result.source_kind !== checked.source.kind || result.source_version !== checked.source.source_version ||
      result.operation !== checked.operation) {
    throw new Error('Private draft response does not match the request.')
  }
  return result
}

/** S3 explicit teacher-confirmed verification; no automatic caller. */
export async function privateVerifyRequest(roomId:string, request:VerifyRequest, signal?:AbortSignal):Promise<DraftSnapshot> {
  const checked=decodeAssistanceRequest(request)
  if(checked.kind!=='verify'||checked.source.kind!=='typed')throw new Error('Private action is unavailable.')
  const result=decodeAssistanceResponse(await apiRequest<unknown>(privateAssistancePath(roomId,'verify'),{
    method:'POST',body:JSON.stringify(checked),cache:'no-store',signal,
  }))
  if(result.request_id!==checked.request_id||result.input_revision!==checked.input_revision||
     result.source_kind!==checked.source.kind||result.source_version!==checked.source.source_version||
     result.operation!==checked.operation)throw new Error('Private draft response does not match the request.')
  return result
}


/** Explicit S4 private preview; no classroom board-store or persistence call. */
export async function privatePreviewRequest(roomId:string,request:PreviewRequest,signal?:AbortSignal):Promise<DraftSnapshot> {
  const checked=decodeAssistanceRequest(request)
  if(checked.kind!=='preview'||checked.source.kind!=='typed')throw new Error('Private action is unavailable.')
  const result=decodeAssistanceResponse(await apiRequest<unknown>(privateAssistancePath(roomId,'preview'),{
    method:'POST',body:JSON.stringify(checked),cache:'no-store',signal,
  }))
  if(result.request_id!==checked.request_id||result.input_revision!==checked.input_revision||
     result.source_kind!==checked.source.kind||result.source_version!==checked.source.source_version||
     result.operation!==checked.operation)throw new Error('Private draft response does not match the request.')
  return result
}


/** Explicit recheck of one previous same-tab draft. No client-supplied claims. */
export async function privateRecheckRequest(roomId:string,request:RecheckRequest,signal?:AbortSignal):Promise<DraftSnapshot>{
  const checked=decodeAssistanceRequest(request)
  if(checked.kind!=='recheck'||checked.source.kind!=='typed')throw new Error('Private action is unavailable.')
  const result=decodeAssistanceResponse(await apiRequest<unknown>(privateAssistancePath(roomId,'recheck'),{
    method:'POST',body:JSON.stringify(checked),cache:'no-store',signal,
  }))
  const previous=result.revision?.previous
  if(result.request_id!==checked.request_id||result.input_revision!==checked.input_revision||result.source_kind!==checked.source.kind||
    result.source_version!==checked.source.source_version||result.operation!==checked.operation||result.revision?.reason!==checked.reason||
    !previous||previous.request_id!==checked.target.request_id||previous.job_id!==checked.target.job_id||previous.input_revision!==checked.target.input_revision)throw new Error('Private revision response does not match the request.')
  return result
}

export interface ProviderDeclarationStatus {
  state:'not_connected'
  configuration:'declared'|'invalid'
  operator_mode:'disabled'|'hosted'|'local'
  declared_modes:('hosted'|'local')[]
  approved_modes:('hosted'|'local')[]
}
function isProviderDeclarationStatus(value:unknown):value is ProviderDeclarationStatus {
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const p=value as Record<string,unknown>,keys=['state','configuration','operator_mode','declared_modes','approved_modes']
  const modes=(list:unknown):list is ('hosted'|'local')[]=>Array.isArray(list)&&list.length<=2&&list.every(x=>x==='hosted'||x==='local')&&new Set(list).size===list.length
  const declared=p.declared_modes,approved=p.approved_modes
  if(Object.keys(p).length!==keys.length||keys.some(k=>!Object.hasOwn(p,k))||p.state!=='not_connected'||(p.configuration!=='declared'&&p.configuration!=='invalid')||
     !modes(declared)||!modes(approved)||!approved.every(m=>declared.includes(m)))return false
  if(p.configuration==='invalid')return p.operator_mode==='disabled'&&declared.length===0&&approved.length===0
  return p.operator_mode==='disabled'||((p.operator_mode==='hosted'||p.operator_mode==='local')&&approved.includes(p.operator_mode))
}
export interface PrivateCapabilities {
  schema_version:1
  exact:boolean
  checked:boolean
  plot:boolean
  language:false
  word_problem?:true
  provider?:ProviderDeclarationStatus
  recheck?:true
  place?:true
  image?:true
  ink?:true
  tidy?:true
  local_companion?:true
  hosted_readers?:HostedReader[]
  same_host_readers?:SameHostReader[]
}
export async function privateCapabilities(roomId:string,signal?:AbortSignal):Promise<PrivateCapabilities>{
  const value=await apiRequest<unknown>(privateAssistancePath(roomId,'capabilities'),{method:'GET',cache:'no-store',signal})
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Private assistance unavailable.')
  const v=value as Record<string,unknown>
  if(Object.keys(v).some(k=>!['checked','exact','language','plot','schema_version','recheck','place','image','ink','tidy','provider','local_companion','hosted_readers','same_host_readers','word_problem'].includes(k))||v.schema_version!==1||
    typeof v.exact!=='boolean'||typeof v.checked!=='boolean'||typeof v.plot!=='boolean'||v.language!==false||Object.hasOwn(v,'provider')&&!isProviderDeclarationStatus(v.provider)||
    !v.exact&&(v.checked||v.plot||v.recheck||v.place||v.image||v.ink||v.tidy||v.local_companion||v.word_problem||v.hosted_readers||v.same_host_readers)||Object.hasOwn(v,'recheck')&&v.recheck!==true||Object.hasOwn(v,'place')&&v.place!==true||Object.hasOwn(v,'image')&&v.image!==true||Object.hasOwn(v,'ink')&&v.ink!==true||Object.hasOwn(v,'tidy')&&(v.tidy!==true||v.ink!==true||v.place!==true)||Object.hasOwn(v,'word_problem')&&v.word_problem!==true||Object.hasOwn(v,'local_companion')&&(v.local_companion!==true||!(v.image===true||v.ink===true||v.word_problem===true)))throw new Error('Private assistance unavailable.')
  if(Object.hasOwn(v,'hosted_readers')){const readers=decodeHostedReaders(v.hosted_readers);if(readers.some(r=>r.sources.some(s=>v[s]!==true)))throw new Error('Private assistance unavailable.')}
  if(Object.hasOwn(v,'same_host_readers')){const readers=decodeSameHostReaders(v.same_host_readers);if(readers.some(r=>r.sources.some(s=>v[s]!==true)))throw new Error('Private assistance unavailable.')}
  return v as unknown as PrivateCapabilities
}


const sameRef=(a:PlacementReview['target'],b:PlacementReview['target'])=>a.job_id===b.job_id&&a.request_id===b.request_id&&a.input_revision===b.input_revision
export async function privatePlacementPreview(room:string,request:PlacementPreviewRequest):Promise<PlacementReview>{
  const checked=decodeAssistanceRequest(request)
  if(checked.kind!=='placement_preview')throw new Error('Public placement unavailable.')
  const result=decodePlacementReview(await apiRequest<unknown>(privateAssistancePath(room,checked.kind),{method:'POST',body:JSON.stringify(checked),cache:'no-store'}))
  if(result.request_id!==checked.request_id||!sameRef(result.target,checked.target)||result.projection!==checked.projection.kind||Date.parse(result.expires_at)<=Date.now())throw new Error('Public preview does not match the request.')
  return result
}
export async function privatePlacementCommit(room:string,request:PlacementRequest|PlacementDiscardRequest,review:PlacementReview):Promise<PlacementReceipt>{
  const checked=decodeAssistanceRequest(request)
  if(checked.kind!=='place'&&checked.kind!=='placement_discard')throw new Error('Public placement unavailable.')
  const receipt=decodePlacementReceipt(await apiRequest<unknown>(privateAssistancePath(room,checked.kind),{method:'POST',body:JSON.stringify(checked),cache:'no-store'}))
  if(receipt.request_id!==review.request_id||receipt.ticket_id!==review.ticket_id||receipt.operation_id!==review.operation_id||receipt.layer!==review.items[0].kind||
    (checked.kind==='placement_discard')!==(receipt.status==='discarded')||
    checked.kind==='place'&&JSON.stringify(receipt.object_ids)!==JSON.stringify(review.items.map(i=>i.object_id)))throw new Error('Public receipt does not match the request.')
  return receipt
}
