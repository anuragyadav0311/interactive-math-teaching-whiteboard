import { useContext } from 'react'
import { ThemeContext, type ThemeContextValue } from './themeContext.ts'

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext)
}
