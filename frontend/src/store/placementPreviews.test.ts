import { afterEach, expect, test, vi } from 'vitest'
import { PlacementPreviews } from './placementPreviews.ts'
import { TeachingViews } from './teachingViews.ts'

afterEach(()=>vi.useRealTimers())
const box = {x:10,y:25,width:520,height:420}
test('one leading and one most recent trailing drag; heartbeat cannot publish after final/revoke',()=>{
  vi.useFakeTimers()
  const send=vi.fn(), previews=new PlacementPreviews(()=>{})
  for(let i=0;i<60;i++)previews.offer('g',2,{...box,x:i},send)
  expect(send).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(160)
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.lastCall?.[0].box.x).toBe(59)
  vi.advanceTimersByTime(1300)
  expect(send).toHaveBeenCalledTimes(3)
  previews.end(true)
  expect(send.mock.lastCall?.[0].box).toBeNull()
  vi.advanceTimersByTime(5000)
  expect(send).toHaveBeenCalledTimes(4)
  expect(previews.get('g',2)).toBeNull()
})
test('partial moves are revision-scoped; another operation cannot cancel a current preview',()=>{
  vi.useFakeTimers()
  const previews=new PlacementPreviews(()=>{}), msg={graphId:'g',baseRevision:2,operationId:'one',box}
  previews.receive('a',msg)
  expect(previews.get('g',2)).toEqual(box)
  expect(previews.get('g',3)).toBeNull()
  previews.receive('b',{...msg,operationId:'two',box:{...box,x:50}})
  previews.receive('a',{...msg,box:null})
  expect(previews.get('g',2)?.x).toBe(50)
  previews.clear('a');expect(previews.get('g',2)?.x).toBe(50)
  previews.retain(['a']);expect(previews.get('g',2)).toBeNull()
  previews.receive('a',msg);vi.advanceTimersByTime(3501);expect(previews.get('g',2)).toBeNull()
})
test('teaching view streams a bounded series, settling exactly once and never across cancellation',()=>{
  vi.useFakeTimers();const stream=new TeachingViews(),send=vi.fn()
  for(let i=0;i<55;i++){stream.offer('g',finished=>send(i,finished));vi.advanceTimersByTime(10)}
  expect(send.mock.calls.filter(([,end])=>end)).toHaveLength(0)
  expect(send.mock.calls.length).toBeLessThanOrEqual(4)
  vi.advanceTimersByTime(400);expect(send.mock.lastCall).toEqual([54,true])
  stream.offer('g',send);stream.clear();vi.advanceTimersByTime(900)
  expect(send.mock.calls.filter(([,end])=>end)).toHaveLength(1)
})

test('a departing, cancelling or expired peer cannot end my simultaneous gesture', () => {
  vi.useFakeTimers()
  const previews = new PlacementPreviews(() => {}), send = vi.fn()
  const local = {...box, x: 77}
  const peer = {graphId: 'g', baseRevision: 2, operationId: 'theirs', box}
  previews.offer('g', 2, local, send)
  previews.receive('b', peer)
  previews.receive('b', {...peer, box: null})
  previews.receive('b', peer)
  previews.retain([])
  previews.receive('b', peer)
  vi.advanceTimersByTime(3600)
  expect(previews.get('g', 2)).toEqual(local)
  expect(send).toHaveBeenCalledTimes(4)
  previews.drop('g')
  expect(previews.get('g', 2)).toBeNull()
  vi.advanceTimersByTime(3600)
  expect(send).toHaveBeenCalledTimes(4)
})
