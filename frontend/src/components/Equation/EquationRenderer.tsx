import katex from 'katex'
import 'katex/dist/katex.min.css'
import { useMemo } from 'react'

interface EquationRendererProps {
  latex: string
  displayMode?: boolean
  className?: string
}

export function EquationRenderer({
  latex,
  displayMode = false,
  className = '',
}: EquationRendererProps) {
  const renderedHtml = useMemo(() => {
    const trimmed = latex.trim()
    if (!trimmed) return ''
    try {
      return katex.renderToString(trimmed, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      })
    } catch {
      return ''
    }
  }, [displayMode, latex])

  if (!renderedHtml) {
    return (
      <span className={`equation-katex-empty ${className}`.trim()}>
        Type an equation to preview…
      </span>
    )
  }

  return (
    <span
      className={`equation-katex-render ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: renderedHtml }}
    />
  )
}
