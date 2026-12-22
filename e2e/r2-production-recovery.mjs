// Actual production bundle, separate browser contexts, temporary SQLite + Uvicorn only.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {once} from 'node:events'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {Stack,FRONTEND_DIR,apiRequest} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),note='Teacher’s proof · ∫₀¹ — preserve me'
let browser,owner,guest,room,om,gm
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function eventually(check,msg){
 const until=Date.now()+15000;let last
 do{try{const v=await check();if(v)return v}catch(e){last=e};await sleep(150)}while(Date.now()<until)
 throw Error(msg+(last?' ('+last.message+')':''))
}
const req=(method,path,body)=>apiRequest(stack.apiUrl,method,path,{token:owner.access_token,body})
const saved=()=>req('GET','/rooms/'+room.id+'/lesson')
const register=(name)=>apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name,email:name+'@example.com',password:'R2-Disposable-Only-42!'}})
async function context(user){
 const c=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'})
 await c.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
 return c
}
async function enter(ctx){
 const p=await ctx.newPage();p.setDefaultTimeout(10000)
 p.on('pageerror',e=>console.log('browser error:',e.message.slice(0,200)))
 p.on('websocket',ws=>ws.on('framereceived',f=>{let m;try{m=JSON.parse(String(f.payload))}catch{return};if(m.type==='BOARD_SNAPSHOT')console.log('evidence',m.payload.recovery,'eq',m.payload.equations?.map(x=>[x.id,x.scale]),'native',m.payload.elements?.length)}))
 p.on('response',r=>{if(r.request().method()==='PUT'&&r.url().endsWith('/lesson'))console.log('lesson PUT',r.status(),r.request().postDataJSON()?.equations?.[0]?.scale)})
 await p.goto(stack.webUrl+'/classroom/'+room.room_code);await p.getByText('Live',{exact:true}).waitFor()
 return p
}
async function makeRoom(label,fixture){
 room=await req('POST','/rooms',{name:label,subject:'mathematics'})
 const inv=await req('POST','/rooms/'+room.id+'/invitations',{})
 await apiRequest(stack.apiUrl,'POST','/rooms/join',{token:guest.access_token,body:{token:inv.token}})
 await req('POST','/rooms/'+room.id+'/members/'+guest.user.id+'/admit',{})
 await req('PUT','/rooms/'+room.id+'/lesson',{schema_version:3,base_revision:0,notes:note,...fixture})
}
const disk=()=>{assert.match(room.id,/^[a-f0-9-]{36}$/);return JSON.parse(execFileSync('sqlite3',['-readonly',join(stack.runDir,'e2e.db'),
 "select json_object('notes',notes,'revision',revision,'equations',json(equations_json),'elements',json(board_state_json)) from lessons where room_id='"+room.id+"'"],{encoding:'utf8'}))}
