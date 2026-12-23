/** Dependency-free regression tests for the disposable browser harness.
 * Run: node --test e2e/lib/cdp-navigation.test.mjs
 * Real beforeunload and restart receipts are also exercised in graph.spec.mjs.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PageSession } from './cdp.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))
const url = 'http://127.0.0.1:12345/disposable'
const frameId = 'main-frame', loaderId = 'new-loader'
const sessionId = 'fixture-page'
function fake() {
  const listeners = new Set(), calls = []
  let resolveNavigate, rejectNavigate
  const reply = new Promise((resolve, reject) => { resolveNavigate = resolve; rejectNavigate = reject })
  const connection = {
    on(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    send(method, params, session, timeout) {
      calls.push({ method, params, session, timeout })
      if (method === 'Page.navigate') return reply
      return Promise.resolve({})
    },
  }
  const page = new PageSession(connection, { sessionId, targetId: 'fixture-target' })
  const emit = (method, params, session = sessionId) => {
    for (const listener of [...listeners]) listener({method,params,sessionId:session})
  }
  const load = (frame = frameId, loader = loaderId, session = sessionId) =>
    emit('Page.lifecycleEvent', {name:'load',frameId:frame,loaderId:loader}, session)
  return {page,listeners,calls,emit,load,resolveNavigate,rejectNavigate}
}
const navReply = {frameId,loaderId}
function dialogs(f) {return f.calls.filter(x=>x.method==='Page.handleJavaScriptDialog').map(x=>x.params.accept)}

test('navigation waits for the matching new loader, not other frame/session/old load', async () => {
  const f=fake()
  let finished=false
  const navigation=f.page.navigate(url).then(()=>{finished=true})
  f.resolveNavigate(navReply)
  f.load(frameId,'old-loader')
  f.load('iframe',loaderId)
  f.load(frameId,loaderId,'another-context')
  f.emit('Page.loadEventFired',{})
  await tick(); assert.equal(finished,false)
  f.load()
  await navigation
  assert.equal(f.listeners.size,0)
  assert.equal(finished,true)
})

test('load received before command reply is correlated to the exact loader', async () => {
  const f=fake()
  const navigation=f.page.navigate(url)
  f.load()
  f.resolveNavigate(navReply)
  await navigation
  assert.equal(f.listeners.size,0)
})

test('same-document navigation has no fresh loader to wait for', async () => {
  const f=fake()
  const navigation=f.page.navigate(url)
  f.resolveNavigate({frameId})
  await navigation
  assert.equal(f.listeners.size,0)
})

test('protocol navigation errorText is not ignored', async () => {
  const f=fake()
  const navigation=f.page.navigate(url)
  f.resolveNavigate({...navReply,errorText:'net::ERR_ABORTED'})
  await assert.rejects(navigation,/Page.navigate failed: net::ERR_ABORTED/)
  assert.equal(f.listeners.size,0)
})

test('unexpected beforeunload is declined promptly, never silently accepted', async () => {
  const f=fake()
  const navigation=f.page.navigate(url)
  f.emit('Page.javascriptDialogOpening',{type:'beforeunload',message:'not logged'})
  await assert.rejects(navigation,/Unexpected beforeunload dialog during Page.navigate/)
  assert.deepEqual(dialogs(f),[false])
  assert.equal(f.listeners.size,0)
  f.resolveNavigate({...navReply,errorText:'net::ERR_ABORTED'})
})

test('dialog diagnostic survives the navigate errorText/response race', async () => {
  const f=fake()
  const navigation=f.page.navigate(url)
  f.emit('Page.javascriptDialogOpening',{type:'beforeunload'})
  f.resolveNavigate({...navReply,errorText:'net::ERR_ABORTED'})
  await assert.rejects(navigation,/Unexpected beforeunload dialog during Page.navigate/)
  assert.deepEqual(dialogs(f),[false])
  assert.equal(f.listeners.size,0)
})

test('only the explicit leave-anyway scenario accepts beforeunload', async () => {
  const f=fake()
  const navigation=f.page.navigate(url,{allowBeforeUnload:true})
  f.emit('Page.javascriptDialogOpening',{type:'beforeunload'})
  f.resolveNavigate(navReply);f.load()
  await navigation
  assert.deepEqual(dialogs(f),[true])
  assert.equal(f.listeners.size,0)
})

test('allowing beforeunload never accepts a different dialog', async () => {
  const f=fake()
  const navigation=f.page.navigate(url,{allowBeforeUnload:true})
  f.emit('Page.javascriptDialogOpening',{type:'confirm'},'unrelated')
  f.emit('Page.javascriptDialogOpening',{type:'confirm'})
  await assert.rejects(navigation,/Unexpected confirm dialog/)
  assert.deepEqual(dialogs(f),[false])
  assert.equal(f.listeners.size,0)
  f.resolveNavigate(navReply)
})

test('specific detach retires navigation; other page detach does not', async () => {
  const f=fake()
  let finished=false
  const navigation=f.page.navigate(url).finally(()=>{finished=true})
  f.emit('Target.detachedFromTarget',{sessionId:'different-context'},'browser')
  await tick(); assert.equal(finished,false)
  f.emit('Target.detachedFromTarget',{sessionId},'browser')
  await assert.rejects(navigation,/session retired during navigation/)
  assert.equal(f.listeners.size,0)
  f.resolveNavigate(navReply)
})

test('closing a page retires its scoped listener and pending navigation', async () => {
  const f=fake()
  const navigation=f.page.navigate(url)
  const retired=assert.rejects(navigation,/session retired during navigation/)
  await f.page.close()
  await retired
  assert.equal(f.listeners.size,0)
  assert(f.calls.some(x=>x.method==='Target.disposeBrowserContext'))
  f.resolveNavigate(navReply)
})

test('rejected command cleans its navigation listener', async () => {
  const f=fake()
  const navigation=f.page.navigate(url)
  f.rejectNavigate(new Error('test command timed out'))
  await assert.rejects(navigation,/test command timed out/)
  assert.equal(f.listeners.size,0)
})

test('concurrent navigation cannot consume the other navigation receipt', async () => {
  const f=fake()
  const navigation=f.page.navigate(url)
  await assert.rejects(f.page.navigate(url),/navigation is already pending/)
  f.resolveNavigate(navReply);f.load()
  await navigation
  assert.equal(f.listeners.size,0)
})

test('missing load reaches bounded handoff only for its committed main document', async (t) => {
  t.mock.timers.enable({ apis:['setTimeout'] })
  const f=fake()
  const navigation=f.page.navigate(url)
  f.resolveNavigate(navReply)
  f.emit('Page.frameNavigated',{frame:{id:frameId,loaderId}})
  await tick()
  t.mock.timers.tick(15_000)
  await navigation
  assert.equal(f.listeners.size,0)
})

test('missing load cannot hand an uncommitted or stale loader to readiness checks', async (t) => {
  t.mock.timers.enable({ apis:['setTimeout'] })
  const f=fake()
  const navigation=f.page.navigate(url)
  const failed=assert.rejects(navigation,/did not commit its expected loader/)
  f.resolveNavigate(navReply)
  f.emit('Page.frameNavigated',{frame:{id:frameId,loaderId:'old-loader'}})
  await tick()
  t.mock.timers.tick(15_000)
  await failed
  assert.equal(f.listeners.size,0)
})
