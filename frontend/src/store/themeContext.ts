import { createContext } from 'react'
import type { Theme } from './theme.ts'

export interface ThemeContextValue {
  theme: Theme
  toggleTheme: (source?: HTMLElement) => void
}

/** Kept in its own module so the provider file only exports a component. */
export const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  toggleTheme: () => {},
})
