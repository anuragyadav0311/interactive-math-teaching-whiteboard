import { MathfieldElement } from 'mathlive'
import 'mathlive/fonts.css'
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { validateEquation } from '../../services/equations.ts'
import type { EquationObject } from '../../types/board.ts'
import { EquationRenderer } from './EquationRenderer.tsx'

interface EquationEditorProps {
  token: string | null
  initialEquation: EquationObject | null
  onSubmitEquation: (normalizedLatex: string) => void
  onClose: () => void
}

interface SymbolPreset {
  label: string
  latex: string
  title: string
}

const SYMBOL_PRESETS: SymbolPreset[] = [
  { label: 'a/b', latex: '\\frac{#0}{#?}', title: 'Fraction' },
  { label: 'xⁿ', latex: '^{#0}', title: 'Superscript / Power' },
  { label: 'xₙ', latex: '_{#0}', title: 'Subscript' },
  { label: '√x', latex: '\\sqrt{#0}', title: 'Square Root' },
  { label: '∫', latex: '\\int_{#0}^{#?} ', title: 'Definite Integral' },
  { label: '∑', latex: '\\sum_{i=1}^{n} ', title: 'Summation' },
  { label: 'lim', latex: '\\lim_{x \\to \\infty} ', title: 'Limit' },
  { label: 'd/dx', latex: '\\frac{d}{dx}', title: 'Derivative' },
  { label: '∂', latex: '\\partial', title: 'Partial Derivative' },
  { label: 'π', latex: '\\pi', title: 'Pi' },
  { label: 'θ', latex: '\\theta', title: 'Theta' },
  { label: 'Δ', latex: '\\Delta', title: 'Delta' },
  { label: '±', latex: '\\pm', title: 'Plus-Minus' },
  { label: '≤', latex: '\\leq', title: 'Less than or equal' },
  { label: '≥', latex: '\\geq', title: 'Greater than or equal' },
  { label: '≠', latex: '\\neq', title: 'Not equal' },
  { label: '∞', latex: '\\infty', title: 'Infinity' },
  {
    label: '2×2 Matrix',
    latex: '\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}',
    title: '2x2 Matrix',
  },
]

const DEFAULT_SAMPLE_LATEX = 'y = mx + c'

