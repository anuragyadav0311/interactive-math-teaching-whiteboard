import { useEffect, useId, useRef } from 'react'

export type GraphKindChoice = '2d' | '3d'

interface AddGraphDialogProps {
  open: boolean
  onChoose: (kind: GraphKindChoice) => void
  onClose: () => void
}

/**
 * The single "Add graph" entry point.
 *
 * The board used to offer two separate buttons — `+ Graph` and `+ 3D` — which
 * asked a first-time user to know that a "3D graph" is a different kind of
 * document before they had seen either. One button, one question ("what do you
 * want to draw?"), then the matching editor opens at a valid starting point.
 */
export function AddGraphDialog({ open, onChoose, onClose }: AddGraphDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  // `showModal()` moves focus into the dialog, and closing it leaves focus on
  // `<body>`: a keyboard teacher who pressed Escape lost their place in the
  // rail. The trigger is captured before the dialog takes focus and restored
  // when it closes.
  const triggerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      const active = document.activeElement
      triggerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
      if (!dialog.open) {
        dialog.showModal()
        // `showModal` focuses the first focusable control; name it so the
        // dialog always opens on the question it asks.
        dialog.querySelector<HTMLElement>('.add-graph-option')?.focus()
      }
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const handleClose = () => {
      onCloseRef.current()
      const trigger = triggerRef.current
      triggerRef.current = null
      if (trigger?.isConnected) trigger.focus()
    }
    dialog.addEventListener('close', handleClose)
    return () => dialog.removeEventListener('close', handleClose)
  }, [])

  return (
    <dialog ref={dialogRef} className="classroom-dialog add-graph-dialog" closedby="any" aria-labelledby={titleId}>
      {open ? (
        <div className="dialog-surface">
          <header className="dialog-header">
            <h2 id={titleId}>Add graph</h2>
            <p className="muted-copy">
              Choose what the class should see. You can add more curves or objects once it is on the
              board.
            </p>
          </header>

          <div className="add-graph-options">
            <button type="button" className="add-graph-option" onClick={() => onChoose('2d')}>
              <Graph2DArt />
              <span className="add-graph-option-name">2D graph</span>
              <span className="add-graph-option-hint">
                Curves on x and y axes — a line, <span aria-hidden="true">y = sin(x)</span>
                <span className="sr-only">y equals sine of x</span>, or a curve with a restricted domain.
              </span>
            </button>

            <button type="button" className="add-graph-option" onClick={() => onChoose('3d')}>
              <Scene3DArt />
              <span className="add-graph-option-name">3D scene</span>
              <span className="add-graph-option-hint">
                Surfaces, space curves, points and planes in three dimensions — with one camera you can orbit.
              </span>
            </button>
          </div>

          <footer className="dialog-actions">
            <button type="button" className="btn btn-ghost" onClick={() => dialogRef.current?.close()}>
              Cancel
            </button>
          </footer>
        </div>
      ) : null}
    </dialog>
  )
}

function Graph2DArt() {
  return (
    <svg className="add-graph-option-art" viewBox="0 0 220 84" aria-hidden="true" focusable="false">
      <rect x="10" y="8" width="200" height="68" rx="8" fill="none" stroke="currentColor" strokeOpacity="0.18" />
      <g stroke="currentColor" strokeOpacity="0.22" strokeWidth="0.8">
        <path d="M18 42h184M18 24h184M18 60h184M56 12v60M94 12v60M132 12v60M170 12v60" />
      </g>
      <path d="M18 42h184" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.5" />
      <path d="M110 12v60" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.5" />
      <path d="M20 62C46 62 62 20 94 20s44 32 68 32 30-16 38-24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}

function Scene3DArt() {
  return (
    <svg className="add-graph-option-art" viewBox="0 0 220 84" aria-hidden="true" focusable="false">
      <path d="M110 70 30 48M110 70l80-22M110 70V20" stroke="currentColor" strokeOpacity="0.32" strokeWidth="1.1" fill="none" />
      <g fill="none" stroke="currentColor" strokeOpacity="0.55">
        <ellipse cx="110" cy="58" rx="58" ry="18" />
        <ellipse cx="110" cy="48" rx="42" ry="13" />
        <ellipse cx="110" cy="39" rx="26" ry="8" />
      </g>
      <path d="M110 26c20 0 30 8 30 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="140" cy="42" r="3.2" fill="currentColor" />
    </svg>
  )
}
