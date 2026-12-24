import type { BinaryFileData } from '@excalidraw/excalidraw/types'
import {
  API_BASE_URL,
  LONG_REQUEST_TIMEOUT_MS,
  apiRequest,
} from './api.ts'
import { getSessionAbortSignal, getSessionSnapshot, isSessionCurrent } from './session.ts'

/**
 * Lesson image files.
 *
 * The board references images by `fileId`; the bytes are stored once per lesson
 * instead of riding along in every autosave payload. Uploads and downloads are
 * authorized by the room: admitted readers may fetch, and current board
 * writers may stage bytes. The lesson manifest remains owner-only.
 */

/** Mirrors the server's per-file ceiling so the client fails fast. */
export const LESSON_FILE_MAX_BYTES = 2 * 1024 * 1024
export type LessonFileFailure = 'missing' | 'denied' | 'unavailable' | 'cancelled'

export async function uploadLessonFile(
  roomCode: string,
  fileId: string,
  dataUrl: string,
): Promise<void> {
  await apiRequest(`/rooms/${encodeURIComponent(roomCode)}/lesson/files`, {
    method: 'POST',
    body: JSON.stringify({ file_id: fileId, data_url: dataUrl }),
    timeoutMs: LONG_REQUEST_TIMEOUT_MS,
  })
}

function blobToDataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const cleanup = () => signal.removeEventListener('abort', cancel)
    const fail = () => { cleanup(); reject(new Error('Could not read the stored image.')) }
    const cancel = () => {
      cleanup()
      if (reader.readyState === FileReader.LOADING) reader.abort()
      reject(new Error('The image read was cancelled.'))
    }
    if (signal.aborted) { cancel(); return }
    signal.addEventListener('abort', cancel, { once: true })
    reader.onload = () => { cleanup(); resolve(String(reader.result)) }
    reader.onerror = fail
    reader.onabort = fail
    try { reader.readAsDataURL(blob) } catch (error) { cleanup(); reject(error) }
  })
}

/**
 * Fetch one stored file as an Excalidraw `BinaryFileData`.
 *
 * Returns null for anything that is not a usable file (missing, not the owner,
 * network failure) so a restore can continue with a placeholder instead of
 * failing the whole lesson.
 */
export async function fetchLessonFile(
  roomCode: string,
  fileId: string,
  signal?: AbortSignal,
  onFailure?: (reason: LessonFileFailure) => void,
): Promise<BinaryFileData | null> {
  const session = getSessionSnapshot()
  const token = session.token
  const controller = new AbortController()
  const activeSession = getSessionAbortSignal(session.generation)
  const cancel = () => controller.abort()
  const signals = [activeSession, signal].filter((item): item is AbortSignal => Boolean(item))
  for (const item of signals) {
    if (item.aborted) cancel()
    else item.addEventListener('abort', cancel, { once: true })
  }
  const timer = setTimeout(cancel, LONG_REQUEST_TIMEOUT_MS)
  try {
    if (controller.signal.aborted) return null
    const response = await fetch(
      `${API_BASE_URL}/rooms/${encodeURIComponent(roomCode)}/lesson/files/${encodeURIComponent(
        fileId,
      )}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: controller.signal },
    )
    if (!response.ok) {
      onFailure?.(response.status === 404 ? 'missing'
        : [401, 403, 409, 410].includes(response.status) ? 'denied' : 'unavailable')
      return null
    }
    const blob = await response.blob()
    if (controller.signal.aborted || !isSessionCurrent(session.generation)) return null
    const dataURL = await blobToDataUrl(blob, controller.signal)
    if (controller.signal.aborted || !isSessionCurrent(session.generation)) return null
    return {
      id: fileId as BinaryFileData['id'],
      dataURL: dataURL as BinaryFileData['dataURL'],
      mimeType: (blob.type || 'image/png') as BinaryFileData['mimeType'],
      created: Date.now(),
    }
  } catch {
    onFailure?.(controller.signal.aborted ? 'cancelled' : 'unavailable')
    return null
  } finally {
    clearTimeout(timer)
    for (const item of signals) item.removeEventListener('abort', cancel)
  }
}

/** Image `fileId`s referenced by a scene, in the order they appear. */
export function imageFileIds(elements: readonly { type?: string; fileId?: unknown }[]): string[] {
  const ids: string[] = []
  for (const element of elements) {
    if (element.type !== 'image') continue
    const fileId = element.fileId
    if (typeof fileId === 'string' && fileId && !ids.includes(fileId)) ids.push(fileId)
  }
  return ids
}
