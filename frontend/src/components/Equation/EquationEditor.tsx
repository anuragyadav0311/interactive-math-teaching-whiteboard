import { MathfieldElement } from 'mathlive'
import 'mathlive/fonts.css'
import { Icon } from '../ui/Icon.tsx'
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { validateEquation } from '../../services/equations.ts'
import type { EquationObject } from '../../types/board.ts'
import { EquationRenderer } from './EquationRenderer.tsx'

interface EquationEditorProps {
  open: boolean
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

type VirtualKeyboardWithContainer = {
  container?: HTMLElement | null
  visible: boolean
  hide: (options?: { animate?: boolean }) => void
}

function getVirtualKeyboard(): VirtualKeyboardWithContainer | null {
  return (
    (window.mathVirtualKeyboard as unknown as
      | VirtualKeyboardWithContainer
      | undefined) ?? null
  )
}

interface EquationEditorFormProps {
  titleId: string
  token: string | null
  initialEquation: EquationObject | null
  onSubmitEquation: (normalizedLatex: string) => void
  onCancel: () => void
}

function EquationEditorForm({
  titleId,
  token,
  initialEquation,
  onSubmitEquation,
  onCancel,
}: EquationEditorFormProps) {
  const mathHostRef = useRef<HTMLDivElement | null>(null)
  const mathFieldRef = useRef<MathfieldElement | null>(null)
  const formRef = useRef<HTMLFormElement | null>(null)
  const keyboardHostRef = useRef<HTMLDivElement | null>(null)
  const keyboardForwardCleanupRef = useRef<(() => void) | null>(null)
  const pendingNavigationRef = useRef(false)
  const allowNavigationRef = useRef(false)
  const draftGuardUrlRef = useRef('')
  const historyCleanupTimerRef = useRef<number | null>(null)

  const initialLatex = initialEquation ? initialEquation.latex : DEFAULT_SAMPLE_LATEX
  const [latex, setLatex] = useState(initialLatex)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [isValidating, setIsValidating] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const keepEditingRef = useRef<HTMLButtonElement>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Escape, a backdrop tap and the Cancel button all run through this guard:
  // a typed equation is not thrown away without an explicit choice.
  const dirty = latex.trim() !== initialLatex.trim()

  useEffect(() => {
    if (!dirty) setConfirmDiscard(false)
  }, [dirty])

  useEffect(() => {
    if (!dirty) {
      pendingNavigationRef.current = false
      return
    }
    if (historyCleanupTimerRef.current !== null) {
      window.clearTimeout(historyCleanupTimerRef.current)
      historyCleanupTimerRef.current = null
    }
    const guardState = () => {
      const current = window.history.state
      return {
        ...(current && typeof current === 'object' ? current : {}),
        __inkplotEquationDraftGuard: true,
      }
    }
    const current = window.history.state
    if (!(current && typeof current === 'object' && '__inkplotEquationDraftGuard' in current)) {
      window.history.pushState(guardState(), '', window.location.href)
    }
    draftGuardUrlRef.current = window.location.href
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const onPopState = () => {
      if (allowNavigationRef.current) {
        allowNavigationRef.current = false
        return
      }
      pendingNavigationRef.current = true
      window.history.pushState(guardState(), '', window.location.href)
      setConfirmDiscard(true)
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('popstate', onPopState)
      const guardedUrl = draftGuardUrlRef.current
      historyCleanupTimerRef.current = window.setTimeout(() => {
        historyCleanupTimerRef.current = null
        const state = window.history.state
        if (
          !allowNavigationRef.current &&
          window.location.href === guardedUrl &&
          state &&
          typeof state === 'object' &&
          '__inkplotEquationDraftGuard' in state
        ) {
          window.history.back()
        }
      }, 0)
    }
  }, [dirty])

  const discardDraft = () => {
    const navigateAway = pendingNavigationRef.current
    pendingNavigationRef.current = false
    onCancel()
    if (navigateAway) {
      allowNavigationRef.current = true
      window.history.go(-2)
    }
  }

  useEffect(() => {
    if (confirmDiscard) keepEditingRef.current?.focus()
  }, [confirmDiscard])

  useEffect(() => {
    const dialog = formRef.current?.closest('dialog')
    if (!dialog) return
    const handleCancel = (event: Event) => {
      if (!dirty) return
      event.preventDefault()
      setConfirmDiscard(true)
    }
    dialog.addEventListener('cancel', handleCancel)
    return () => dialog.removeEventListener('cancel', handleCancel)
  }, [dirty])

  useEffect(() => {
    const host = mathHostRef.current
    if (!host) return

    MathfieldElement.fontsDirectory = null
    MathfieldElement.soundsDirectory = null

    const keyboard = getVirtualKeyboard()
    const keyboardHost = keyboardHostRef.current
    const previousKeyboardContainer = keyboard?.container ?? null
    // A native modal dialog renders in the top layer, so a body-mounted
    // keyboard sits behind it. Host the shared keyboard inside this dialog
    // for this editor only and restore the previous owner on unmount.
    if (keyboard && keyboardHost) {
      keyboard.container = keyboardHost
    }

    const mf = new MathfieldElement()
    mf.mathVirtualKeyboardPolicy = 'manual'
    mf.value = initialLatex
    mf.className = 'equation-mathlive-field'
    mf.setAttribute('aria-label', 'Visual mathematical equation editor')

    const handleInput = () => {
      setLatex(mf.value)
      setErrorMsg(null)
    }

    mf.addEventListener('input', handleInput)
    host.replaceChildren(mf)
    mathFieldRef.current = mf

    const focusTimer = window.requestAnimationFrame(() => {
      mf.focus()
    })

    return () => {
      window.cancelAnimationFrame(focusTimer)
      keyboardForwardCleanupRef.current?.()
      mf.removeEventListener('input', handleInput)
      if (mathFieldRef.current === mf) {
        mathFieldRef.current = null
      }
      mf.remove()

      const currentKeyboard = getVirtualKeyboard()
      if (currentKeyboard && keyboardHost && currentKeyboard.container === keyboardHost) {
        if (currentKeyboard.visible) currentKeyboard.hide()
        currentKeyboard.container = previousKeyboardContainer
      }
    }
  }, [initialLatex])

  const focusMathField = () => {
    const mf = mathFieldRef.current
    if (!mf || document.activeElement === mf) return
    mf.focus()
    // MathLive re-attaches its keyboard command listener on a 60ms timer after
    // focus(). A keycap pressed right away would send its command before the
    // mathfield is listening, so forward that first keyboard command here.
    keyboardForwardCleanupRef.current?.()
    const forward = (event: MessageEvent) => {
      if (event.source !== window) return
      const data = event.data as
        | { action?: string; command?: string | string[] }
        | null
      if (!data || data.action !== 'execute-command' || !data.command) return
      const selector = Array.isArray(data.command)
        ? data.command[0]
        : data.command
      if (selector === 'toggleVirtualKeyboard') return
      event.stopImmediatePropagation()
      cleanup()
      mf.executeCommand(
        data.command as unknown as Parameters<
          MathfieldElement['executeCommand']
        >[0],
      )
    }
    const timeout = window.setTimeout(() => cleanup(), 200)
    const cleanup = () => {
      window.removeEventListener('message', forward, true)
      window.clearTimeout(timeout)
      if (keyboardForwardCleanupRef.current === cleanup) {
        keyboardForwardCleanupRef.current = null
      }
    }
    keyboardForwardCleanupRef.current = cleanup
    window.addEventListener('message', forward, true)
  }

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
      if (!mountedRef.current) return
      if (!result.valid) {
        setErrorMsg(result.error ?? 'Please enter a valid mathematical equation.')
        return
      }
      onSubmitEquation(result.normalized_latex)
    } catch (err) {
      if (!mountedRef.current) return
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not validate equation with server.',
      )
    } finally {
      if (mountedRef.current) setIsValidating(false)
    }
  }

  const isEditMode = initialEquation !== null

  return (
    <form
      className="dialog-surface equation-editor-surface"
      ref={formRef}
      onSubmit={handleSubmit}
    >
      <div className="equation-editor-body">
      <div className="dialog-header equation-editor-header">
        <div>
          <h2 id={titleId}>
            {isEditMode ? 'Edit equation' : 'Insert an equation'}
          </h2>
          <p className="muted-copy">
            Type naturally or pick notation symbols, then place it on the board.
          </p>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close equation editor"
          title="Close equation editor"
          onClick={() => {
            if (dirty) setConfirmDiscard(true)
            else onCancel()
          }}
          disabled={isValidating}
        >
          <Icon name="close" size={16} />
        </button>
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
        <span className="equation-field-label">Equation</span>
        <div ref={mathHostRef} className="equation-mathlive-host" />
      </div>

      <div className="equation-input-block">
        <label htmlFor="equation-raw-latex" className="equation-field-label">
          LaTeX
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

      {confirmDiscard ? (
        <div className="editor-inline-confirm" role="status">
          <span>Discard this equation without adding it to the board?</span>
          <button type="button" className="btn btn-secondary btn-xs" onClick={discardDraft}>
            Discard
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            ref={keepEditingRef}
            onClick={() => {
              pendingNavigationRef.current = false
              setConfirmDiscard(false)
            }}
          >
            Keep editing
          </button>
        </div>
      ) : null}
      </div>

      <div className="dialog-actions equation-editor-actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (dirty) setConfirmDiscard(true)
            else onCancel()
          }}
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
      <div
        ref={keyboardHostRef}
        className="equation-keyboard-dock"
        data-equation-keyboard-dock
        onPointerDownCapture={focusMathField}
      />
    </form>
  )
}

