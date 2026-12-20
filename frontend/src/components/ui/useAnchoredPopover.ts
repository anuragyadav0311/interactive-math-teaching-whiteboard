import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

const EDGE = 8
const GAP = 6

/** A modal's descendants are interactive in the native top layer. Ordinary
 * card popovers use the body to escape their card's clipping context. */
export function popoverContainer(trigger: HTMLElement): HTMLElement {
  return trigger.closest<HTMLDialogElement>('dialog:modal') ?? document.body
}

export function useAnchoredPopover(align: 'start' | 'end' = 'start') {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLElement>(null)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [position, setPosition] = useState<CSSProperties | null>(null)

  const open = () => {
    if (triggerRef.current) setContainer(popoverContainer(triggerRef.current))
  }
  const close = (returnFocus = false) => {
    setContainer(null)
    setPosition(null)
    if (returnFocus) triggerRef.current?.focus()
  }

  useLayoutEffect(() => {
    if (!container) return
    const place = (dismissOffscreen = false) => {
      const trigger = triggerRef.current
      const popup = popupRef.current
      if (!trigger || !popup) return
      const modal = container instanceof HTMLDialogElement ? container.getBoundingClientRect() : null
      const leftEdge = Math.max(0, modal?.left ?? 0) + EDGE
      const rightEdge = Math.min(window.innerWidth, modal?.right ?? window.innerWidth) - EDGE
      const topEdge = Math.max(0, modal?.top ?? 0) + EDGE
      const bottomEdge = Math.min(window.innerHeight, modal?.bottom ?? window.innerHeight) - EDGE
      const maxWidth = Math.max(0, rightEdge - leftEdge)
      const maxHeight = Math.max(0, bottomEdge - topEdge)
      const anchor = trigger.getBoundingClientRect()
      if (!anchor.width || !anchor.height || (dismissOffscreen &&
          (anchor.bottom <= topEdge || anchor.top >= bottomEdge || anchor.right <= leftEdge || anchor.left >= rightEdge))) {
        setContainer(null)
        setPosition(null)
        return
      }
      const width = Math.min(popup.getBoundingClientRect().width, maxWidth)
      const height = Math.min(popup.scrollHeight + 2, maxHeight)
      const below = anchor.bottom + GAP
      const above = anchor.top - GAP - height
      const preferredTop = below + height <= bottomEdge ? below : above
      const top = Math.min(Math.max(topEdge, preferredTop), bottomEdge - height)
      const preferred = align === 'end' ? anchor.right - width : anchor.left
      const left = Math.min(Math.max(leftEdge, preferred), rightEdge - width)
      setPosition({ top, left, maxWidth, maxHeight, visibility: 'visible' })
    }
    place()
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && popupRef.current?.contains(event.target)) return
      place(true)
    }
    const onResize = () => place()
    // A card can cross its own compact-layout threshold without a window resize.
    const observer = new ResizeObserver(onResize)
    if (triggerRef.current) observer.observe(triggerRef.current)
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [container, align])

  useEffect(() => {
    if (!container) return
    const dismiss = (returnFocus = false) => {
      setContainer(null)
      setPosition(null)
      if (returnFocus) triggerRef.current?.focus()
    }
    const contains = (target: EventTarget | null) => target instanceof Node &&
      (popupRef.current?.contains(target) || triggerRef.current?.contains(target))
    const onPointerDown = (event: PointerEvent) => {
      if (!contains(event.target)) dismiss()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // The nested overlay owns Escape. Prevent the native dialog cancel
      // action and its editor-specific Escape handler from consuming it too.
      event.preventDefault()
      event.stopImmediatePropagation()
      dismiss(true)
    }
    const onFocus = (event: FocusEvent) => {
      // WebKit focuses the dialog itself between a touch release and click on
      // a button. Leave the menu mounted until that activation can complete.
      if (event.target === container) return
      if (!contains(event.target)) dismiss()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('focusin', onFocus, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('focusin', onFocus, true)
    }
  }, [container])

  return {
    triggerRef, popupRef, container, open, close,
    style: position ?? { top: 0, left: 0, visibility: 'hidden' as const },
  }
}
