/** Explicit private transport. S2 typed preparation and S3 checked algebra are opt-in server-side.
 * Nothing invokes this from the ordinary board; graph placement and additional sources remain later.
 */
import { apiRequest } from '../services/api.ts'
import { decodeAssistanceRequest, decodeAssistanceResponse, privateAssistancePath } from './contracts.ts'
import type { StatusRequest, CancelRequest, DraftSnapshot, InterpretRequest, VerifyRequest, PreviewRequest, RecheckRequest } from './contracts.ts'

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

export interface PrivateCapabilities {
  schema_version:1
  exact:boolean
  checked:boolean
  plot:boolean
  language:false
  recheck?:true
}
export async function privateCapabilities(roomId:string,signal?:AbortSignal):Promise<PrivateCapabilities>{
  const value=await apiRequest<unknown>(privateAssistancePath(roomId,'capabilities'),{method:'GET',cache:'no-store',signal})
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Private assistance unavailable.')
  const v=value as Record<string,unknown>
  const keys=Object.keys(v).sort().join(',')
  if(!['checked,exact,language,plot,schema_version','checked,exact,language,plot,recheck,schema_version'].includes(keys)||v.schema_version!==1||
    typeof v.exact!=='boolean'||typeof v.checked!=='boolean'||typeof v.plot!=='boolean'||v.language!==false||
    !v.exact&&(v.checked||v.plot||v.recheck)||Object.hasOwn(v,'recheck')&&v.recheck!==true)throw new Error('Private assistance unavailable.')
  return v as unknown as PrivateCapabilities
}
