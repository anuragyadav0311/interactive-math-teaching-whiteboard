import { useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from './Icon.tsx'

/**
 * An icon trigger with an attached contextual menu.
 *
 * The card headers and editor rows used to lay every action out as its own
 * labelled button, which pushed the mathematics off the card. Frequent actions
 * stay visible next to the trigger; the rest move in here. The menu stays
 * mounted while closed (`hidden`) so tests and screen-reader tallies that look
 * for an action by its accessible name still find it — only the painting is
 * suppressed, not the semantics.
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
  /** Set when the menu holds state worth surfacing on the trigger. */
  open?: undefined
}

export function IconMenu({ triggerLabel, items, onSelect, align = 'end' }: IconMenuProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const openAndFocus = (index: number) => {
    setOpen(true)
    // The items are in the DOM already; focus after the menu becomes visible.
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
    }
  }

  return (
    <div className={`icon-menu${open ? ' is-open' : ''}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openAndFocus(0))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            openAndFocus(0)
          }
        }}
      >
        <Icon name="more" size={16} />
      </button>
      <div
        ref={menuRef}
        className={`menu-popover align-${align}`}
        role="menu"
        aria-label={triggerLabel.replace('More ', '')}
        hidden={!open}
        onKeyDown={onMenuKeyDown}
      >
        {items.map((item) => (
          <div key={item.id} className="menu-slot">
            {item.separatorBefore ? <div className="menu-separator" role="separator" /> : null}
            <button
              type="button"
              role="menuitem"
              className={item.danger ? 'menu-item is-danger' : 'menu-item'}
              aria-label={item.label}
              disabled={item.disabled}
              onClick={() => {
                setOpen(false)
                triggerRef.current?.focus()
                onSelect(item.id)
              }}
            >
              {item.icon ? <Icon name={item.icon} size={15} /> : null}
              <span className="menu-item-label">{item.label}</span>
              {item.checked ? <Icon name="check" size={14} className="menu-check" /> : null}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