export function EquationEditor({
  open,
  token,
  initialEquation,
  onSubmitEquation,
  onClose,
}: EquationEditorProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
      if (!dialog.open) {
        dialog.showModal()
      }
      return () => {
        if (trigger?.isConnected) trigger.focus()
      }
    }
    if (dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleClose = () => {
      dialog.returnValue = ''
      onCloseRef.current()
    }

    dialog.addEventListener('close', handleClose)

    let pressedOutside = false
    const isOutside = (event: PointerEvent) => {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('.ML__keyboard, #mathlive-suggestion-popover')
      ) {
        return false
      }
      const rect = dialog.getBoundingClientRect()
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
    }

    const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype
    const onPointerDown = (event: PointerEvent) => {
      if (supportsClosedBy) return
      pressedOutside = isOutside(event)
    }
    const onPointerUp = (event: PointerEvent) => {
      if (supportsClosedBy) return
      if (pressedOutside && isOutside(event)) {
        const cancel = new Event('cancel', { cancelable: true })
        if (dialog.dispatchEvent(cancel)) dialog.close()
      }
      pressedOutside = false
    }

    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !dialog.open) return
      event.preventDefault()
      event.stopPropagation()
      const cancel = new Event('cancel', { cancelable: true })
      if (dialog.dispatchEvent(cancel)) dialog.close()
    }

    dialog.addEventListener('pointerdown', onPointerDown)
    dialog.addEventListener('pointerup', onPointerUp)
    dialog.addEventListener('keydown', onEscape, true)

    return () => {
      dialog.removeEventListener('close', handleClose)
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
      dialog.removeEventListener('keydown', onEscape, true)
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      className="classroom-dialog equation-editor-dialog"
    >
      {open ? (
        <EquationEditorForm
          key={initialEquation ? initialEquation.id : 'new-equation'}
          titleId={titleId}
          token={token}
          initialEquation={initialEquation}
          onSubmitEquation={onSubmitEquation}
          onCancel={() => {
            if (dialogRef.current?.open) {
              dialogRef.current.close()
            } else {
              onClose()
            }
          }}
        />
      ) : null}
    </dialog>
  )
}
