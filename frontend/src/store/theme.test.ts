import { describe, expect, it } from 'vitest'
import { applyTheme, isTheme, nextTheme, resolveInitialTheme } from './theme.ts'

describe('theme resolution', () => {
  it('prefers an explicit stored choice over the OS preference', () => {
    expect(resolveInitialTheme('light', true)).toBe('light')
    expect(resolveInitialTheme('dark', false)).toBe('dark')
  })

  it('follows the OS when nothing is stored', () => {
    expect(resolveInitialTheme(null, true)).toBe('dark')
    expect(resolveInitialTheme(null, false)).toBe('light')
  })

  it('ignores a corrupt stored value instead of breaking the page', () => {
    expect(resolveInitialTheme('purple', true)).toBe('dark')
    expect(resolveInitialTheme(42, false)).toBe('light')
    expect(resolveInitialTheme(undefined, false)).toBe('light')
  })

  it('recognises only the two themes', () => {
    expect(isTheme('dark')).toBe(true)
    expect(isTheme('light')).toBe(true)
    expect(isTheme('system')).toBe(false)
  })
})

describe('toggling', () => {
  it('flips between the two themes', () => {
    expect(nextTheme('light')).toBe('dark')
    expect(nextTheme('dark')).toBe('light')
  })
})

describe('applying', () => {
  it('writes the theme onto the root element so every surface follows', () => {
    // No DOM environment here: a minimal stand-in is enough because applyTheme
    // only touches `dataset` and `style`.
    const root = { dataset: {}, style: {} } as unknown as HTMLElement
    applyTheme('dark', root)
    expect(root.dataset.theme).toBe('dark')
    // Also informs the UA so form controls and scrollbars match.
    expect(root.style.colorScheme).toBe('dark')

    applyTheme('light', root)
    expect(root.dataset.theme).toBe('light')
    expect(root.style.colorScheme).toBe('light')
  })
})
