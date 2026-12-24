import { describe, expect, it } from 'vitest'
import {
  CURSOR_SEND_INTERVAL_MS,
  CURSOR_TTL_MS,
  cursorColorFor,
  clearEraserTrails,
  ERASER_TRAIL_MAX_POINTS,
  ERASER_TRAIL_TTL_MS,
  pruneCursors,
  removeCursor,
  retainOnlineCursors,
  shouldSendCursor,
  upsertCursor,
  type CursorMap,
} from './cursors.ts'

const cursor = (userId: string, updatedAt = 1000) => ({
  userId,
  userName: userId.toUpperCase(),
  x: 10,
  y: 20,
  updatedAt,
})

describe('cursor colours', () => {
  it('are stable for the same participant', () => {
    expect(cursorColorFor('usr_abc')).toBe(cursorColorFor('usr_abc'))
  })

  it('are deterministic across clients (pure function of the id)', () => {
    // Pinned: every client must colour the same participant identically without
    // the server sending a colour, so a change here is a visible contract change.
    expect(cursorColorFor('usr_abc')).toBe('#0ea5e9')
  })

  it('differ between participants', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
    const colours = new Set(ids.map(cursorColorFor))
    expect(colours.size).toBeGreaterThan(1)
  })
})

describe('cursor bookkeeping', () => {
  it('adds and replaces by user id', () => {
    let map: CursorMap = {}
    map = upsertCursor(map, cursor('a'))
    map = upsertCursor(map, { ...cursor('a'), x: 99, updatedAt: 2000 })
    expect(Object.keys(map)).toEqual(['a'])
    expect(map.a.x).toBe(99)
  })

  it('removes only the requested participant', () => {
    const map = upsertCursor(upsertCursor({}, cursor('a')), cursor('b'))
    const next = removeCursor(map, 'a')
    expect(Object.keys(next)).toEqual(['b'])
    expect(removeCursor(map, 'missing')).toBe(map)
  })

  it('drops cursors that have gone idle', () => {
    const map = upsertCursor(upsertCursor({}, cursor('old', 1000)), cursor('fresh', 9000))
    const next = pruneCursors(map, 10_000, CURSOR_TTL_MS)
    expect(Object.keys(next)).toEqual(['fresh'])
  })

  it('returns the same reference when nothing is stale', () => {
    const map = upsertCursor({}, cursor('a', 10_000))
    expect(pruneCursors(map, 10_100)).toBe(map)
  })

  it('drops cursors for participants who are no longer connected', () => {
    const map = upsertCursor(upsertCursor({}, cursor('a')), cursor('b'))
    const next = retainOnlineCursors(map, ['b'])
    expect(Object.keys(next)).toEqual(['b'])
    expect(retainOnlineCursors(map, ['a', 'b'])).toBe(map)
  })
})

describe('cursor throttling', () => {
  it('allows a frame once the interval has elapsed', () => {
    expect(shouldSendCursor(1000, 1000 + CURSOR_SEND_INTERVAL_MS)).toBe(true)
    expect(shouldSendCursor(1000, 1000 + CURSOR_SEND_INTERVAL_MS - 1)).toBe(false)
  })

  it('sends the first frame immediately', () => {
    expect(shouldSendCursor(0, Date.now())).toBe(true)
  })
})


it('keeps only bounded recent eraser samples in one coordinate frame, then releases without losing the named cursor',()=>{
  let map:CursorMap={}
  for(let i=0;i<40;i++)map=upsertCursor(map,{...cursor('a',1000+i*80),x:i,erasing:true})
  expect(map.a.eraseTrail?.length).toBeLessThanOrEqual(ERASER_TRAIL_MAX_POINTS)
  expect(map.a.eraseTrail?.every(p=>map.a.updatedAt-p.at<=ERASER_TRAIL_TTL_MS)).toBe(true)
  map=upsertCursor(map,{...cursor('a',4200),graphId:'graph',erasing:true})
  expect(map.a.eraseTrail).toHaveLength(1)
  map=pruneCursors(map,5200);expect(map.a.eraseTrail).toBeUndefined();expect(map.a.erasing).toBe(false)
  map=upsertCursor(map,{...cursor('a',5300),erasing:true});map=clearEraserTrails(map,id=>id==='a')
  expect(map.a.eraseTrail).toBeUndefined();expect(map.a.userId).toBe('a')
  map=upsertCursor(map,{...cursor('a',5400),erasing:true});map=upsertCursor(map,cursor('a',5480))
  expect(map.a.eraseTrail).toBeUndefined()
})
