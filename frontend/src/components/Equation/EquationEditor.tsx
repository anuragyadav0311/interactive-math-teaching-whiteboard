import { MathfieldElement } from 'mathlive'
import 'mathlive/fonts.css'
import { Icon } from '../ui/Icon.tsx'
import {
  useCallback,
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

function getVirtualKeyboard() {
  return window.mathVirtualKeyboard ?? null
}

// MathLive exposes a container for the keyboard. Its pinned version still
// creates these two auxiliary panels under body; keep them in the same native
// modal while the field is mounted, without changing their content or behavior.
const MATHLIVE_SHARED_PANELS = ['mathlive-suggestion-popover', 'mathlive-environment-popover']

function adoptMathLivePanels(dialog: HTMLDialogElement) {
  const moved = new Set<HTMLElement>()
  const adopt = () => {
    for (const id of MATHLIVE_SHARED_PANELS) {
      const panel = document.getElementById(id)
      if (panel?.parentElement === document.body) {
        dialog.append(panel)
        moved.add(panel)
      }
    }
  }
  const observer = new MutationObserver(adopt)
  observer.observe(document.body, { childList: true })
  adopt()
  return () => {
    observer.disconnect()
    for (const panel of moved) if (panel.parentElement === dialog) document.body.append(panel)
  }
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
  const [keyboardVisible, setKeyboardVisible] = useState(false)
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

  const focusMathField = useCallback(() => {
    const mf = mathFieldRef.current
    if (!mf || document.activeElement === mf) return
    mf.focus()
    getVirtualKeyboard()?.connect()
    // MathLive re-attaches its keyboard command listener on a 60ms timer after
    // focus(). A keycap pressed right away would send its command before the
    // mathfield is listening, so forward that first keyboard command here.
    keyboardForwardCleanupRef.current?.()
    const forward = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return
      const data = event.data as
        | { type?: string; action?: string; command?: string | string[] }
        | null
      if (!data || data.type !== 'mathlive#virtual-keyboard-message' || data.action !== 'execute-command' || !data.command) return
      const selector = Array.isArray(data.command)
        ? data.command[0]
        : data.command
      if (selector === 'toggleVirtualKeyboard' || selector === 'hideVirtualKeyboard') return
      event.stopImmediatePropagation()
      cleanup()
      mf.executeCommand(
        data.command as unknown as Parameters<
          MathfieldElement['executeCommand']
        >[0],
      )
    }
    const timeout = window.setTimeout(() => cleanup(), 120)
    const cleanup = () => {
      window.removeEventListener('message', forward, true)
      window.clearTimeout(timeout)
      if (keyboardForwardCleanupRef.current === cleanup) {
        keyboardForwardCleanupRef.current = null
      }
    }
    keyboardForwardCleanupRef.current = cleanup
    window.addEventListener('message', forward, true)
  }, [])

  useEffect(() => {
    const host = mathHostRef.current
    if (!host) return

    MathfieldElement.fontsDirectory = null
    MathfieldElement.soundsDirectory = null

    const keyboard = getVirtualKeyboard()
    const keyboardHost = keyboardHostRef.current
    const previousKeyboardContainer = keyboard?.container ?? null
    const previousLayouts = keyboard?.layouts
    const dialog = formRef.current?.closest('dialog')
    const restorePanels = dialog ? adoptMathLivePanels(dialog) : null
    const updateKeyboard = () => {
      setKeyboardVisible(Boolean(keyboard?.visible))
      if (!keyboard?.visible) keyboardForwardCleanupRef.current?.()
    }
    // A native modal dialog renders in the top layer, so a body-mounted
    // keyboard sits behind it. Host the shared keyboard inside this dialog
    // for this editor only and restore the previous owner on unmount.
    if (keyboard && keyboardHost) {
      keyboard.container = keyboardHost
      keyboard.layouts = ['numeric', 'symbols', 'alphabetic', 'greek']
      keyboard.addEventListener('virtual-keyboard-toggle', updateKeyboard)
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

    // MathLive handles pointerdown on its own keyboard before React's delegated
    // listener. Restore field focus and connection at the window capture boundary.
    const onKeyboardPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && keyboardHost?.contains(event.target)) focusMathField()
    }
    window.addEventListener('pointerdown', onKeyboardPointer, true)

    // MathLive's native popover can acquire focus on pointerdown, then lose
    // it to the field's keyboard sink when the browser completes the click.
    // Restore focus to the actual open menu after that event, so its own
    // keyboard navigation and Escape handler remain reachable.
    const shadow = mf.shadowRoot
    let menuFocusFrame = 0
    let hadOpenMenu = false
    const focusOpenMenu = () => {
      if (menuFocusFrame) return
      menuFocusFrame = window.requestAnimationFrame(() => {
        menuFocusFrame = 0
        const menus = shadow?.querySelectorAll<HTMLElement>('menu[popover]:popover-open')
        const menu = menus?.[menus.length - 1]
        if (menu) {
          hadOpenMenu = true
          if (!menu.contains(shadow?.activeElement ?? null)) menu.focus({ preventScroll: true })
        } else if (hadOpenMenu) {
          hadOpenMenu = false
          if (dialog?.open && mf.isConnected) {
            mf.focus()
            // The menu's scrim suppresses focus events while closing. If that
            // leaves MathLive's internal focus flag out of step with the DOM,
            // focus its exposed keyboard-sink part to restore real key input.
            if (shadow?.activeElement?.getAttribute('part') !== 'keyboard-sink') {
              shadow?.querySelector<HTMLElement>('[part="keyboard-sink"]')?.focus({ preventScroll: true })
            }
          }
        }
      })
    }
    // The vendor removes the native popover before its close toggle bubbles
    // to the shadow root. Observe that removal and the actual selection event
    // as well, including nested mode-menu selections.
    const menuObserver = new MutationObserver(() => {
      if (hadOpenMenu || shadow?.querySelector('menu[popover]:popover-open')) focusOpenMenu()
    })
    const onMenuFocus = () => {
      if (shadow?.querySelector('menu[popover]:popover-open')) focusOpenMenu()
    }
    if (shadow) menuObserver.observe(shadow, { childList: true, subtree: true })
    mf.addEventListener('menu-select', focusOpenMenu)
    document.addEventListener('focusin', onMenuFocus, true)
    shadow?.addEventListener('toggle', focusOpenMenu, true)
    shadow?.addEventListener('pointerup', focusOpenMenu, true)
    shadow?.addEventListener('keydown', focusOpenMenu, true)

    const focusTimer = window.requestAnimationFrame(() => {
      mf.focus()
    })

    return () => {
      window.cancelAnimationFrame(focusTimer)
      window.cancelAnimationFrame(menuFocusFrame)
      menuObserver.disconnect()
      mf.removeEventListener('menu-select', focusOpenMenu)
      document.removeEventListener('focusin', onMenuFocus, true)
      shadow?.removeEventListener('toggle', focusOpenMenu, true)
      shadow?.removeEventListener('pointerup', focusOpenMenu, true)
      shadow?.removeEventListener('keydown', focusOpenMenu, true)
      window.removeEventListener('pointerdown', onKeyboardPointer, true)
      keyboardForwardCleanupRef.current?.()
      keyboard?.removeEventListener('virtual-keyboard-toggle', updateKeyboard)
      mf.removeEventListener('input', handleInput)
      if (mathFieldRef.current === mf) {
        mathFieldRef.current = null
      }
      mf.remove()

      const currentKeyboard = getVirtualKeyboard()
      if (currentKeyboard && keyboardHost && currentKeyboard.container === keyboardHost) {
        if (currentKeyboard.visible) currentKeyboard.hide()
        currentKeyboard.container = previousKeyboardContainer
        if (previousLayouts) currentKeyboard.layouts = previousLayouts
      }
      restorePanels?.()
    }
  }, [initialLatex, focusMathField])


  const toggleKeyboard = () => {
    const keyboard = getVirtualKeyboard()
    if (!keyboard) return
    if (keyboard.visible) keyboard.hide({ animate: false })
    else {
      mathFieldRef.current?.focus()
      keyboard.show({ animate: false })
    }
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
      data-keyboard-visible={keyboardVisible}
      onSubmit={handleSubmit}
    >
      <div className="equation-editor-primary">
        <div className="dialog-header equation-editor-header">
          <div>
            <h2 id={titleId}>
              {isEditMode ? 'Edit equation' : 'Insert an equation'}
            </h2>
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

        <div className="equation-main-fields">
          <div className="equation-input-block">
            <div className="equation-input-header">
              <span className="equation-field-label">Equation</span>
              <button type="button" className="btn btn-secondary btn-sm" aria-pressed={keyboardVisible} onClick={toggleKeyboard}>
                {keyboardVisible ? 'Hide keyboard' : 'Show keyboard'}
              </button>
            </div>
            <div ref={mathHostRef} className="equation-mathlive-host" />
          </div>
          <div className="equation-preview-box" aria-label="Live KaTeX preview">
            <span className="equation-preview-caption">Board Preview</span>
            <div className="equation-preview-math">
              <EquationRenderer latex={latex} displayMode />
            </div>
          </div>
        </div>
      </div>
      <div className="equation-editor-body">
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
        target.closest('.ML__keyboard, #mathlive-suggestion-popover, #mathlive-environment-popover, [popover]')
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
      if (event.key !== 'Escape' || event.isComposing || !dialog.open || event.defaultPrevented) return
      const field = dialog.querySelector<MathfieldElement>('math-field')
      const mathMenu = event.composedPath().some((node) => node instanceof HTMLElement && node.matches('[popover]:popover-open'))
        || field?.shadowRoot?.querySelector('[popover]:popover-open')
      if (mathMenu) {
        // Let MathLive dismiss its own menu, keeping the browser from also
        // delivering a native dialog cancel for the same Escape.
        event.preventDefault()
        return
      }
      const mathPanel = dialog.querySelector('#mathlive-suggestion-popover.is-visible, #mathlive-environment-popover.is-visible')
      if (mathPanel) {
        event.preventDefault()
        event.stopPropagation()
        // These panels follow the field's focus and cursor; blurring uses the
        // vendor's own dismissal lifecycle while preserving the draft.
        dialog.querySelector<HTMLInputElement>('#equation-raw-latex')?.focus({ preventScroll: true })
        return
      }
      const keyboard = getVirtualKeyboard()
      if (keyboard?.visible) {
        event.preventDefault()
        event.stopPropagation()
        const variantPanel = dialog.querySelector('.MLK__variant-panel.is-visible')
        const layer = dialog.querySelector('.MLK__layer.is-visible')
        if (variantPanel && layer?.id) {
          // The public layer-switch command also dismisses MathLive variants.
          // Switching to the same layer keeps the keyboard open.
          keyboard.executeCommand(['switchKeyboardLayer', layer.id])
          return
        }
        keyboard.hide({ animate: false })
        dialog.querySelector<MathfieldElement>('math-field')?.focus()
        return
      }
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
