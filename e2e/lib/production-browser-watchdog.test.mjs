import assert from 'node:assert/strict'
import {test} from 'node:test'
import {productionBrowserBudget,startProductionBrowserWatchdog} from './production-browser-watchdog.mjs'

test('bounded whole-suite production budget defaults to ten minutes, rejects invalid values and caps overrides',()=>{
  for(const v of [undefined,null,'',0,-1,'NaN','Infinity','not-a-number']) assert.equal(productionBrowserBudget(v),10)
  assert.equal(productionBrowserBudget('0.5'),0.5)
  assert.equal(productionBrowserBudget('20'),20)
  assert.equal(productionBrowserBudget('300'),30)
})

test('whole-suite deadline invokes its cleanup callback exactly once at 600 seconds',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const calls=[]
  const watch=startProductionBrowserWatchdog(undefined,minutes=>calls.push(minutes))
  assert.equal(watch.minutes,10)
  t.mock.timers.tick(599_999);assert.deepEqual(calls,[])
  t.mock.timers.tick(1);assert.deepEqual(calls,[10])
  watch.cancel();t.mock.timers.tick(600_000)
  assert.deepEqual(calls,[10])
})

test('completed suite cancels its deadline; a short explicit verification has a bounded deadline',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let called=0
  const watch=startProductionBrowserWatchdog('0.5',()=>called++)
  t.mock.timers.tick(29_999);assert.equal(called,0)
  watch.cancel();watch.cancel();t.mock.timers.tick(60_000);assert.equal(called,0)
  startProductionBrowserWatchdog('0.001',()=>called++)
  t.mock.timers.tick(59);assert.equal(called,0)
  t.mock.timers.tick(1);assert.equal(called,1)
})
