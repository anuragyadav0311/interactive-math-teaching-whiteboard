import type { ReactNode } from 'react'

interface EditorSectionProps {
  title: string
  /** One line saying what the section changes, not how the control works. */
  hint?: string
  children: ReactNode
  /** Only for the section a first-time user needs; everything else stays shut. */
  defaultOpen?: boolean
}

/**
 * A collapsible group of advanced settings.
 *
 * Native `<details>`/`<summary>` on purpose: it is keyboard operable, announces
 * its own expanded state, and needs no ARIA to work with a screen reader. The
 * editors keep every advanced control inside one of these so the basic flow —
 * type, expression, colour, preview, Add to board — is all that is open.
 */
export function EditorSection({ title, hint, children, defaultOpen = false }: EditorSectionProps) {
  return (
    <details className="editor-section" open={defaultOpen || undefined} data-editor-section={title}>
      <summary className="editor-section-summary">
        <span className="editor-section-chevron" aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 10 10" focusable="false">
            <path d="M3 1.5 7 5l-4 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </span>
        <span className="editor-section-title">{title}</span>
        {hint ? <span className="editor-section-hint">{hint}</span> : null}
      </summary>
      <div className="editor-section-body">{children}</div>
    </details>
  )
}
