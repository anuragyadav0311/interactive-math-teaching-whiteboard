import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import {
  applyTheme,
  nextTheme,
  resolveInitialTheme,
  THEME_STORAGE_KEY,
  type Theme,
} from './theme.ts'
import { ThemeContext } from './themeContext.ts'

function readStoredTheme(): unknown {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY)
  } catch {
    return null
  }
}

function prefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/**
 * Applies the theme to <html> so every surface — not just the board — follows it.
 * The value is persisted so a reload keeps the choice.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() =>
    resolveInitialTheme(readStoredTheme(), prefersDark()),
  )
  const activeTransition = useRef<ViewTransition | null>(null)

  useLayoutEffect(() => {
    applyTheme(theme, document.documentElement)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Private mode / quota: the theme still applies for this session.
    }
  }, [theme])

  const toggleTheme = useCallback((source?: HTMLElement) => {
    const updateTheme = () => setTheme(nextTheme)
    if (
      !source ||
      typeof document.startViewTransition !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      activeTransition.current?.skipTransition()
      updateTheme()
      return
    }

    const { left, top, width, height } = source.getBoundingClientRect()
    const x = left + width / 2
    const y = top + height / 2
    const radius = Math.ceil(Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    ))
    const root = document.documentElement
    root.style.setProperty('--theme-wave-origin', `${x}px ${y}px`)
    root.style.setProperty('--theme-wave-radius', `${radius}px`)
    root.classList.add('theme-wave')

    // Commit the palette and themed components before the browser takes its new snapshot.
    const transition = document.startViewTransition(() => flushSync(updateTheme))
    activeTransition.current = transition
    const cleanup = () => {
      if (activeTransition.current !== transition) return
      activeTransition.current = null
      root.classList.remove('theme-wave')
      root.style.removeProperty('--theme-wave-origin')
      root.style.removeProperty('--theme-wave-radius')
    }
    void transition.ready.catch(() => {}) // The browser can skip a superseded transition.
    void transition.finished.then(cleanup, cleanup)
  }, [])

  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
