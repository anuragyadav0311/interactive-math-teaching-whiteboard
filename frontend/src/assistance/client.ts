/** Explicit private transport for the only connected S1 actions.
 * Compute and placement contracts exist but have no client action yet.
 */
import { apiRequest } from '../services/api.ts'
import { decodeAssistanceRequest, decodeAssistanceResponse, privateAssistancePath } from './contracts.ts'
import type { StatusRequest, CancelRequest, DraftSnapshot } from './contracts.ts'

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
