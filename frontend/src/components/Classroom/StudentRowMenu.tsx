import { createPortal } from 'react-dom'
import { useEffect, useId, useRef, useState } from 'react'

/**
 * Per-student actions, collapsed behind a three-dot button.
 *
 * The roster used to show "Allow Write" / "Allow Highlight" / "Remove" on every
 * admitted row, which made a twelve-student class look like a control panel and
 * put a destructive action one stray click away. The teacher now opens the menu
 * for the student they actually want to change.
 *
 * A disclosure (`role="group"`) rather than `role="menu"`: a real menu widget
 * obliges arrow-key roving focus, and plain Tab order is what the rest of this
 * roster uses.
 */
interface StudentRowMenuProps {
  studentName: string
  canWrite: boolean
  canHighlight: boolean
  onToggleWrite: () => void
  onToggleHighlight: () => void
  onRemove: () => void
}

export function StudentRowMenu({
  studentName,
  canWrite,
  canHighlight,
  onToggleWrite,
  onToggleHighlight,
  onRemove,
}: StudentRowMenuProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [armedRemove, setArmedRemove] = useState(false)
  // The roster scrolls (`overflow-y: auto`), which would clip an absolutely
  // positioned panel. Anchoring to the viewport keeps the menu fully visible;
  // any scroll closes it rather than leaving it floating away from its row.
  const [anchor, setAnchor] = useState<{ top?: number; bottom?: number; right: number } | null>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!isOpen) return

    const close = (returnFocus: boolean) => {
      setIsOpen(false)
      setArmedRemove(false)
      if (returnFocus) buttonRef.current?.focus()
    }

    const onPointerDown = (event: PointerEvent) => {
      if (wrapperRef.current?.contains(event.target as Node) || menuRef.current?.contains(event.target as Node)) return
      close(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (document.querySelector('dialog[open]')) return
      event.stopPropagation()
      close(true)
    }

    const onScroll = () => close(false)

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [isOpen])

  const openMenu = () => {
    const rect = buttonRef.current?.getBoundingClientRect()
    if (!rect) return
    const right = Math.max(8, window.innerWidth - rect.right)
    // Flip above the row when there is no room below.
    const openUpward = rect.bottom > window.innerHeight - 190
    setAnchor(
      openUpward
        ? { bottom: window.innerHeight - rect.top + 4, right }
        : { top: rect.bottom + 4, right },
    )
    setIsOpen(true)
  }

  const run = (action: () => void) => {
    action()
    setIsOpen(false)
    setArmedRemove(false)
    // The panel is unmounted by the action, so focus would otherwise fall back
    // to the document. Put it back on the trigger the teacher came from.
    buttonRef.current?.focus()
  }

  const stateClass = (on: boolean) =>
    on ? 'row-menu-state is-on' : 'row-menu-state'

  return (
    <div className="row-menu" ref={wrapperRef}>
      <button
        ref={buttonRef}
        type="button"
        className="row-menu-btn"
        aria-label={`Actions for ${studentName}`}
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-haspopup="true"
        onClick={(event) => {
          // Never let the click reach the row itself.
          event.stopPropagation()
          if (isOpen) {
            setIsOpen(false)
            setArmedRemove(false)
          } else {
            openMenu()
          }
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <circle cx="8" cy="3" r="1.5" fill="currentColor" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" />
          <circle cx="8" cy="13" r="1.5" fill="currentColor" />
        </svg>
      </button>

      {isOpen ? createPortal(
        <div
          ref={menuRef}
          id={menuId}
          className="row-menu-panel"
          role="group"
          aria-label={`Actions for ${studentName}`}
          style={anchor ? { top: anchor.top, bottom: anchor.bottom, right: anchor.right } : undefined}
          // Clicks inside the panel belong to the panel, never to the row.
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <p className="row-menu-title">{studentName}</p>

          {/*
            Toggle buttons rather than "Allow/Revoke" labels: the pressed state
            is the student's current permission, so the menu states it instead of
            making the teacher infer it from a verb.
          */}
          <button
            type="button"
            className="row-menu-item"
            aria-pressed={canWrite}
            onClick={() => run(onToggleWrite)}
          >
            <span>Writing permission</span>
            <span className={stateClass(canWrite)}>{canWrite ? 'On' : 'Off'}</span>
          </button>

          <button
            type="button"
            className="row-menu-item"
            aria-pressed={canHighlight}
            onClick={() => run(onToggleHighlight)}
          >
            <span>Laser &amp; highlighting</span>
            <span className={stateClass(canHighlight)}>{canHighlight ? 'On' : 'Off'}</span>
          </button>

          <button
            type="button"
            className={
              armedRemove ? 'row-menu-item row-menu-item-danger is-armed' : 'row-menu-item row-menu-item-danger'
            }
            onClick={() => {
              if (!armedRemove) {
                setArmedRemove(true)
                return
              }
              run(onRemove)
            }}
          >
            <span>{armedRemove ? 'Confirm remove' : 'Remove from session'}</span>
          </button>
        </div>, document.body,
      ) : null}
    </div>
  )
}
