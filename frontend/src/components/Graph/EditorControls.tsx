import { useState, type ReactNode } from 'react'

interface NumberFieldProps {
  label: string
  value: number
  onChange: (value: number) => void
  step?: number
  compact?: boolean
}

/**
 * A numeric input that tolerates a half-typed value.
 *
 * `Number("")` is 0 and `Number("-")` is NaN, so binding straight to the parsed
 * number fights the teacher mid-keystroke. The field keeps its own text and only
 * reports a value once the text parses.
 */
export function NumberField({ label, value, onChange, step, compact = false }: NumberFieldProps) {
  const [text, setText] = useState(String(value))
  const [lastValue, setLastValue] = useState(value)

  // Adjusting during render is React's documented pattern for derived state; an
  // effect would render one frame with the stale text after a reset.
  if (value !== lastValue) {
    setLastValue(value)
    setText(String(value))
  }

  return (
    <label className={compact ? 'graph-inline-field is-compact' : 'graph-inline-field'}>
      <span>{label}</span>
      <input
        className="graph-text-input graph-number-input"
        type="text"
        inputMode="decimal"
        value={text}
        step={step}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          const parsed = Number(next)
          if (next.trim() !== '' && Number.isFinite(parsed)) onChange(parsed)
        }}
        aria-label={label}
      />
    </label>
  )
}

export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="graph-inline-field graph-inline-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  )
}

export function IconButton({
  label,
  onClick,
  disabled,
  pressed,
  danger,
  title,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
  danger?: boolean
  title?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={danger ? 'editor-icon-btn is-danger' : 'editor-icon-btn'}
      aria-label={label}
      aria-pressed={pressed}
      title={title ?? label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

const iconProps = {
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  'aria-hidden': true,
  focusable: 'false',
} as const

export function EyeIcon() {
  return (
    <svg {...iconProps}>
      <path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8Z" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}

export function EyeOffIcon() {
  return (
    <svg {...iconProps}>
      <path
        d="M2.5 2.5l11 11M6.2 6.4A2.1 2.1 0 0 0 8 10.1c.6 0 1.2-.3 1.6-.7M1 8s2.5-4.5 7-4.5c1.2 0 2.2.3 3 .8M13.8 5.7c.8.8 1.2 1.6 1.2 1.6s-2.5 4.5-7 4.5c-.6 0-1.2-.1-1.7-.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function CopyIcon() {
  return (
    <svg {...iconProps}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M10.5 5.5V3.6A1.6 1.6 0 0 0 8.9 2H3.6A1.6 1.6 0 0 0 2 3.6v5.3a1.6 1.6 0 0 0 1.6 1.6h1.9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  )
}

export function ArrowUpIcon() {
  return (
    <svg {...iconProps}>
      <path d="M8 13V3M4 7l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function ArrowDownIcon() {
  return (
    <svg {...iconProps}>
      <path d="M8 3v10M4 9l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function TrashIcon() {
  return (
    <svg {...iconProps}>
      <path
        d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.2a1.4 1.4 0 0 0 1.4 1.3h3a1.4 1.4 0 0 0 1.4-1.3l.6-8.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function KindSwapIcon() {
  return (
    <svg {...iconProps}>
      <path d="M2.5 5h8.5M8.5 2.5 11 5 8.5 7.5M13.5 11H5M7.5 8.5 5 11l2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function ChevronIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
      <path d="M3 1.5 7 5l-4 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}
