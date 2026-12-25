import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Icon, type IconName } from '../ui/Icon.tsx'

const inspectorGlyphs = {
  '2D graph': 'graph', '3D scene': 'viewIso', Equation: 'function', Annotation: 'pencil', Drawing: 'pen', 'Math assist': 'sigma',
} as const satisfies Record<string, IconName>

export interface InspectorTab {
  id: string
  label: string
}

export interface InspectorFrameProps {
  kind: keyof typeof inspectorGlyphs
  title: string
  tabs: readonly InspectorTab[]
  active: string
  onTab: (id: string) => void
  onClose: () => void
  /** True only when the teacher opened the panel, so focus may move into it. */
  focusOnOpen?: boolean
  children: ReactNode
}

/**
 * The chrome every app-owned inspector shares: what is selected, which
 * categories apply to it, and one panel at a time. Categories are real tabs
 * with roving focus and arrow-key navigation, so the panel is usable from the
 * keyboard alone.
 */
export function InspectorFrame({
  kind,
  title,
  tabs,
  active,
  onTab,
  onClose,
  focusOnOpen = false,
  children,
}: InspectorFrameProps) {
  const frameId = useId()
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeIndex = Math.max(0, tabs.findIndex((tab) => tab.id === active))

  useEffect(() => {
    if (!focusOnOpen) return
    tabRefs.current[activeIndex]?.focus()
    // Only on open: tab switching keeps focus where the teacher put it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusOnOpen])

  const move = (next: number) => {
    const tab = tabs[(next + tabs.length) % tabs.length]
    if (!tab) return
    onTab(tab.id)
    tabRefs.current[(next + tabs.length) % tabs.length]?.focus()
  }

  return (
    <div className="workspace-inspector-frame" onPointerDown={(event) => event.stopPropagation()}>
      <header className="workspace-inspector-head">
        <span className="workspace-inspector-glyph"><Icon name={inspectorGlyphs[kind]} size={17} /></span>
        <div className="workspace-inspector-identity">
          <h2 className="workspace-inspector-title" id={`${frameId}-title`}>
            {title}
          </h2>
          {kind === 'Drawing' ? null : <p className="workspace-inspector-kind">{kind}</p>}
        </div>
        <button
          type="button"
          className="workspace-inspector-close"
          aria-label="Close inspector"
          title="Close inspector (Esc)"
          onClick={onClose}
        >
          <Icon name="close" size={16} />
        </button>
      </header>

      {tabs.length > 1 ? (
        <div className="workspace-inspector-tabs" role="tablist" aria-label={`${kind} categories`}>
          {tabs.map((tab, index) => {
            const selected = tab.id === active
            return (
              <button
                key={tab.id}
                ref={(node) => { tabRefs.current[index] = node }}
                type="button"
                role="tab"
                id={`${frameId}-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`${frameId}-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                className="workspace-inspector-tab"
                onClick={() => onTab(tab.id)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight') { event.preventDefault(); move(index + 1) }
                  if (event.key === 'ArrowLeft') { event.preventDefault(); move(index - 1) }
                  if (event.key === 'Home') { event.preventDefault(); move(0) }
                  if (event.key === 'End') { event.preventDefault(); move(tabs.length - 1) }
                }}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
      ) : null}

      <div
        className="workspace-inspector-panel"
        role="tabpanel"
        id={`${frameId}-panel-${active}`}
        aria-labelledby={tabs.length > 1 ? `${frameId}-tab-${active}` : undefined}
      >
        {children}
      </div>
    </div>
  )
}
