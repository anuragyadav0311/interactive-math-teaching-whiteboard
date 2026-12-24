/** Explicit private transport. S2 typed preparation is opt-in server-side.
 * Nothing invokes this from the ordinary board; verified calculation and placement remain later.
 */
import { apiRequest } from '../services/api.ts'
import { decodeAssistanceRequest, decodeAssistanceResponse, privateAssistancePath } from './contracts.ts'
import type { StatusRequest, CancelRequest, DraftSnapshot, InterpretRequest } from './contracts.ts'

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
