import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Stylesheet structure checks.
 *
 * A selector left dangling — a selector line with no `{` — silently swallows the
 * *next* rule. That is not hypothetical: `[data-theme='dark'] .chip-btn.is-active,`
 * was followed by a stray `[data-theme='dark']` line, so the whole `.page-shell`
 * rule became dark-theme-only *and* inherited `min-block-size: 100dvh` onto the
 * active chip. On the sign-in page that stretched the tab group to a full
 * viewport and pushed the form out of sight.
 *
 * These checks read the stylesheet as structure (brace depth, selector lines,
 * dark scoping) rather than matching arbitrary text, so they fail on the class of
 * mistake rather than on one spelling of it.
 */

// The test lives in src/, next to the stylesheet it inspects.
const SRC = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(SRC, 'App.css'), 'utf8')

/** Strip comments and string literals so braces and commas can be counted. */
function stripNoise(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
}

const lines = stripNoise(css).split('\n')

describe('selectors are well formed', () => {
  it('no selector line is left dangling', () => {
    let depth = 0
    const violations: string[] = []

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      const trimmed = line.trim()
      if (!trimmed) continue

      if (depth === 0) {
        // At the top level, a line is either a selector (ends with `{` or `,`)
        // or an at-rule. Anything else means a selector lost its block.
        const isSelector = trimmed.endsWith('{') || trimmed.endsWith(',')
        const isAtRule = trimmed.startsWith('@')
        if (!isSelector && !isAtRule) {
          violations.push(`line ${index + 1}: ${JSON.stringify(line)}`)
        }
      }

      for (const character of trimmed) {
        if (character === '{') depth += 1
        else if (character === '}') depth = Math.max(0, depth - 1)
      }
    }

    expect(violations).toEqual([])
  })

  it('braces are balanced', () => {
    let depth = 0
    for (const line of lines) {
      for (const character of line) {
        if (character === '{') depth += 1
        else if (character === '}') depth -= 1
        expect(depth).toBeGreaterThanOrEqual(0)
      }
    }
    expect(depth).toBe(0)
  })
})

describe('theme scoping', () => {
  it('a dark-theme rule only targets dark-theme selectors', () => {
    // Collect every rule whose selector list mentions [data-theme and check that
    // each of its selectors is scoped to that theme.
    const violations: string[] = []
    const blocks = stripNoise(css).split('}')
    for (const block of blocks) {
      if (!block.includes('[data-theme')) continue
      const selector = block.slice(0, block.indexOf('{'))
      if (!selector.includes('{') && !selector.includes('[data-theme')) continue
      const parts = selector
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
      for (const part of parts) {
        // A selector that mentions the theme without being scoped by it (e.g.
        // a bare `.page-shell` in the same list) is the bug this guards.
        if (!part.includes('[data-theme')) violations.push(part)
      }
    }
    expect(violations).toEqual([])
  })

  it('the page shell is defined for both themes, not only dark', () => {
    // The shell provides the full-height flex column the whole app relies on.
    const rule = /(^|\n)\.page-shell\s*\{/.test(css)
    expect(rule).toBe(true)
    expect(css).not.toMatch(/\[data-theme='dark'\]\s+\.page-shell\s*\{/)
  })
})

describe('the auth tabs stay compact', () => {
  it('the chip has a small minimum height, not a viewport one', () => {
    const chipRule = css.slice(css.indexOf('.chip-btn {'))
    const body = chipRule.slice(0, chipRule.indexOf('}'))
    expect(body).toContain('min-block-size: 30px')
    expect(body).not.toContain('100dvh')
  })

  it('the tab group is a horizontal inline-flex strip', () => {
    const tabsRule = css.slice(css.indexOf('.auth-mode-tabs {'))
    const body = tabsRule.slice(0, tabsRule.indexOf('}'))
    expect(body).toContain('display: inline-flex')
    expect(body).toContain('align-self: flex-start')
  })
})
