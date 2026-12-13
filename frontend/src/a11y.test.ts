import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Source guards for the M4 accessibility baseline.
 *
 * These are structural, not behavioural: the repo has no DOM test environment,
 * so "is there a skip link and does every page expose its target" is checked by
 * reading the tree, and the rendered behaviour is verified in a real browser.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)))
const read = (p: string) => readFileSync(join(SRC, p), 'utf8')

describe('keyboard bypass', () => {
  it('ships a skip link component', () => {
    expect(existsSync(join(SRC, 'components/SkipLink.tsx'))).toBe(true)
    expect(read('components/SkipLink.tsx')).toContain('href="#main-content"')
  })

  it('renders the skip link on every route', () => {
    const app = read('App.tsx')
    // The manual join page and deep links share one branch.
    expect(app.match(/<SkipLink \/>/g)?.length ?? 0).toBe(8)
  })

  it('gives every page a focusable main landmark to skip to', () => {
    for (const page of [
      'pages/Home.tsx',
      'pages/Dashboard.tsx',
      'pages/Login.tsx',
      'pages/Account.tsx',
      'pages/RoomEntry.tsx',
      'pages/VerifyEmail.tsx',
      'pages/ClassroomPage.tsx',
    ]) {
      const source = read(page)
      const mains = source.match(/<main /g)?.length ?? 0
      const targets = source.match(/<main id="main-content" tabIndex=\{-1\}/g)?.length ?? 0
      expect(targets, `${page} should tag every <main>`).toBe(mains)
      expect(mains, `${page} should render at least one <main>`).toBeGreaterThan(0)
    }
  })
})

describe('focus visibility', () => {
  const css = read('App.css')

  it('styles keyboard focus globally rather than per component', () => {
    const flat = css.replace(/\s+/g, ' ')
    expect(flat).toContain(
      ":where(a, button, input, select, textarea, summary, [tabindex]:not([tabindex='-1'])):focus-visible",
    )
    // The ring colour is a token so dark mode can raise it: the light accent is
    // only 2.4:1 against the dark page. Both themes must define it.
    expect(css).toContain('outline: 3px solid var(--focus-ring)')
    const roots = [...css.matchAll(/(:root|\[data-theme='dark'])\s*\{([\s\S]*?)\n\}/g)]
    expect(roots.length).toBeGreaterThanOrEqual(2)
    for (const [, selector, body] of roots) {
      expect(body, `${selector} defines --focus-ring`).toMatch(/--focus-ring:\s*#[0-9a-f]{6}/)
    }
  })

  it('keeps the skip link off-screen until it is focused', () => {
    expect(css).toContain('.skip-link:focus')
    expect(css).toMatch(/\.skip-link \{[^}]*inset-block-start: -100%/)
  })

  it('suppresses the focus ring only on the programmatic landmark target', () => {
    const suppressions = [...css.matchAll(/([^{}]+)\{[^}]*outline:\s*none/g)]
      .map((m) => m[1].trim().split('\n').pop()!.trim())
      .sort()
    expect(suppressions).toEqual(['#main-content:focus', '.equation-mathlive-field'])
  })
})
