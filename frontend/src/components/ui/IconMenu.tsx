import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon.tsx'

/**
 * An icon trigger with an attached contextual menu.
 *
 * The card headers and editor rows used to lay every action out as its own
 * labelled button, which pushed the mathematics off the card. Frequent actions
 * stay visible next to the trigger; the rest move in here.
 *
 * The menu is mounted only while it is open, and portalled to the body while
 * open so no card's `overflow` or stacking context can clip it. A closed menu
 * therefore has no box, no tab stop and no accessibility-tree entry — author
 * CSS can no longer defeat the `hidden` attribute the way `display: flex` did.
 * Positioning is viewport-aware: it opens below the trigger, flips above when
 * there is no room, and never crosses the window edge.
 */
export interface MenuItem {
  id: string
  label: string
  icon?: IconName
  danger?: boolean
  disabled?: boolean
  /** Shows a check mark; used for toggles such as Expand or Ortho. */
  checked?: boolean
  /** Renders a separator above this item. */
  separatorBefore?: boolean
}

interface IconMenuProps {
  /** Accessible name of the trigger, e.g. "More 3D graph actions". */
  triggerLabel: string
  items: MenuItem[]
  onSelect: (id: string) => void
  align?: 'start' | 'end'
}

const EDGE = 8
const GAP = 6

export function IconMenu({ triggerLabel, items, onSelect, align = 'end' }: IconMenuProps) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const close = (returnFocus: boolean) => {
    setOpen(false)
    setPosition(null)
    if (returnFocus) triggerRef.current?.focus()
  }

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const trigger = triggerRef.current
      const menu = menuRef.current
      if (!trigger || !menu) return
      const t = trigger.getBoundingClientRect()
      const m = menu.getBoundingClientRect()
      let top = t.bottom + GAP
      if (top + m.height > window.innerHeight - EDGE) {
        const above = t.top - GAP - m.height
        top = above >= EDGE ? above : Math.max(EDGE, window.innerHeight - EDGE - m.height)
      }
      const preferred = align === 'end' ? t.right - m.width : t.left
      const left = Math.min(
        Math.max(EDGE, preferred),
        Math.max(EDGE, window.innerWidth - EDGE - m.width),
      )
      setPosition({ top, left })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open, align, items.length])

  useEffect(() => {
    if (!open) return
    // Capture phase: a card that stops propagation for its own drag or drawing
    // must not be able to leave this menu stranded open.
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
      setPosition(null)
    }
    const dismiss = (returnFocus: boolean) => {
      setOpen(false)
      setPosition(null)
      if (returnFocus) triggerRef.current?.focus()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        dismiss(true)
        return
      }
      // A graph, tool or editor shortcut while the menu is open belongs to the
      // app: dismiss rather than swallow the keystroke behind a popover.
      if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
        dismiss(true)
      }
    }
    const onScroll = () => dismiss(false)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  const openAndFocus = (index: number) => {
    setOpen(true)
    requestAnimationFrame(() => {
      const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      const target = buttons?.[index] ?? buttons?.[0]
      target?.focus()
    })
  }

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    const buttons = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    )
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      buttons[(current + 1 + buttons.length) % buttons.length]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      buttons[(current - 1 + buttons.length) % buttons.length]?.focus()
    } else if (event.key === 'Tab') {
      setOpen(false)
      setPosition(null)
    }
  }

  return (
    <div className="icon-menu">
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close(false) : openAndFocus(0))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            openAndFocus(0)
          }
        }}
      >
        <Icon name="more" size={16} />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="menu-popover"
              role="menu"
              aria-label={triggerLabel.replace('More ', '')}
              style={{
                top: position?.top ?? 0,
                left: position?.left ?? 0,
                visibility: position ? 'visible' : 'hidden',
              }}
              onKeyDown={onMenuKeyDown}
            >
              {items.map((item) => (
                <div key={item.id} className="menu-slot">
                  {item.separatorBefore ? (
                    <div className="menu-separator" role="separator" />
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    className={item.danger ? 'menu-item is-danger' : 'menu-item'}
                    aria-label={item.label}
                    disabled={item.disabled}
                    onClick={() => {
                      close(true)
                      onSelect(item.id)
                    }}
                  >
                    {item.icon ? <Icon name={item.icon} size={15} /> : null}
                    <span className="menu-item-label">{item.label}</span>
                    {item.checked ? <Icon name="check" size={14} className="menu-check" /> : null}
                  </button>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}
