import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useInspector } from '../Inspector/inspectorContext.tsx'
import { Icon, type IconName } from '../ui/Icon.tsx'

export interface BoardMenuAction {
  key: string
  icon: IconName
  label: string
  run: () => void
}

/** A disclosure in the existing properties column, not a vendor popover.
 * Its panel occupies real layout height as it opens, without changing
 * Excalidraw's native tool, selection, or mobile shape-properties state.
 */
export function WorkspaceBoardMenu({ actions }: { actions: readonly BoardMenuAction[] }) {
  const { dockAnchor } = useInspector()
  const [open, setOpen] = useState(false)
  const [mount] = useState(() => {
    const node = document.createElement('div')
    node.className = 'workspace-board-menu-host'
    return node
  })
  const id = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    if (!dockAnchor) return
    dockAnchor.prepend(mount)
    return () => { if (mount.parentElement === dockAnchor) mount.remove() }
  }, [dockAnchor, mount])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      // Properties remain interactive while open; moving them on pointerdown
      // would swallow the very click that was meant to change the setting.
      if (!dockAnchor?.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (mount.contains(document.activeElement)) triggerRef.current?.focus({ preventScroll: true })
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [dockAnchor, mount, open])

  return createPortal(
    <div className="workspace-board-menu" data-open={open} onPointerDown={event => event.stopPropagation()}>
      <button
        ref={triggerRef} id={`${id}-trigger`} type="button" className="workspace-board-menu-trigger"
        aria-label="Board menu" aria-expanded={open} aria-controls={id}
        title="Board menu" onClick={() => setOpen(previous => !previous)}
      >
        <Icon name="menu" size={18} />
      </button>
      <div className="workspace-board-menu-reveal" id={id} inert={!open} aria-hidden={!open}>
        <div className="workspace-board-menu-clip">
          <div className="workspace-board-menu-panel" role="group" aria-labelledby={`${id}-trigger`}>
            {actions.map(action => (
              <button key={action.key} type="button" className="workspace-board-menu-item" onClick={() => {
                setOpen(false)
                triggerRef.current?.focus({ preventScroll: true })
                action.run()
              }}>
                <Icon name={action.icon} size={17} />
                <span>{action.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>,
    mount,
  )
}
