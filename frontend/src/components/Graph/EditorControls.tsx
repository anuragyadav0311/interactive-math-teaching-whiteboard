import { useRef, useState, type ReactNode } from 'react'

/**
 * Parses a number field's text without the traps of `Number(text)`.
 *
 * `Number("")` is 0, `Number("  ")` is 0 and `Number("0x10")` is 16, so a bare
 * `Number()` call silently commits a zero the teacher never typed. Only a
 * complete decimal — optional sign, optional exponent — becomes a value;
 * everything a half-typed entry looks like ("", "-", "2.", "1e", "1e-") returns
 * `null`, which the fields below treat as "keep the text, change nothing".
 */
export function parseNumberDraft(text: string): number | null {
  const trimmed = text.trim()
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

/**
 * What a finished entry (Enter or blur) means: commit once, or restore.
 *
 * `cancelled` is the Escape path. Escape blurs the input, and the blur handler
 * closes over the draft text it was typed against, so a cancelled entry has to
 * be refused here: committing it would apply the number the teacher just threw
 * away and leave the field showing a different value from the construction.
 */
export function finishNumberDraft(
  text: string,
  value: number,
  cancelled = false,
): { text: string; commit: number | null } {
  if (cancelled) return { text: String(value), commit: null }
  const parsed = parseNumberDraft(text)
  if (parsed === null) return { text: String(value), commit: null }
  return { text: String(parsed), commit: parsed }
}

/** One draft-text policy shared by every numeric field in the editors. */
function useNumberDraft(value: number) {
  const [text, setText] = useState(String(value))
  const [lastValue, setLastValue] = useState(value)
  const focused = useRef(false)
  // What the field held when the teacher started typing: Escape restores this,
  // not `value`, which follows the live preview the typing already applied.
  const anchor = useRef(value)
  const cancelling = useRef(false)

  // Adjusting during render is React's documented pattern for derived state; an
  // effect would render one frame with the stale text after a reset. A focused
  // field keeps its text: that change is either its own preview echoing back or
  // a remote edit, and neither may eat a half-typed number.
  if (value !== lastValue) {
    setLastValue(value)
    if (!focused.current) setText(String(value))
  }

  const begin = (): void => {
    focused.current = true
    anchor.current = value
  }

  const finish = (raw: string, commit: (parsed: number) => void): void => {
    const cancelled = cancelling.current
    cancelling.current = false
    const outcome = finishNumberDraft(raw, cancelled ? anchor.current : value, cancelled)
    if (outcome.commit !== null) commit(outcome.commit)
    setText(outcome.text)
  }

  /** Escape: restore the value the field started with and return it. */
  const cancel = (): number => {
    cancelling.current = true
    setText(String(anchor.current))
    return anchor.current
  }

  return { text, setText, finish, begin, cancel }
}

interface NumberFieldProps {
  label: string
  value: number
  onChange: (value: number) => void
  step?: number
  compact?: boolean
  className?: string
}

/**
 * A numeric input that tolerates a half-typed value.
 *
 * The field keeps its own text and only reports a value once the text parses;
 * Enter commits, Escape restores the last committed value, and blur commits a
 * complete entry without ever inventing a zero.
 */
export function NumberField({ label, value, onChange, step, compact = false, className }: NumberFieldProps) {
  const { text, setText, finish, begin, cancel } = useNumberDraft(value)
  return (
    <label className={className ?? (compact ? 'graph-inline-field is-compact' : 'graph-inline-field')}>
      <span>{label}</span>
      <input
        className="graph-text-input graph-number-input"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={text}
        step={step}
        onChange={(event) => {
          setText(event.target.value)
          const parsed = parseNumberDraft(event.target.value)
          if (parsed !== null) onChange(parsed)
        }}
        onFocus={begin}
        onBlur={() => {
          finish(text, onChange)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            const restored = cancel()
            if (restored !== value) onChange(restored)
            event.currentTarget.blur()
          }
        }}
        aria-label={label}
      />
    </label>
  )
}

interface DraftNumberFieldProps {
  label: string
  value: number
  onPreview: (value: number) => void
  onCommit: (value: number) => void
  className?: string
}

/**
 * The other half of the pair: the maths inspectors with a shared preview/commit
 * write path. Typing previews a complete number, Enter or blur commits it, and
 * Escape throws the draft away without touching the construction.
 */
export function DraftNumberField({ label, value, onPreview, onCommit, className }: DraftNumberFieldProps) {
  const { text, setText, finish, begin, cancel } = useNumberDraft(value)
  return (
    <label className={className ?? 'graph-math-field'}>
      <span>{label}</span>
      <input
        className="graph-text-input graph-number-input"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={text}
        aria-label={label}
        onChange={(event) => {
          setText(event.target.value)
          const parsed = parseNumberDraft(event.target.value)
          if (parsed !== null) onPreview(parsed)
        }}
        onFocus={begin}
        onBlur={() => {
          finish(text, onCommit)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            // Typing already previewed the draft onto the construction, so a
            // cancel has to put the construction back before it lets go.
            const restored = cancel()
            if (restored !== value) onCommit(restored)
            event.currentTarget.blur()
          }
        }}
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
