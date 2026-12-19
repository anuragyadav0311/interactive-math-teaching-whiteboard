import { createPortal } from 'react-dom'
import { Icon } from './Icon.tsx'
import { useAnchoredPopover } from './useAnchoredPopover.ts'

export function ColourPicker({ value, label, colors, onChange }: {
  value: string
  label: string
  colors: readonly string[]
  onChange: (color: string) => void
}) {
  const { triggerRef, popupRef, container, open, close, style } = useAnchoredPopover()
  const show = () => {
    open()
    requestAnimationFrame(() => {
      const popup = popupRef.current
      const button = popup?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? popup?.querySelector<HTMLButtonElement>('button')
      button?.focus({ preventScroll: true })
    })
  }
  return (
    <div className="curve-colour">
      <button ref={triggerRef} type="button" className="colour-trigger" aria-label={label}
        aria-haspopup="true" aria-expanded={Boolean(container)} title={label}
        onClick={() => container ? close(true) : show()}>
        <span className="colour-dot" style={{ background: value }} aria-hidden="true" />
      </button>
      {container ? createPortal(
        <div ref={(element) => { popupRef.current = element }} className="colour-popover" style={style} role="group" aria-label={`${label}: palette`}>
          {colors.map((color, index) => (
            <button key={color} type="button" className={`color-swatch-btn${value === color ? ' is-selected' : ''}`}
              style={{ background: color }} aria-label={`Colour ${index + 1}`} aria-pressed={value === color}
              onClick={() => { onChange(color); close(true) }}>
              {value === color ? <Icon name="check" size={12} /> : null}
            </button>
          ))}
        </div>, container,
      ) : null}
    </div>
  )
}
