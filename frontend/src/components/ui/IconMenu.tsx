import { useAnchoredPopover } from './useAnchoredPopover.ts'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon.tsx'

/**
 * An icon trigger with an attached contextual menu.
 *
 * The card headers and editor rows used to lay every action out as its own
 * labelled button, which pushed the mathematics off the card. Frequent actions
 * stay visible next to the trigger; the rest move in here.
 *
 * The menu is mounted only while it is open, and portalled to its interactive dialog or the body while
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
  /** Marks the currently selected choice, independently of toggle items. */
  current?: boolean
  /** Renders a separator above this item. */
  separatorBefore?: boolean
}

interface IconMenuProps {
  /** Accessible name of the trigger, e.g. "More 3D graph actions". */
  triggerLabel: string
  items: MenuItem[]
  onSelect: (id: string) => void
  triggerClassName?: string
  triggerIcon?: IconName
  triggerText?: string
  triggerTitle?: string
  align?: 'start' | 'end'
}

export function IconMenu({
  triggerLabel, items, onSelect, align = 'end', triggerClassName = 'icon-btn',
  triggerIcon = 'more', triggerText, triggerTitle,
}: IconMenuProps) {
  const { triggerRef, popupRef, container, open, close, style } = useAnchoredPopover(align)

  const openAndFocus = (last = false) => {
    open()
    requestAnimationFrame(() => {
      const buttons = popupRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      const target = last ? buttons?.[buttons.length - 1] : buttons?.[0]
      target?.focus({ preventScroll: true })
    })
  }

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    const buttons = Array.from(
      popupRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [],
    )
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      buttons[(current + 1 + buttons.length) % buttons.length]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      buttons[(current - 1 + buttons.length) % buttons.length]?.focus()
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      buttons[event.key === 'Home' ? 0 : buttons.length - 1]?.focus()
    } else if (event.key === 'Tab') {
      close(true)
    } else if (event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      close(true)
    }
  }

  return (
    <div className="icon-menu">
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={triggerLabel}
        title={triggerTitle ?? (triggerText ? triggerLabel : undefined)}
        aria-haspopup="menu"
        aria-expanded={Boolean(container)}
        onClick={() => (container ? close() : openAndFocus())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            openAndFocus(event.key === 'ArrowUp')
          }
        }}
      >
        <Icon name={triggerIcon} size={16} />
        {triggerText && <span>{triggerText}</span>}
      </button>
      {container
        ? createPortal(
            <div
              ref={(element) => { popupRef.current = element }}
              className="menu-popover"
              role="menu"
              aria-label={triggerLabel.replace('More ', '')}
              style={style}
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
                    aria-current={item.current || undefined}
                    disabled={item.disabled}
                    onClick={() => {
                      const trigger = triggerRef.current
                      const siblings = [...container.querySelectorAll<HTMLButtonElement>('.icon-menu > button')]
                      const index = trigger ? siblings.indexOf(trigger) : -1
                      close(true)
                      onSelect(item.id)
                      if (item.danger) requestAnimationFrame(() => {
                        if (trigger?.isConnected) return
                        const fallback = siblings.slice(index + 1).find((button) => button.isConnected)
                          ?? siblings.slice(0, index).reverse().find((button) => button.isConnected)
                        fallback?.focus({ preventScroll: true })
                      })
                    }}
                  >
                    {item.icon ? <Icon name={item.icon} size={15} /> : null}
                    <span className="menu-item-label">{item.label}</span>
                    {item.checked ? <Icon name="check" size={14} className="menu-check" /> : null}
                  </button>
                </div>
              ))}
            </div>,
            container,
          )
        : null}
    </div>
  )
}