async function crash(){
 const child=stack.children.findLast(entry=>entry.name==='backend')?.child
 assert.ok(child?.pid&&!child.exitCode);const dead=once(child,'exit');child.kill('SIGKILL');await dead
 await stack.restartBackend()
}
const scale=async p=>{const e=p.locator('.equation-card').first();await e.click();await e.hover();const before=await transform(p);await e.getByRole('button',{name:'Increase equation size'}).click();await eventually(async()=>(await transform(p))!==before,'equation scale control did not apply')}
const transform=p=>p.locator('.equation-card').first().evaluate(el=>el.style.transform)
const drafts=p=>p.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.startsWith('inkplot:recovery:')).map(([,v])=>JSON.parse(v)))
const review=p=>p.getByRole('dialog',{name:'Compare private recovery draft'})
const leave=p=>p.getByRole('dialog',{name:'Leave with unsaved changes?'})
const fail=route=>route.request().method()==='PUT'?route.fulfill({status:503,contentType:'application/json',body:'{"detail":"disposable storage offline"}'}):route.continue()
const route='**/rooms/*/lesson'
const eq={id:'r2-equation',type:'equation',latex:'x+1',x:470,y:320,scale:1,rotation:0}
async function checkNotes(where){const persisted=await saved();assert.equal(persisted.notes,note);assert.equal(disk().notes,note);assert.ok(persisted.equations.every(eq=>!('acknowledged'in eq)&&!('operationId'in eq)&&!('duplicate'in eq)));console.log('PASS legacy note in API and SQLite: '+where)}
const main=async()=>{
 await stack.start({frontendMode:'fastapi'});browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-breakpad','--disable-crash-reporter']})
 owner=await register('r2owner');guest=await register('r2peer');om=await context(owner);gm=await context(guest)
 await makeRoom('Private recovery comparison',{equations:[eq]})
 let a=await enter(om),b,g=await enter(gm);await a.locator('.equation-card').waitFor()
 console.log('pre-edit UI',await a.locator('.lesson-save-dot').evaluateAll(es=>es.map(e=>[e.className,e.parentElement.innerText])),await transform(a),(await saved()).equations[0].scale)
 await scale(a);console.log('post-edit UI',await transform(a));await eventually(async()=>(await saved()).equations[0].scale>1,'automatic write did not persist');await checkNotes('automatic save')
 await scale(a);await a.getByRole('button',{name:'Save now',exact:true}).click()
 await eventually(async()=>a.locator('.lesson-save-dot.dot-saved').isVisible(),'manual save did not settle');await checkNotes('manual save')
 const confirmed=(await saved()).equations[0].scale,stableTransform=await transform(g)
 b=await enter(om);console.log('new owner tab API',JSON.stringify((await saved()).equations),await transform(b));await b.locator('.lesson-save-dot.dot-loaded').waitFor();
 await om.route(route,fail);await scale(a);await a.locator('.lesson-save-dot.dot-failed').waitFor()
 await a.getByRole('button',{name:'Leave',exact:true}).click();await leave(a).getByRole('button',{name:'Leave without saving',exact:true}).click();await a.waitForURL('**/dashboard')
 await scale(b);await b.locator('.lesson-save-dot.dot-failed').waitFor()
 await b.getByRole('button',{name:'Leave',exact:true}).click();await leave(b).getByRole('button',{name:'Leave without saving',exact:true}).click();await b.waitForURL('**/dashboard')
 const prev=await drafts(a);assert.equal(prev.length,2);assert.equal(new Set(prev.map(v=>v.writer)).size,2)
 assert.equal((await saved()).equations[0].scale,confirmed);assert.equal(disk().equations[0].scale,confirmed)
 await a.close();await b.close();await g.close();await crash();await om.unroute(route,fail)
 g=await enter(gm);await g.locator('.equation-card').waitFor();assert.equal(await transform(g),stableTransform)
 const v=await saved();a=await enter(om);const modal=review(a);await modal.waitFor()
 const [copy]=await Promise.all([a.waitForEvent('download'),modal.getByRole('button',{name:'Recover as separate copy'}).click()])
 const privateCopy=JSON.parse(await readFile(await copy.path(),'utf8'))
 assert.equal(privateCopy.format,'inkplot-private-board');assert.notEqual(privateCopy.scene.equations[0].scale,confirmed)
 assert.equal((await drafts(a)).length,2);assert.equal(await transform(g),stableTransform);assert.equal((await saved()).revision,v.revision)
 await modal.getByRole('button',{name:'Discard private draft',exact:true}).click()
 await modal.getByRole('button',{name:'Confirm discard private draft'}).click();await eventually(async()=>(await drafts(a)).length===1,'exact discard')
 const retained=(await drafts(a))[0].recordId;await modal.getByRole('button',{name:'Keep saved'}).click();await modal.waitFor({state:'hidden'})
 await a.reload();await review(a).waitFor();assert.deepEqual((await drafts(a)).map(d=>d.recordId),[retained])
 await review(a).getByRole('button',{name:'Discard private draft',exact:true}).click();await review(a).getByRole('button',{name:'Confirm discard private draft'}).click()
 await a.reload();await a.locator('.equation-card').waitFor();assert.equal((await drafts(a)).length,0);assert.equal((await saved()).revision,v.revision)
 console.log('PASS abrupt SIGKILL + guest-first restart, two real owner-tab drafts, separate private JSON, exact discard, keep/reopen, no change to peer/API/disk')
 await a.route(route,fail)
 await a.evaluate(()=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('inkplot:recovery:'))throw new DOMException('Unavailable','QuotaExceededError');set.call(this,k,v)}})
 await scale(a);await a.locator('.lesson-save-dot.dot-failed').waitFor();await a.getByRole('button',{name:'Leave',exact:true}).click()
 await leave(a).getByRole('button',{name:'Leave without saving',exact:true}).click()
 await leave(a).getByRole('button',{name:'Retry keeping a draft'}).click();assert.match(a.url(),/classroom/);assert.equal((await drafts(a)).length,0)
 const [unsaved]=await Promise.all([a.waitForEvent('download'),leave(a).getByRole('button',{name:'Download private copy'}).click()])
 assert.notEqual(JSON.parse(await readFile(await unsaved.path(),'utf8')).scene.equations[0].scale,confirmed)
 await leave(a).getByRole('button',{name:'Leave without a draft',exact:true}).click();await a.waitForURL('**/dashboard');assert.equal((await drafts(a)).length,0);assert.equal((await saved()).equations[0].scale,confirmed);assert.equal(disk().revision,v.revision)
 console.log('PASS storage refusal, failed retry stays in room, private download, explicit leave without a draft; previous durable revision unchanged')
 await a.close();await g.close();a=await enter(om);await a.locator('.equation-card').waitFor()
 if(!await a.getByRole('button',{name:'End session',exact:true}).isVisible())await a.getByRole('button',{name:/^People \(/}).click()
 await a.getByRole('button',{name:'End session',exact:true}).click();await a.getByRole('dialog',{name:'End this session?'}).getByRole('button',{name:'End Session',exact:true}).click()
 await a.waitForURL('**/dashboard');await checkNotes('End confirms final lesson');await a.close()
 // Use all required native image geometry; the missing bytes are deliberate.
 const img={id:'r2-img',type:'image',fileId:'r2-missing-image',x:100,y:100,width:80,height:50,angle:0,strokeColor:'#000',backgroundColor:'transparent',fillStyle:'solid',strokeWidth:1,strokeStyle:'solid',roughness:0,opacity:100,groupIds:[],frameId:null,index:'a0',roundness:null,seed:3,version:1,versionNonce:2,isDeleted:false,boundElements:null,updated:1700000000000,link:null,locked:false,status:'saved',scale:[1,1],crop:null}
 await makeRoom('Incomplete files survive restart',{elements:[img],equations:[eq]})
 assert.deepEqual((await saved()).missing_file_ids,[img.fileId]);await crash()
 a=await enter(om);g=await enter(gm);await a.locator('.lesson-save-dot.dot-incomplete').waitFor()
 assert.deepEqual((await saved()).missing_file_ids,[img.fileId]);assert.equal(disk().elements[0].fileId,img.fileId)
 await a.getByRole('button',{name:'Board menu',exact:true}).click();await a.getByText('Export board…',{exact:true}).click()
 const exp=a.locator('dialog.export-board-dialog[open]');await exp.locator('input[value="board"]').check()
 const [pdf]=await Promise.all([a.waitForEvent('download',{timeout:45000}),exp.getByRole('button',{name:'Export PDF'}).click()])
 assert.equal((await readFile(await pdf.path())).subarray(0,5).toString(),'%PDF-')
 assert.match(await exp.locator('.export-dialog-warning').innerText(),/image.*could not be included/i)
 console.log('PASS fresh restarted missing reference: API reports missing, non-durable status, real downloaded PDF + explicit partial-image warning')
 await req('POST','/rooms/'+room.id+'/lesson/files',{file_id:img.fileId,data_url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='})
 assert.deepEqual((await saved()).missing_file_ids,[]);await a.reload();await eventually(async()=>a.locator('.lesson-save-dot.dot-loaded,.lesson-save-dot.dot-saved').isVisible(),'restored bytes should now be complete')
 console.log('PASS re-uploaded authorized bytes clear missing status on a fresh reload; no false complete before upload')
 // On this same real room, reconcile a legacy private draft that references both
 // an existing authorized file and a missing file. Neither is written to the room.
 const baseline=await saved(), peerVisual=await transform(g)
 const legacy={roomCode:room.room_code,savedAt:Date.now(),scene:{elements:[img,{...img,id:'private-image',fileId:'not-on-server'}],equations:[],graphs:[],graphAnnotations:[]}}
 await a.evaluate(({owner,room,legacy})=>localStorage.setItem('inkplot:recovery:v1:'+encodeURIComponent(owner)+':'+encodeURIComponent(room),JSON.stringify(legacy)),{owner:owner.user.id,room:room.room_code,legacy})
 await a.reload();await review(a).waitFor()
 const [legacyCopy]=await Promise.all([a.waitForEvent('download'),review(a).getByRole('button',{name:'Recover as separate copy'}).click()])
 const legacyData=JSON.parse(await readFile(await legacyCopy.path(),'utf8'))
 assert.match(legacyData.attachments[img.fileId],/^data:image\/png;base64,/);assert.deepEqual(legacyData.missingFileIds,['not-on-server'])
 assert.match(await review(a).getByRole('status').innerText(),/1 image file.*unavailable/)
 await review(a).getByRole('button',{name:'Discard private draft',exact:true}).click()
 await review(a).getByRole('button',{name:'Confirm discard private draft'}).click()
 assert.equal((await saved()).revision,baseline.revision);assert.equal(disk().elements.length,1);assert.equal(await transform(g),peerVisual)
 console.log('PASS legacy owner-only draft export reconciles available PNG bytes and names the missing file, without changing peer or durable copy')
 await g.getByRole('button',{name:'Leave',exact:true}).click();await g.waitForURL('**/dashboard');assert.equal((await drafts(g)).length,0)
 console.log('PASS read-only participant can leave normally without saving or discarding host data')
 await a.close();await g.close()
 // Hold the first real socket snapshot beyond the old five-second fallback. No
 // timed-out snapshot is authority to fetch, save or share over another room.
 const slow=await om.newPage();let arrived=false,release=null,gets=0,writes=0
 slow.on('request',r=>{if(r.url().endsWith('/lesson')){if(r.method()==='GET')gets++;if(r.method()==='PUT')writes++}})
 await slow.routeWebSocket('**/ws/**',client=>{
   const server=client.connectToServer();let holding=false;const queue=[]
   server.onMessage(frame=>{
     if(!arrived && String(frame).includes('"BOARD_SNAPSHOT"')){arrived=holding=true;release=()=>{holding=false;for(const m of queue)client.send(m);queue.length=0}}
     if(holding)queue.push(frame);else client.send(frame)
   })
 })
 await slow.goto(stack.webUrl+'/classroom/'+room.room_code)
 await eventually(()=>arrived,'first server snapshot not intercepted');await sleep(5400)
 assert.equal(gets,0);assert.equal(writes,0);release();await slow.locator('.lesson-save-dot.dot-loaded').waitFor()
 assert.ok(gets>0);assert.equal(writes,0);assert.equal((await saved()).revision,baseline.revision)
 console.log('PASS production client waits for delayed snapshot beyond five seconds; no speculative read/write, exact stored revision unchanged')
 await slow.close()
 // Do not deliver an old owner's export after a real cross-tab logout, even
 // if an attachment response returns after the account component unmounts.
 const first=await enter(om);await first.locator('.lesson-save-dot.dot-loaded').waitFor()
 const draftKey='inkplot:recovery:v1:'+encodeURIComponent(owner.user.id)+':'+encodeURIComponent(room.room_code)
 await first.evaluate(({k,v})=>localStorage.setItem(k,JSON.stringify(v)),{k:draftKey,v:legacy})
 await first.reload();await review(first).waitFor()
 let pendingImage=null, downloads=0
 first.on('download',()=>{downloads++})
 await first.route('**/lesson/files/not-on-server',r=>{pendingImage=r})
 await review(first).getByRole('button',{name:'Recover as separate copy'}).click()
 await eventually(()=>pendingImage!==null,'private image not requested')
 const account=await om.newPage();await account.goto(stack.webUrl+'/account')
 await account.getByRole('button',{name:'Sign out',exact:true}).click()
 await eventually(async()=>!(await first.evaluate(()=>localStorage.getItem('math-classroom-auth-token-v1'))),'logout did not reach other context tab')
 await pendingImage.fulfill({status:404,body:''}).catch(()=>{});await sleep(350)
 assert.equal(downloads,0);assert.ok(await first.evaluate(k=>!!localStorage.getItem(k),draftKey))
 assert.equal(disk().revision,baseline.revision)
 console.log('PASS actual cross-tab logout cancels pending private download, preserves owner draft, no peer or saved-board write')


}
let stopping=false
async function finish(){if(stopping)return;stopping=true;await browser?.close();await stack.stop()}
const watchdog=setTimeout(()=>{console.error('Timeout at R2 acceptance');void finish().finally(()=>process.exit(1))},220000).unref()
process.once('SIGTERM',()=>void finish().finally(()=>process.exit(143)));process.once('SIGINT',()=>void finish().finally(()=>process.exit(130)))
try{await main()}catch(e){console.error(e);for(const ctx of [om,gm])for(const p of ctx?.pages()??[])if(!p.isClosed())console.log('diagnostic',await p.locator('.lesson-save-dot,dialog[open],.lesson-save-banner').evaluateAll(es=>es.map(e=>[e.className,e.textContent?.slice(0,400)])));process.exitCode=1}finally{clearTimeout(watchdog);await finish()}
