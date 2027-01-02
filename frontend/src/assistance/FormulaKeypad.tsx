import type { RefObject } from 'react'
import { flushSync } from 'react-dom'

type Key = {
  label: string
  name?: string
  text?: string
  wraps?: boolean
}

const keys: Key[] = [
  { label: '7' }, { label: '8' }, { label: '9' }, { label: '÷', name: 'Divide', text: '/' }, { label: '⌫', name: 'Backspace', text: '' },
  { label: '4' }, { label: '5' }, { label: '6' }, { label: '×', name: 'Multiply', text: '*' }, { label: '(', name: 'Open parenthesis' },
  { label: '1' }, { label: '2' }, { label: '3' }, { label: '−', name: 'Subtract', text: '-' }, { label: ')', name: 'Close parenthesis' },
  { label: '0' }, { label: '.', name: 'Decimal point' }, { label: '=', name: 'Equals' }, { label: '+', name: 'Add' }, { label: '^', name: 'Power' },
  { label: 'x' }, { label: 'y' }, { label: 'z' }, { label: 'π', name: 'Pi', text: 'pi' }, { label: 'e' },
  { label: 'sin', name: 'Sine', wraps: true }, { label: 'cos', name: 'Cosine', wraps: true }, { label: 'tan', name: 'Tangent', wraps: true },
  { label: 'ln', name: 'Natural logarithm', wraps: true }, { label: '√', name: 'Square root', text: 'sqrt', wraps: true },
  { label: 'log', name: 'Base-10 logarithm', wraps: true }, { label: 'exp', name: 'Exponential', wraps: true },
  { label: '|x|', name: 'Absolute value', text: 'abs', wraps: true }, { label: 'x²', name: 'Square', text: '^2' }, { label: 'x³', name: 'Cube', text: '^3' },
]

interface FormulaKeypadProps {
  inputRef: RefObject<HTMLTextAreaElement | null>
  onChange: (value: string) => void
  disabled: boolean
}

export function FormulaKeypad({ inputRef, onChange, disabled }: FormulaKeypadProps) {
  const insert = (key: Key) => {
    const input = inputRef.current
    if (!input || disabled) return

    const { value, selectionStart, selectionEnd, maxLength } = input
    const selected = value.slice(selectionStart, selectionEnd)
    const text = key.text ?? key.label
    const start = text === '' && !selected
      ? selectionStart - (Array.from(value.slice(0, selectionStart)).at(-1)?.length ?? 0)
      : selectionStart
    const addition = key.wraps ? `${text}(${selected})` : text
    const next = value.slice(0, start) + addition + value.slice(selectionEnd)
    if (next.length > maxLength) return

    // Commit the controlled value before restoring the caret. Touch and
    // keyboard users can stay on the keypad for successive presses.
    if (next !== value) flushSync(() => onChange(next))
    if (input.isConnected && input.value === next) {
      const caret = start + addition.length - (key.wraps && !selected ? 1 : 0)
      input.setSelectionRange(caret, caret)
    }
  }

  return (
    <details className="assist-reader-details assist-formula-keypad">
      <summary>Scientific keypad</summary>
      <div aria-label="Formula keys" role="group" className="assist-keypad-grid">
        {keys.map(key => (
          <button
            key={key.label}
            type="button"
            aria-label={key.name}
            title={key.name}
            className="assist-keypad-key"
            disabled={disabled}
            onMouseDown={event => event.preventDefault()}
            onClick={() => insert(key)}
          >
            {key.label}
          </button>
        ))}
      </div>
    </details>
  )
}
