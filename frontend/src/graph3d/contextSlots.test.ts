import { describe, expect, it } from 'vitest'
import { BOARD_CONTEXT_LIMIT, LIVE_CONTEXT_LIMIT, ContextSlots } from './contextSlots.ts'

describe('bounded 3D context leases', () => {
  it('queues more board views than fit while preserving editor and full-screen slots', () => {
    const slots = new ContextSlots()
    const granted: string[] = []
    const request = (name: string, priority = false) => slots.request(priority, () => granted.push(name))
    const releases = Array.from({ length: 9 }, (_, index) => request('board-'+index))
    expect(granted).toHaveLength(BOARD_CONTEXT_LIMIT)
    const editor = request('editor', true)
    request('full-screen', true)
    expect(granted).toHaveLength(LIVE_CONTEXT_LIMIT)
    releases[6]() // remove a queued view
    editor()
    expect(granted).toHaveLength(LIVE_CONTEXT_LIMIT)
    releases[0]()
    expect(granted).not.toContain('board-6')
    releases[1]()
    expect(granted).toContain('board-7')
  })
})
