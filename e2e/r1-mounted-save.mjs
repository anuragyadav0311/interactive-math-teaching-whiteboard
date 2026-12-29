// Real React root + controlled HTTP promises + Playwright's fake browser clock.
// All test fixtures are served by this ephemeral Vite instance only, never by the app.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FRONTEND_DIR } from './lib/stack.mjs'
const require=createRequire(join(FRONTEND_DIR,'package.json'))
const { createServer }=await import(pathToFileURL(require.resolve('vite')).href)
const { chromium }=require('playwright')
const virtual=join(FRONTEND_DIR,'__r1_hook.js')
const server=await createServer({root:FRONTEND_DIR,configFile:false,server:{host:'127.0.0.1',port:0},logLevel:'error',
 optimizeDeps:{include:['react','react-dom/client','react-dom']},
 plugins:[{name:'ephemeral-mounted-test',configureServer(s){s.middlewares.use((req,res,next)=>{if(req.url!=='/r1.html')return next();res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script type="module" src="/__r1_hook.js"></script>')})},resolveId(id){if(id==='/__r1_hook.js')return virtual},async load(id){if(id===virtual)return readFile(new URL('./fixtures/r1-hook-driver.js',import.meta.url),'utf8')}}]})
let browser, page
const results=[]
async function replaceAccountDuringSave(c,answer){
 await c.edit('B');await c.start('force1');await c.countIs(1);await c.edit('C')
 await c.cmd('account');await c.ready('R');await c.answer(answer);await c.result(false,'force1')
 await page.clock.runFor(1800)
 assert.deepEqual(await c.cmd('writeOwners'),['u'])
 assert.equal(await c.cmd('scopedDraft','u'),'C')
 assert.equal(await c.cmd('scopedDraft','v'),null)
 assert.equal(await c.flush(),'loaded')
}
async function reconcileVisibleComparison(c,reply){
 await c.cmd('seedComparisons')
 await c.wait(async()=>(await c.cmd('review')).length===2)
 const rows=await c.cmd('records')
 assert.deepEqual(await c.cmd('review'),rows)
 assert.deepEqual(rows.map(([value])=>value),['B','C'])
 await c.edit('B');await c.start('force1');await c.countIs(1)
 assert.deepEqual(await c.cmd('review'),rows,'an unacknowledged write is not reason to dismiss a private draft')
 await c.answer(reply);await c.result(true,'force1')
 assert.deepEqual(await c.cmd('review'),[rows[1]],'remove only an exactly confirmed comparison from the screen')
 assert.deepEqual(await c.cmd('records'),[rows[1]],'keep the genuinely different other-tab record and its exact ID')
}
try {
 await server.listen()
 const {port}=server.httpServer.address()
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-breakpad','--disable-crash-reporter']})
 for(const [name,run] of Object.entries({
   newLiveBoard:async(c)=>{await c.cmd('newLive');await c.tick();assert.deepEqual(await c.rows(),[['N','live',0]]);await c.answer();assert.equal(await c.flush(),'saved')},
   debounceUndo:async(c)=>{await c.edit('B');await c.edit('A');await page.clock.runFor(1500);assert.equal(await c.count(),0);assert.equal(await c.flush(),'loaded')},
   undoInflight:async(c)=>{await c.edit('B');await c.tick();await c.edit('A');await c.answer();await c.start('flush');await c.countIs(2);assert.deepEqual(await c.rows(),[['R','B',1],['R','A',2]]);await c.answer();await c.result('saved')},
   coalesceForces:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.start('force2');await c.edit('C');await c.edit('B');await c.answer();await c.result(true,'force1');await c.result(true,'force2');assert.equal(await c.count(),1)},
   forceWhileEditing:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);assert.equal(await c.cmd('read','force1'),null);assert.equal(await c.cmd('status'),'saving');await c.edit('C');await c.answer();await c.countIs(2);assert.deepEqual(await c.rows(),[['R','B',1],['R','C',2]]);assert.equal(await c.cmd('read','force1'),null);assert.equal(await c.cmd('status'),'saving');await c.answer();await c.result(true,'force1')},
   rejectUndo:async(c)=>{await c.edit('B');await c.tick();await c.edit('A');await c.answer('reject');assert.ok(['loaded','saved'].includes(await c.flush()));assert.equal(await c.count(),1)},
   committedButReplyLost:async(c)=>{await c.edit('B');await c.tick();await c.edit('A');await c.answer('lost');await c.start('flush');await c.countIs(2);assert.deepEqual(await c.rows(),[['R','B',1],['R','A',2]]);await c.answer();await c.result('saved')},
   lateSuccessfulWrite:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.answer('lost');await c.result(true,'force1');assert.equal(await c.count(),1);assert.equal(await c.flush(),'saved')},
   externalReadback:async(c)=>{await c.edit('B');await c.tick();await c.edit('A');await c.answer('external');await page.clock.runFor(1600);assert.equal(await c.count(),1);assert.equal(await c.flush(),'conflict')},
   readbackUnavailable:async(c)=>{await c.edit('B');await c.tick();await c.edit('A');await c.cmd('failReads');await c.answer('reject');assert.equal(await c.flush(),'failed');assert.equal(await c.count(),1)},
   reconcileConfirmedReview:c=>reconcileVisibleComparison(c,'ok'),
   reconcileReadbackReview:c=>reconcileVisibleComparison(c,'lost'),
   protectNewerDraft:async(c)=>{await c.edit('B');await c.tick();await c.edit('C');await c.cmd('exit');assert.equal(await c.cmd('draft'),'C');await c.answer();await c.start('flush');await c.countIs(2);assert.equal(await c.cmd('draft'),'C');await c.answer();await c.result('saved');assert.equal(await c.cmd('draft'),null)},
   rejectNewer:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.answer('reject');await c.result(false,'force1');await page.clock.runFor(1600);assert.equal(await c.count(),1);assert.equal(await c.flush(),'failed')},
   conflict:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.answer('conflict');await c.result(false,'force1');assert.equal(await c.flush(),'conflict');await page.clock.runFor(1600);assert.equal(await c.count(),1)},
   conflictExactReadback:c=>reconcileVisibleComparison(c,'conflictSame'),
   conflictRejectedReadback:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.cmd('failReads');
    await c.answer('conflictSame');await c.result(false,'force1');assert.equal(await c.flush(),'conflict');assert.equal(await c.cmd('draft'),'B');assert.equal(await c.count(),1)},
   conflictExternalReadback:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.answer('conflictElsewhere');
    await c.result(false,'force1');assert.equal(await c.flush(),'conflict');assert.equal(await c.cmd('draft'),'B');assert.equal(await c.count(),1)},
   conflictWrongRoomReadback:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.answer('conflictWrongRoom');
    await c.result(false,'force1');assert.equal(await c.flush(),'conflict');assert.equal(await c.cmd('draft'),'B');assert.equal(await c.count(),1)},
   conflictIncompleteReadback:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.answer('conflictMissing');
    await c.result(false,'force1');assert.equal(await c.cmd('status'),'incomplete');assert.equal(await c.cmd('draft'),'B');assert.equal(await c.count(),1)},
   conflictNewerLocalReadback:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.cmd('holdRead');await c.answer('conflictSame');
    await c.wait(async()=>await c.cmd('pendingReadCount')===1);await c.edit('C');await c.cmd('releaseRead');await c.result(false,'force1');
    assert.equal(await c.flush(),'conflict');assert.equal(await c.cmd('draft'),'C');assert.equal(await c.count(),1)},
   conflictOwnerChangedReadback:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.cmd('holdRead');await c.answer('conflictSame');
    await c.wait(async()=>await c.cmd('pendingReadCount')===1);await c.cmd('account');await c.ready('R');await c.cmd('releaseRead');await c.result(false,'force1');
    assert.equal(await c.cmd('scopedDraft','u'),'B');assert.equal(await c.cmd('scopedDraft','v'),null);assert.equal(await c.flush(),'loaded');assert.equal(await c.count(),1)},
   conflictRoomChangedReadback:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.cmd('holdRead');await c.answer('conflictSame');
    await c.wait(async()=>await c.cmd('pendingReadCount')===1);await c.cmd('switch');await c.ready('S');await c.cmd('releaseRead');await c.result(false,'force1');
    assert.equal(await c.cmd('scopedDraft','u'),'B');assert.equal(await c.flush(),'loaded');assert.equal(await c.count(),1)},
   conflictPermissionLostReadback:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.cmd('holdRead');await c.answer('conflictSame');
    await c.wait(async()=>await c.cmd('pendingReadCount')===1);await c.cmd('revoke');await c.cmd('releaseRead');await c.result(false,'force1');
    assert.equal(await c.cmd('scopedDraft','u'),'B');assert.equal(await c.count(),1);assert.notEqual(await c.cmd('status'),'saved')},
   image:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.answer('missing');await c.countIs(2);await c.answer();await c.result(true,'force1');assert.deepEqual(await c.rows(),[['R','B',1],['R','B',2]])},
   missingAgain:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.answer('missing');await c.countIs(2);await c.answer('missing');await c.result(false,'force1');assert.equal(await c.flush(),'incomplete');assert.equal(await c.count(),2)},
   clear:async(c)=>{await c.edit('B');await c.tick();await c.edit('C');await c.cmd('clear');await c.answer();assert.equal(await c.flush(),'saved');assert.equal(await c.count(),1)},
   accountWhileQueued:async(c)=>{await c.edit('B');await c.cmd('account');await c.ready('R');assert.equal(await c.cmd('readCount'),2);await page.clock.runFor(1800);assert.equal(await c.count(),0);assert.equal(await c.cmd('scopedDraft','u'),'B');assert.equal(await c.cmd('scopedDraft','v'),null);assert.equal(await c.flush(),'loaded')},
   accountAfterRejectedWrite:c=>replaceAccountDuringSave(c,'reject'),
   accountAfterSuccessfulWrite:c=>replaceAccountDuringSave(c,'ok'),
   roomSwitch:async(c)=>{await c.edit('B');await c.start('force1');await c.countIs(1);await c.edit('C');await c.cmd('switch');await c.ready('S');await c.answer();await c.result(false,'force1');await page.clock.runFor(1800);assert.equal(await c.count(),1);assert.equal(await c.flush(),'loaded')},
 })){
  const ctx=await browser.newContext()
  try{
   page=await ctx.newPage(); await page.clock.install({time:new Date('2025-01-01T12:00:00Z')});await page.clock.pauseAt(new Date('2025-01-01T12:00:01Z'))
   await page.goto('http://127.0.0.1:'+port+'/r1.html')
   const cmd=(op,...args)=>page.evaluate(([op,args])=>globalThis.r1[op](...args),[op,args])
   const wait=async fn=>{const deadline=Date.now()+3500;while(!(await fn())){if(Date.now()>deadline)throw Error('Timed out waiting for '+name);await new Promise(r=>setTimeout(r,10))}}
   const ready=room=>wait(()=>page.evaluate(r=>globalThis.r1?.ready(r)??false,room))
   await ready('R')
   const count=()=>cmd('count'), countIs=n=>wait(async()=>await count()===n)
   const c={cmd,ready,count,wait,countIs,rows:()=>cmd('rows'),edit:v=>cmd('edit',v),answer:(kind='ok')=>cmd('answer',kind),start:k=>cmd('start',k),
    flush:async()=>{await cmd('start','flush');await wait(async()=>await cmd('read','flush')!==null);return cmd('read','flush')},
    result:(v,k='flush')=>wait(async()=>await cmd('read',k)===v),tick:async()=>{await page.clock.runFor(1300);await countIs(1)}}
   await run(c);console.log('PASS mounted '+name);results.push(true)
  }catch(e){console.log('FAIL mounted '+name+': '+e.message);results.push(false)}finally{await ctx.close()}
 }
}finally {await browser?.close();await server.close()}
assert.ok(results.length===31&&results.every(Boolean),'mounted lesson-save invariants')
