import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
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
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <span className="help-tip" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="help-tip-btn"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={label}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="info" size={14} />
      </button>
      {/* The note stays in the DOM while closed: it is the description of the
          graph type, so a test, a screen reader or a find-in-page still reaches
          it, but it costs no space on screen. */}
      <span className="help-tip-popover" id={id} role="note" hidden={!open}>
        {children}
      </span>
    </span>
  )
}
