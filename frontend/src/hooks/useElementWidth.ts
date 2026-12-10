import { useEffect, useRef, useState } from 'react'

/**
 * The content width of an element, in CSS pixels.
 *
 * The 2D preview needs a *measured* width rather than a fixed one: `GraphCanvas`
 * maps pointer positions against the box it is given, so squeezing it with CSS
 * would put pan and zoom input under the wrong pixel. Measured at the source and
 * passed in, the plot is always exactly the size it claims.
 */
export function useElementWidth<T extends HTMLElement>(fallback = 320) {
  const ref = useRef<T | null>(null)
  const [width, setWidth] = useState(fallback)

  useEffect(() => {
    const element = ref.current
    if (!element) return undefined

    const measure = () => {
      const next = Math.round(element.getBoundingClientRect().width)
      if (next > 0) setWidth((current) => (current === next ? current : next))
    }

    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return [ref, width] as const
}
