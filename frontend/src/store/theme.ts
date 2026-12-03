/**
 * Theme resolution and persistence.
 *
 * The first visit follows the operating system; an explicit choice is remembered
 * and wins from then on. Kept pure so the precedence rules are testable.
 */

export type Theme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'math-classroom-theme'

export function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark'
}

/**
 * Precedence: an explicit stored choice, then the OS preference, then light.
 * A corrupt stored value is ignored rather than breaking the page.
 */
export function resolveInitialTheme(stored: unknown, prefersDark: boolean): Theme {
  if (isTheme(stored)) return stored
  return prefersDark ? 'dark' : 'light'
}

export function nextTheme(theme: Theme): Theme {
  return theme === 'dark' ? 'light' : 'dark'
}

export function applyTheme(theme: Theme, root: HTMLElement): void {
  root.dataset.theme = theme
  root.style.colorScheme = theme
}
