import { useEffect, useRef } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { BoardLaserOverlay } from './Whiteboard/BoardLaserOverlay.tsx'

/**
 * A full-viewport reading of one card.
 *
 * The card normally lives inside the board's zoomed, transformed container, so a
 * `position: fixed` panel inside it would be positioned against Excalidraw's
 * transform rather than the window. The overlay therefore renders at the top of
 * the app and owns the usual dialog contract itself: focus moves in when it
 * opens, Tab stays inside, Escape closes, and focus goes back to what opened it.
 */
export function ExpandedView({
  label,
  onClose,
  laser,
  children,
}: {
  label: string
  onClose: () => void
  /** The laser trail lives above the lifted card, where the board one cannot reach. */
  laser?: { active: boolean; enabled: boolean }
  children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const previous = document.activeElement
    returnFocus.current = previous instanceof HTMLElement ? previous : null
    const panel = panelRef.current
    const first = panel?.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    )
    ;(first ?? panel)?.focus()
    return () => {
      returnFocus.current?.focus()
    }
  }, [])

  const focusables = (): HTMLElement[] =>
    Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    ).filter((element) => element.offsetParent !== null || element === document.activeElement)

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      // The canvas clears a pinned inspection first and stops propagation while it
      // has one, so Escape here means "nothing pinned: close the view".
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const items = focusables()
    if (items.length === 0) {
      event.preventDefault()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (event.shiftKey && (active === first || !panelRef.current?.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="expanded-view" role="dialog" aria-modal="true" aria-label={label}>
      <div className="expanded-view-panel" ref={panelRef} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="expanded-view-bar">
          <h2>{label}</h2>
          <button
            type="button"
            className="graph-mini-btn"
            data-expanded-close
            aria-label={`Close the expanded ${label.toLowerCase()}`}
            onClick={onClose}
          >
            Close
          </button>
        </div>
        <div className="expanded-view-body">
          {children}
          {laser ? <BoardLaserOverlay dialog enabled={laser.enabled} active={laser.active} /> : null}
        </div>
      </div>
    </div>
  )
}
