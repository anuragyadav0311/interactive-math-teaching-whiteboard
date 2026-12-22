// Production bundle, two real signed-in browsers, disposable database. No manual
// lesson save: polling is GET-only, and the stored SQLite row is read separately.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Stack, FRONTEND_DIR, apiRequest } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack()
let browser, host, peer, owner, writer, room
const timeout=setTimeout(()=>void stop(1), 240000).unref()
let closing=false
async function stop(code){if(closing)return;closing=true;try{await browser?.close()}finally{await stack.stop();process.exit(code)}}
process.once('SIGTERM',()=>void stop(143));process.once('SIGINT',()=>void stop(130))
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const view={width:1440,height:960}
const dialog=p=>p.locator('dialog.graph-editor-dialog[open]')
async function openEditor(p){await p.getByRole('button',{name:'Edit graph',exact:true}).click();await dialog(p).waitFor();return dialog(p)}
async function showDomain(d){const detail=d.locator('details.editor-section').filter({hasText:'Domain and appearance'});if(!await detail.evaluate(el=>el.open))await detail.locator('summary').click()}
async function account(name){return apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name,email:name+'@example.com',password:'Disposable-Classroom-Only!42'}})}
async function bootPage(user){
 const p=await browser.newPage({viewport:view,reducedMotion:'reduce'});p.setDefaultTimeout(10000)
 await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
 await p.goto(stack.webUrl+'/classroom/'+room.room_code)
 await p.getByText('Live',{exact:true}).waitFor()
 return p
}
async function stored(){
 const res=await host.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
 return res.ok()?res.json():null
}
async function accepted(label,predicate){
 for(let i=0;i<105;i++){let v=await stored();if(v&&predicate(v)){
   assert.match(room.id,/^[0-9a-f-]{36}$/i)
   const q="select json_object('graphs',json(graphs_json),'equations',json(equations_json),'revision',revision) from lessons where room_id='"+room.id+"'"
   const onDisk=JSON.parse(execFileSync('sqlite3',['-readonly',join(stack.runDir,'e2e.db'),q],{encoding:'utf8'}))
   assert.ok(predicate(onDisk),label+' persisted in SQLite');console.log('PASS API + SQLite '+label+'; revision '+v.revision)
   return v
 };await delay(120)}throw Error(label+' not saved automatically')
}
async function verifyGraph(p,name,lo,hi){
 const d=await openEditor(p);await showDomain(d)
 assert.equal(await d.locator('input.graph-label-input').inputValue(),name)
 assert.equal(Number(await d.getByLabel('x from',{exact:true}).inputValue()),lo)
 assert.equal(Number(await d.getByLabel('x to',{exact:true}).inputValue()),hi)
 await d.getByRole('button',{name:'Cancel',exact:true}).click()
}
async function restart(selector='.graph-card'){await host.close();await peer.close();await stack.restartBackend();host=await bootPage(owner);await host.locator(selector).first().waitFor();peer=await bootPage(writer);await peer.locator(selector).first().waitFor()}
async function createClassroom(name){
 room=await apiRequest(stack.apiUrl,'POST','/rooms',{token:owner.access_token,body:{name,subject:'Mathematics'}})
 const invite=await apiRequest(stack.apiUrl,'POST','/rooms/'+room.id+'/invitations',{token:owner.access_token,body:{}})
 await apiRequest(stack.apiUrl,'POST','/rooms/join',{token:writer.access_token,body:{token:invite.token}})
 const member='/rooms/'+room.id+'/members/'+writer.user.id
 await apiRequest(stack.apiUrl,'POST',member+'/admit',{token:owner.access_token,body:{}})
 await apiRequest(stack.apiUrl,'PATCH',member+'/permissions',{token:owner.access_token,body:{can_write:true}})
 host=await bootPage(owner);peer=await bootPage(writer)
}
try{
 await stack.start({frontendMode:'fastapi'});browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-breakpad','--disable-crash-reporter']})
 owner=await account('repairhost');writer=await account('repairpeer')
 await createClassroom('Repair graph autosave acceptance')
 await host.getByRole('button',{name:'Add graph',exact:true}).click();await host.locator('.add-graph-option').filter({hasText:'2D graph'}).click();await dialog(host).getByRole('button',{name:'Add to board',exact:true}).click()
 const base=await accepted('untouched graph',l=>l.graphs?.length===1)
 const label0=base.graphs[0].definition.curves[0].label||''
 const graph=l=>l.graphs?.[0]?.definition.curves[0]
 let d=await openEditor(host);await showDomain(d);await d.getByLabel('Restrict this curve to an x interval').check()
 await d.getByLabel('x from',{exact:true}).fill('-2');await d.getByLabel('x to',{exact:true}).fill('3');await d.getByRole('button',{name:'Save changes'}).click()
 const bounds=l=>graph(l)?.restriction?.min===-2&&graph(l)?.restriction?.max===3
 await accepted('restriction only [-2,3]',bounds)
 for(const p of [host,peer])await verifyGraph(p,label0,-2,3)
 await restart();for(const p of [host,peer])await verifyGraph(p,label0,-2,3)
 console.log('PASS restriction-only edit: host+peer [-2,3] after restart and reopen')
 d=await openEditor(host);await d.locator('input.graph-label-input').fill('R1 teacher curve');await d.getByRole('button',{name:'Save changes'}).click()
 const named=l=>bounds(l)&&graph(l)?.label==='R1 teacher curve'
 await accepted('label only R1 teacher curve',named)
 for(const p of [host,peer])await verifyGraph(p,'R1 teacher curve',-2,3)
 await restart();for(const p of [host,peer])await verifyGraph(p,'R1 teacher curve',-2,3)
 console.log('PASS label-only edit: host+peer R1 teacher curve after restart and reopen')
 // The graph has an actual single-step Undo. Use it before the debounce.
 d=await openEditor(host);await d.locator('input.graph-label-input').fill('Temporary edit');await d.getByRole('button',{name:'Save changes'}).click()
 const undo=host.locator('.graph-card').getByRole('button',{name:/^Undo /});await undo.click()
 await delay(1750);await accepted('actual graph Undo restores R1 teacher curve',named)
 for(const p of [host,peer])await verifyGraph(p,'R1 teacher curve',-2,3)
 console.log('PASS real graph Undo on two signed-in clients; no Save now click or manual PUT')
 await host.close();await peer.close()
 await createClassroom('Repair equation autosave acceptance')
 await host.getByRole('button',{name:'Insert equation',exact:true}).click()
 const eq=host.locator('dialog.equation-editor-dialog[open]')
 await eq.locator('#equation-raw-latex').fill('x+1');await eq.getByRole('button',{name:'Add to Board',exact:true}).last().click()
 const before=await accepted('baseline equation x+1',l=>l.equations?.length===1&&l.equations[0].latex==='x+1')
 // The card has paired increase/decrease, not an equation-specific Undo control.
 const incr=host.locator('.equation-card').getByRole('button',{name:'Increase equation size',exact:true}), decr=host.locator('.equation-card').getByRole('button',{name:'Decrease equation size',exact:true})
 const scale=before.equations[0].scale
 const card=p=>p.locator('.equation-card')
 const initial=await card(host).evaluate(e=>e.style.transform)
 await card(host).hover();await incr.click()
 const larger=await card(host).evaluate(e=>e.style.transform);assert.notEqual(larger,initial)
 await decr.click();assert.equal(await card(host).evaluate(e=>e.style.transform),initial)
 await delay(1750);const restored=l=>l.equations?.[0]?.scale===scale&&l.equations[0].latex==='x+1'
 await accepted('rapid equation scale edit and reversal, scale '+scale,restored)
 assert.equal(await card(peer).evaluate(e=>e.style.transform),initial)
 await restart('.equation-card');await accepted('post-restart equation scale '+scale,restored)
 for(const p of [host,peer]){await card(p).waitFor();assert.equal(await card(p).evaluate(e=>e.style.transform),initial)}
 console.log('PASS equation edit/reversal on both screens before/after restart; global Undo not an equation action')

 // Navigation gates are checked *after* the automatic-persistence suite.
 // Only the disposable host's PUT is rejected; GET, WS and eventually retry use
 // the real backend. The user never leaves/ends on a failed or pending receipt.
 const path='**/rooms/*/lesson'
 const failPut=route=>route.request().method()==='PUT'
  ?route.fulfill({status:503,contentType:'application/json',body:'{"detail":"temporary fixture outage"}'}):route.continue()
 await host.route(path,failPut)
 const scaleBy=async p=>{const c=p.locator('.equation-card');await c.hover();await c.getByRole('button',{name:'Increase equation size',exact:true}).click()}
 await scaleBy(host)
 await host.getByRole('button',{name:'Save now',exact:true}).click()
 await host.locator('.lesson-save-dot.dot-failed').waitFor()
 assert.equal((await stored()).equations[0].scale,scale)
 await host.getByRole('button',{name:'Leave',exact:true}).click()
 const leave=host.getByRole('dialog',{name:'Leave with unsaved changes?'})
 await leave.getByRole('button',{name:'Save and leave'}).click()
 await leave.getByRole('button',{name:'Retry save and leave'}).waitFor()
 assert.match(host.url(),/classroom/);assert.equal((await stored()).equations[0].scale,scale)
 await host.unroute(path,failPut)
 await leave.getByRole('button',{name:'Retry save and leave'}).click()
 await host.waitForURL('**/dashboard')
 const left=await accepted('Save and leave actually stored latest equation',l=>l.equations[0].scale>scale)
 console.log('PASS failed Save now / Save and leave did not navigate; explicit retry persisted and left')
 await host.close();host=await bootPage(owner);await host.locator('.equation-card').waitFor()
 await host.route(path,failPut);await scaleBy(host);await host.locator('.lesson-save-dot.dot-failed').waitFor()
 const people=host.getByRole('button',{name:/^People \(/})
 if(!await host.getByRole('button',{name:'End session',exact:true}).isVisible())await people.click()
 await host.getByRole('button',{name:'End session',exact:true}).click()
 const end=host.getByRole('dialog',{name:'End this session?'})
 let final=null
 host.on('request',req=>{if(req.url().endsWith('/end/confirm'))final=req.postDataJSON()})
 await end.getByRole('button',{name:'End Session',exact:true}).click()
 await end.getByRole('button',{name:'Retry save and end'}).waitFor()
 assert.equal(final,null);assert.match(host.url(),/classroom/)
 await host.unroute(path,failPut)
 await end.getByRole('button',{name:'Retry save and end'}).click()
 await host.waitForURL('**/dashboard',{timeout:10000})
 const ended=await accepted('End session commits latest equation',l=>l.equations[0].scale>left.equations[0].scale)
 assert.equal(final.final_lesson.base_revision,ended.revision-1)
 assert.equal(final.final_lesson.equations[0].scale,ended.equations[0].scale)
 console.log('PASS failed End session left room open; Retry ended with verified latest board and base revision '+final.final_lesson.base_revision)

}finally{clearTimeout(timeout);await browser?.close();await stack.stop()}