export function EquationEditor({
  token,
  initialEquation,
  onSubmitEquation,
  onClose,
}: EquationEditorProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const backdropPointerDownRef = useRef(false)
  const mathHostRef = useRef<HTMLDivElement | null>(null)
  const mathFieldRef = useRef<MathfieldElement | null>(null)

  const [latex, setLatex] = useState(
    initialEquation ? initialEquation.latex : DEFAULT_SAMPLE_LATEX,
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [isValidating, setIsValidating] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (!dialog.open) {
      dialog.showModal()
    }

    const handleClose = () => {
      dialog.returnValue = ''
      onClose()
    }

    dialog.addEventListener('close', handleClose)
    return () => {
      dialog.removeEventListener('close', handleClose)
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [onClose])

  useEffect(() => {
    const host = mathHostRef.current
    if (!host) return

    MathfieldElement.fontsDirectory = null
    MathfieldElement.soundsDirectory = null

    const mf = new MathfieldElement()
    mf.mathVirtualKeyboardPolicy = 'manual'
    mf.value = initialEquation ? initialEquation.latex : DEFAULT_SAMPLE_LATEX
    mf.className = 'equation-mathlive-field'
    mf.setAttribute('aria-label', 'Visual mathematical equation editor')

    const handleInput = () => {
      setLatex(mf.value)
      setErrorMsg(null)
    }

    mf.addEventListener('input', handleInput)
    host.replaceChildren(mf)
    mathFieldRef.current = mf
    mf.focus()

    return () => {
      mf.removeEventListener('input', handleInput)
      if (mathFieldRef.current === mf) {
        mathFieldRef.current = null
      }
      mf.remove()
    }
  }, [initialEquation])

  const handleInsertSymbol = (templateLatex: string) => {
    const mf = mathFieldRef.current
    if (mf) {
      mf.executeCommand(['insert', templateLatex])
      mf.focus()
      setLatex(mf.value)
      setErrorMsg(null)
      return
    }
    setLatex((prev) => `${prev}${prev ? ' ' : ''}${templateLatex}`)
    setErrorMsg(null)
  }

  const handleRawLatexChange = (nextValue: string) => {
    setLatex(nextValue)
    setErrorMsg(null)
    const mf = mathFieldRef.current
    if (mf && mf.value !== nextValue) {
      mf.value = nextValue
    }
  }

  const handleBackdropPointerDown = (e: ReactPointerEvent<HTMLDialogElement>) => {
    backdropPointerDownRef.current = e.target === dialogRef.current
  }

  const handleBackdropPointerUp = (e: ReactPointerEvent<HTMLDialogElement>) => {
    if (backdropPointerDownRef.current && e.target === dialogRef.current) {
      onClose()
    }
    backdropPointerDownRef.current = false
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (isValidating) return

    setIsValidating(true)
    setErrorMsg(null)
    try {
      const normalizedLocal = latex.trim().replace(/\s+/g, ' ')
      if (!token) {
        if (!normalizedLocal) {
          setErrorMsg('Please enter a mathematical equation.')
          return
        }
        onSubmitEquation(normalizedLocal)
        return
      }
      const result = await validateEquation(latex, token)
      if (!result.valid) {
        setErrorMsg(result.error ?? 'Please enter a valid mathematical equation.')
        return
      }
      onSubmitEquation(result.normalized_latex)
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not validate equation with server.',
      )
    } finally {
      setIsValidating(false)
    }
  }

  const isEditMode = initialEquation !== null

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="equation-editor-title"
      className="classroom-dialog equation-editor-dialog"
      onPointerDown={handleBackdropPointerDown}
      onPointerUp={handleBackdropPointerUp}
    >
      <form className="dialog-surface" onSubmit={handleSubmit}>
        <div className="dialog-header">
          <h1 id="equation-editor-title">
            {isEditMode ? 'Edit Equation' : 'Insert Mathematical Equation'}
          </h1>
          <p className="muted-copy">
            Type naturally or pick notation symbols below, then place it on the board.
          </p>
        </div>

        <div className="equation-palette" role="group" aria-label="Math symbols">
          {SYMBOL_PRESETS.map((preset) => (
            <button
              key={preset.title}
              type="button"
              className="btn equation-symbol-btn"
              title={preset.title}
              onClick={() => handleInsertSymbol(preset.latex)}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="equation-input-block">
          <span className="equation-field-label">Visual Editor</span>
          <div ref={mathHostRef} className="equation-mathlive-host" />
        </div>

        <div className="equation-input-block">
          <label htmlFor="equation-raw-latex" className="equation-field-label">
            LaTeX Source
          </label>
          <input
            id="equation-raw-latex"
            type="text"
            className="equation-raw-input"
            value={latex}
            onChange={(e) => handleRawLatexChange(e.target.value)}
            placeholder="e.g. \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}"
            maxLength={500}
            autoComplete="off"
          />
        </div>

        <div className="equation-preview-box" aria-label="Live KaTeX preview">
          <span className="equation-preview-caption">Board Preview</span>
          <div className="equation-preview-math">
            <EquationRenderer latex={latex} displayMode />
          </div>
        </div>

        {errorMsg ? (
          <p className="error-banner" role="alert">
            {errorMsg}
          </p>
        ) : null}

        <div className="dialog-actions">
          <button
            type="button"
            className="btn"
            onClick={onClose}
            disabled={isValidating}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={isValidating}>
            {isValidating
              ? 'Validating…'
              : isEditMode
                ? 'Save Equation'
                : 'Add to Board'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
