import type { HandRequest } from '../services/websocket.ts'

/**
 * Helpers for the hand-raise queue.
 *
 * The queue arrives over the socket, so it is untrusted input: it is parsed
 * defensively here rather than being rendered straight from the payload. A
 * malformed entry is dropped instead of producing a broken roster row.
 */

export function parseHandRequests(raw: unknown): HandRequest[] {
  if (!Array.isArray(raw)) return []

  const seen = new Set<string>()
  const parsed: HandRequest[] = []

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const userId = record.userId
    if (typeof userId !== 'string' || userId.length === 0) continue
    // One entry per student, even if the server ever sent a duplicate.
    if (seen.has(userId)) continue
    seen.add(userId)

    parsed.push({
      userId,
      userName:
        typeof record.userName === 'string' && record.userName.length > 0
          ? record.userName
          : 'Student',
      requestedAt: typeof record.requestedAt === 'string' ? record.requestedAt : '',
    })
  }

  // Oldest first: the teacher works through the queue in the order it arrived.
  return parsed.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt))
}

export function findOwnRequest(
  requests: readonly HandRequest[],
  userId: string,
): HandRequest | null {
  return requests.find((request) => request.userId === userId) ?? null
}
