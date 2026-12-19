import { useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPopover } from './useAnchoredPopover.ts'
import { Icon } from './Icon.tsx'

/**
 * An information button with a popover.
 *
 * Editors used to carry explanatory paragraphs above every control. The
 * instruction that changes what you do ("type an expression of x") stays on the
 * screen; the background explanation moves behind this button, where it is one
 * keystroke away but does not push the expression field off a laptop screen.
 */
interface HelpTipProps {
  /** Accessible name and tooltip, e.g. "About 2D graph type". */
  label: string
  children: ReactNode
}

export function HelpTip({ label, children }: HelpTipProps) {
  const { triggerRef, popupRef, container, open, close, style } = useAnchoredPopover()
  const id = useId()

  return (
    <span className="help-tip">
      <button
        ref={triggerRef}
        type="button"
        className="help-tip-btn"
        aria-label={label}
        aria-expanded={Boolean(container)}
        aria-controls={id}
        title={label}
        onClick={() => container ? close(true) : open()}
      >
        <Icon name="info" size={14} />
      </button>
      {/* Keep the description target stable while the visible popover is closed. */}
      {container ? createPortal(
        <span ref={(element) => { popupRef.current = element }} className="help-tip-popover" id={id} role="note" style={style}>
          {children}
        </span>,
        container,
      ) : <span id={id} hidden>{children}</span>}
    </span>
  )
}
