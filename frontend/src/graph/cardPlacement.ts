import { useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

/**
 * The placement contract shared by the 2D and 3D cards.
 *
 * `x`/`y` are scene coordinates and `width`/`height` are scene units. The board
 * layer anchors a card at the viewport position of that point and the card
 * scales itself by the board zoom from its top-left corner — nothing else adds
 * a positional offset. A pointer delta is divided by the zoom once, here.
 *
 * A gesture is owned by one pointer: the primary button, captured on the
 * element that received the press. `pointercancel` and a lost capture revert
 * the preview to the origin instead of committing wherever the pointer stopped.
 */
export interface CardPlacement {
  x: number
  y: number
  width: number
  height: number
}

export type CardDragMode = 'move' | 'resize'

/** 2D cards stop growing at this scene size; both types share the floor. */
const MAX_SIZE = 4000

export function clampCardSize(value: number, minimum: number): number {
  return Math.round(Math.max(minimum, Math.min(MAX_SIZE, value)))
}

interface DragState {
  mode: CardDragMode
  pointerId: number
  startClientX: number
  startClientY: number
  origin: CardPlacement
  last: CardPlacement
}

interface CardDragOptions {
  id: string
  placement: CardPlacement
  zoom: number
  canWrite: boolean
  minWidth: number
  minHeight: number
  onSelect: (id: string) => void
  onPreview: (id: string, placement: Partial<CardPlacement> | null) => void
  onCommit: (id: string, placement: Partial<CardPlacement>) => void
}

// A selected graph also opens an inspector with an Escape shortcut. A captured
// drag gets first refusal: closing the inspector must not commit its preview.
let activeCancellation: (() => void) | null = null
export function cancelActiveGraphDrag(): boolean {
  if (!activeCancellation) return false
  activeCancellation()
  return true
}

export function useCardDrag(options: CardDragOptions) {
  const drag = useRef<DragState | null>(null)
  const ownedCancel = useRef<(() => void) | null>(null)
  const release = () => {
    if (activeCancellation === ownedCancel.current) activeCancellation = null
    ownedCancel.current = null
  }
  const latest = useRef(options)
  latest.current = options

  const cancel = (event?: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current
    if (!state) return
    if (event && event.pointerId !== state.pointerId) return
    drag.current = null
    release()
    const { id, onPreview } = latest.current
    onPreview(id, null)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && drag.current) {
        event.preventDefault()
        event.stopImmediatePropagation()
        cancel()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  useEffect(() => { if (!options.canWrite) cancel() }, [options.canWrite])
  useEffect(() => () => { if (drag.current) cancel() }, [])

  const start = (event: ReactPointerEvent<HTMLElement>, mode: CardDragMode) => {
    const { canWrite, placement, id, onSelect } = latest.current
    if (!canWrite || event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    event.stopPropagation()
    cancelActiveGraphDrag()
    ownedCancel.current = () => cancel()
    activeCancellation = ownedCancel.current
    event.currentTarget.setPointerCapture?.(event.pointerId)
    onSelect(id)
    const origin: CardPlacement = { ...placement }
    drag.current = {
      mode,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origin,
      last: origin,
    }
  }

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current
    if (!state || event.pointerId !== state.pointerId) return
    const { zoom, minWidth, minHeight, id, onPreview } = latest.current
    const scale = zoom > 0 ? zoom : 1
    const dx = (event.clientX - state.startClientX) / scale
    const dy = (event.clientY - state.startClientY) / scale
    const next: CardPlacement =
      state.mode === 'move'
        ? {
            ...state.last,
            x: Math.round(state.origin.x + dx),
            y: Math.round(state.origin.y + dy),
          }
        : {
            ...state.last,
            width: clampCardSize(state.origin.width + dx, minWidth),
            height: clampCardSize(state.origin.height + dy, minHeight),
          }
    if (
      next.x === state.last.x &&
      next.y === state.last.y &&
      next.width === state.last.width &&
      next.height === state.last.height
    ) {
      return
    }
    state.last = next
    onPreview(id, next)
  }

  const finish = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current
    if (!state || event.pointerId !== state.pointerId) return
    drag.current = null
    release()
    const { id, onCommit } = latest.current
    onCommit(id, state.last)
  }

  return { start, move, finish, cancel }
}
