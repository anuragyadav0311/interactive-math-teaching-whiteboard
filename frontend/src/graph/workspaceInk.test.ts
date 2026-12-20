import { describe, expect, it } from 'vitest'
import { workspaceInk } from './workspaceInk.ts'
import { annotationSvg } from '../services/annotationRaster.ts'

describe('live workspace ink', () => {
  it('makes only the native neutral adaptive, including existing stroke values', () => {
    expect(workspaceInk('#1e1e1e')).toBe('var(--workspace-neutral-ink, #1e1e1e)')
    expect(workspaceInk('#1E1E1E')).toBe('var(--workspace-neutral-ink, #1e1e1e)')
    for (const color of ['#ffffff', '#000000', '#1e1e1f', '#2563eb', '#e03131']) {
      expect(workspaceInk(color)).toBe(color)
    }
  })

  it('keeps the print rendering at the stored colour, without a live theme token', () => {
    const printed = annotationSvg({ kind: 'pen', color: '#1e1e1e', width: 4 }, [
      { x: 10, y: 20 }, { x: 30, y: 40 },
    ])
    expect(printed).toContain('stroke="#1e1e1e"')
    expect(printed).not.toContain('--workspace-neutral-ink')
  })
})
