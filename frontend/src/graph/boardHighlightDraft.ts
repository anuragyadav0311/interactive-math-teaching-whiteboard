import { createContext } from 'react'
import type { HighlightStroke } from '../types/board.ts'

/** One board-owned preview, observed only by the board and its SVG paint.
 * Leaving an opaque plot does not change which tool owns the pointer. */
export function createBoardHighlightDraft() {
  let draft: HighlightStroke | null = null
  const observers = new Set<() => void>()
  return {
    get: () => draft,
    // These gesture-only paths never belong in static/SSR board markup.
    getServer: () => null,
    set(next: HighlightStroke | null) {
      if (next === draft) return
      draft = next
      for (const observe of observers) observe()
    },
    subscribe(observe: () => void) {
      observers.add(observe)
      return () => { observers.delete(observe) }
    },
  }
}

export const BoardHighlightDraftContext = createContext(createBoardHighlightDraft())
