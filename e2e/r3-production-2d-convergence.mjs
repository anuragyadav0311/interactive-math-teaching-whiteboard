/** Two isolated real browsers, a production bundle, genuine delayed frames and a disposable DB. */
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),failures=[]
let browser,owner,writer,room,host,peer,ctrl
const error=(message)=>{throw new Error(message)}
const until=async(fn,label,timeout=22000)=>{for(let t=Date.now()+timeout;Date.now()<t;await sleep(100)){const v=await fn();if(v)return v}error('Did not observe '+label)}
const boot=async(user,intercept=false)=>{
 const p=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'})
 p.setDefaultTimeout(11000);p.on('pageerror',e=>failures.push(e.message))
 await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
 if(intercept){
  ctrl={out:[],ack:[],stale:[],peerGraphs:[],holdWrite:false,holdAck:false}
  const c=ctrl
  await p.routeWebSocket(url=>url.host===new URL(stack.apiUrl).host&&url.pathname.startsWith('/ws/rooms/'),ws=>{
   const server=ws.connectToServer()
   ws.onMessage(raw=>{
    const m=JSON.parse(String(raw))
    if(m.type==='GRAPH_UPDATED'){c.out.push(m.payload);if(c.holdWrite){c.holdWrite=false;c.releaseWrite=()=>server.send(raw);return}}
    server.send(raw)
   })
   server.onMessage(raw=>{
    const m=JSON.parse(String(raw))
    if(m.type==='GRAPH_UPDATED')c.peerGraphs.push(m.payload.graph)
    if(m.type==='ERROR'&&m.payload.code==='STALE_GRAPH')c.stale.push(m.payload)
    if(m.type==='GRAPH_UPDATE_ACK'){c.ack.push(m.payload);if(c.holdAck){c.holdAck=false;c.releaseAck=()=>ws.send(raw);return}}
    ws.send(raw)
   })
  })
 }
 await p.goto(stack.webUrl+'/classroom/'+room.room_code);await p.getByText('Live',{exact:true}).waitFor();return p
}
const card=p=>p.locator('article[data-graph-view]')
const button=(p,n)=>p.getByRole('button',{name:n,exact:true})
const mark=p=>card(p).locator('[data-annotation-id][data-kind="pen"]')
const readout=p=>card(p).locator('[data-construction-readout]')
async function fetchLesson(){const r=await host.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});return r.ok()?r.json():null}
async function durable(label,matches){
 const lesson=await until(async()=>{const val=await fetchLesson();return val&&matches(val)&&val},label)
 assert.match(room.id,/^[a-f0-9-]{36}$/i)
 const result=JSON.parse(execFileSync('sqlite3',['-readonly',join(stack.runDir,'e2e.db'),"select json_object('graphs',json(graphs_json),'graph_annotations',json(graph_annotations_json),'revision',revision) from lessons where room_id='"+room.id+"'"],{encoding:'utf8'}))
 assert.ok(matches(result),'SQLite: '+label);console.log('PASS API + SQLite '+label+', durable revision '+lesson.revision);return lesson
}
async function graph(){await button(host,'Add graph').click();await host.locator('.add-graph-option').filter({hasText:'2D graph'}).click();const d=host.locator('dialog.graph-editor-dialog[open]');await button(d,'Add to board').click();await card(peer).waitFor()}
async function addMath(p){await openMath(p);await p.locator('[data-add-construction=integral]').click()}
async function openMath(p){if(!await p.getByRole('region',{name:'Math tools',exact:true}).isVisible())await button(card(p),'Math tools').click()}
async function drawMark(){
 await host.locator('.excalidraw label:has([data-testid="toolbar-freedraw"]):visible').first().click()
 const target=card(host).locator('.graph-annotation-svg.is-drawing');await target.waitFor()
 const point=await target.evaluate(el=>{const b=el.getBoundingClientRect();for(const f of [.55,.72,.4,.3])for(const g of [.5,.65,.3]){
 const x=b.left+b.width*f,y=b.top+b.height*g;if(el.contains(document.elementFromPoint(x,y))&&el.contains(document.elementFromPoint(x+34,y+12)))return{x,y}}return null})
 assert.ok(point,'exposed real plot target');await host.mouse.move(point.x,point.y);await host.mouse.down();await host.mouse.move(point.x+34,point.y+12,{steps:10});await host.mouse.up()
 await mark(host).waitFor();await mark(peer).waitFor()
 await host.locator('.excalidraw label:has([data-testid="toolbar-selection"]):visible').first().click()
 return mark(host).getAttribute('data-annotation-id')
}
async function move(p){
 const h=card(p).locator('button.graph-drag-handle'),b=await h.boundingBox()
 const x=b.x+Math.min(b.width/2,12),y=b.y+b.height/2
 await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+63,y+39,{steps:12});await p.mouse.up()
}
const position=p=>card(p).evaluate(el=>el.parentElement.style.transform)
async function boardAction(p,name){await button(p,'Board menu').click();await p.getByText(name,{exact:true}).click()}
async function label(p,name){await button(card(p),'Edit graph').click();const d=p.locator('dialog.graph-editor-dialog[open]');await d.locator('input.graph-label-input').fill(name);await button(d,'Save changes').click()}
async function releaseAck(){const release=await until(()=>ctrl.releaseAck,'held exact acknowledgement');ctrl.releaseAck=null;release()}
async function checkRoom(markId,id,pos,constructionOn=true){
 for(const p of [host,peer]){
   await card(p).waitFor();await until(async()=>await position(p)===pos,'exact screen position')
   assert.equal(await mark(p).getAttribute('data-annotation-id'),markId)
   if(constructionOn)await until(async()=>await readout(p).getAttribute('data-construction-readout')===id,'same construction ID in both rendered result strips')
   else await until(async()=>await readout(p).count()===0,'construction undone on both screens')
 }
}
let stopped=false
async function shut(code){if(stopped)return;stopped=true;try{await browser?.close()}finally{await stack.stop();process.exitCode=code}}
const timer=setTimeout(()=>void shut(1),240000).unref();process.once('SIGTERM',()=>void shut(143))
try{
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const reg=n=>apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:n,email:n+'@example.com',password:'Production-R3-disposable!42'}})
 owner=await reg('r3teacher');writer=await reg('r3writer')
 room=await apiRequest(stack.apiUrl,'POST','/rooms',{token:owner.access_token,body:{name:'R3 concurrent construction',subject:'Mathematics'}})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
 await post('/rooms/join',writer.access_token,{token:invite.token});const member='/rooms/'+room.id+'/members/'+writer.user.id
 await post(member+'/admit',owner.access_token);await apiRequest(stack.apiUrl,'PATCH',member+'/permissions',{token:owner.access_token,body:{can_write:true}})
 host=await boot(owner,true);peer=await boot(writer);await graph();const markId=await drawMark()
 const initial=await durable('baseline graph + real pen mark',l=>l.graphs?.length===1&&l.graph_annotations?.[0]?.id===markId)
 const g=initial.graphs[0],initialPos=await position(peer)
 ctrl.holdWrite=true;await addMath(host);await until(()=>ctrl.releaseWrite,'held integral add')
 const submitted=ctrl.out.at(-1);const integral=submitted.graph.definition.constructions.find(c=>c.kind==='integral')
 assert.ok(integral);await move(peer);const peerPos=await until(async()=>{const pos=await position(peer);return pos!==initialPos&&pos},'peer actually moved card')
 await until(()=>ctrl.peerGraphs.some(x=>x.id===g.id&&x.placement.x!==g.placement.x),'host received peer move before saving')
 await sleep(2000) // real 1200 ms ordinary autosave, still before WS resend
 const whileHeld=await fetchLesson();assert.equal(whileHeld?.graphs?.[0]?.definition.constructions?.length??0,0,'Unaccepted socket edit must not become durable by autosave');
 assert.equal(whileHeld.graphs[0].placement.x,ctrl.peerGraphs.at(-1).placement.x,'confirmed peer move can save while own graph intent is held')
 await button(host,'Leave').click();await host.getByRole('heading',{name:'Leave with unsaved changes?'}).waitFor()
 await button(host,'Stay on board').click()
 const retained=await host.evaluate(()=>{
   window.dispatchEvent(new Event('pagehide'))
   return Object.keys(localStorage).filter(k=>k.startsWith('inkplot:recovery:v1:')).map(k=>JSON.parse(localStorage.getItem(k)))
 })
 assert.ok(retained.some(d=>d.ownerId===owner.user.id&&d.scene?.graphs?.[0]?.definition?.constructions?.some(c=>c.id===integral.id)),'private recovery retains unconfirmed local graph')
 console.log('PASS only the peer move is shared before acknowledgement; leave guarded, private draft retains integral beyond autosave debounce')
 ctrl.releaseWrite();ctrl.releaseWrite=null
 const refused=await until(()=>ctrl.stale.find(p=>p.operationId===submitted.operationId),'real correlated stale response')
 const rebased=await until(()=>ctrl.out.find(p=>p.operationId!==submitted.operationId&&p.graph.definition.constructions?.some(c=>c.id===integral.id)),'new correlated rebase')
 assert.equal(rebased.baseRevision,refused.currentRevision);assert.deepEqual(rebased.graph.placement,refused.graph.placement)
 assert.notDeepEqual(rebased.graph.placement,g.placement)
 await until(()=>ctrl.ack.some(p=>p.operationId===rebased.operationId&&p.applied),'genuine accepted rebase')
 const matches=(l,withIntegral=true)=>l.graphs?.length===1&&l.graphs[0].placement.x===rebased.graph.placement.x&&l.graphs[0].placement.y===rebased.graph.placement.y&&
  (withIntegral?l.graphs[0].definition.constructions?.some(c=>c.id===integral.id&&c.kind==='integral'&&c.from===integral.from&&c.to===integral.to):!l.graphs[0].definition.constructions?.length)&&l.graph_annotations?.some(m=>m.id===markId&&m.graphId===g.id)
 await checkRoom(markId,integral.id,peerPos);await durable('integral + peer move + identical mark',matches)
 console.log('PASS held genuine frames; stale correlated, fresh rebase UUID; base revisions '+submitted.baseRevision+' -> '+rebased.baseRevision)
 await boardAction(host,'Undo graph: edit math construction');await checkRoom(markId,integral.id,peerPos,false);await durable('Undo only local integral, keep move and mark',l=>matches(l,false))
 await boardAction(host,'Redo graph: edit math construction');await checkRoom(markId,integral.id,peerPos);await durable('Redo only local integral, keep move and mark',matches)
 // A real applied ACK arrives late. A later gesture is retained, not sent against a guessed revision.
 ctrl.holdAck=true
 await label(host,'first accepted');await until(()=>ctrl.releaseAck,'first positive receipt withheld')
 const first=ctrl.out.at(-1),outCount=ctrl.out.length
 await label(host,'second following');assert.equal(ctrl.out.length,outCount)
 await releaseAck();const second=await until(()=>ctrl.out.find(p=>p.graph.definition.curves[0].label==='second following'),'follow-up leaves only after actual receipt')
 assert.equal(second.baseRevision,first.baseRevision+1);assert.notEqual(second.operationId,first.operationId)
 await durable('late own receipt does not lose later local change',l=>matches(l)&&l.graphs[0].definition.curves[0].label==='second following')
 await host.close();await peer.close();await stack.restartBackend();host=await boot(owner,true);await card(host).waitFor();peer=await boot(writer);await card(peer).waitFor()
 await checkRoom(markId,integral.id,peerPos);await durable('both clients reload integral, position, mark and last edit after backend restart',l=>matches(l)&&l.graphs[0].definition.curves[0].label==='second following')
 // A true retry of an unacknowledged frame must reuse its identity. The
 // duplicate receipt arrives before the delayed original, not instead of it.
 ctrl.holdAck=true;await label(host,'confirmed once')
 await until(()=>ctrl.releaseAck,'held original acknowledgement')
 const pending=ctrl.out.at(-1)
 await until(()=>ctrl.out.filter(p=>p.operationId===pending.operationId).length===2,'12-second retransmit of exact frame')
 const retry=ctrl.out.at(-1);assert.deepEqual(retry,pending)
 await until(()=>ctrl.ack.some(p=>p.operationId===pending.operationId&&!p.applied),'duplicate no-op receipt')
 await releaseAck()
 await durable('same-ID retransmission changes content only once',l=>matches(l)&&l.graphs[0].definition.curves[0].label==='confirmed once')
 console.log('PASS true retransmission kept operation ID, exact frame and new revision; late original acknowledgement ignored')
 // Change the same construction on two devices. The exact local draft is recoverable
 // without first overwriting the accepted copy; downloading it sends no mutation.
 async function bound(p,name,value){
   await openMath(p)
   const tools=p.getByRole('region',{name:'Math tools',exact:true}),heading=button(tools,'Definite integral')
   if(await heading.getAttribute('aria-expanded')!=='true')await heading.click()
   const field=tools.locator('.graph-math-editor').getByLabel(name,{exact:true})
   await field.fill(String(value));await field.press('Enter')
 }
 ctrl.holdWrite=true;await bound(host,'To',7);await until(()=>ctrl.releaseWrite,'held changed To')
 await bound(peer,'From',-3)
 await until(()=>ctrl.peerGraphs.some(x=>x.definition.constructions?.some(c=>c.id===integral.id&&c.from===-3)),'peer bound actually committed')
 ctrl.releaseWrite();ctrl.releaseWrite=null
 const strip=card(host).locator('[data-graph-conflict]');await strip.waitFor()
 const nBefore=ctrl.out.length
 const [dl]=await Promise.all([host.waitForEvent('download'),button(strip,'Download my edit').click()])
 const stream=await dl.createReadStream(),chunks=[];for await (const c of stream)chunks.push(c)
 const privateCopy=JSON.parse(Buffer.concat(chunks).toString())
 assert.equal(privateCopy.definition.constructions[0].to,7);assert.equal(privateCopy.definition.constructions[0].id,integral.id)
 assert.equal(ctrl.out.length,nBefore)
 const authority=await durable('overlapping construction: stored peer bound and intact mark',l=>l.graphs[0]?.definition.constructions?.[0]?.from===-3&&l.graph_annotations[0]?.id===markId)
 assert.notEqual(authority.graphs[0].definition.constructions[0].to,7)
 await button(strip,'Use my version').click();await strip.waitFor({state:'hidden'})
 await durable('explicit local choice recovers exact draft without losing peer placement or mark',l=>{
  const x=l.graphs[0];return x?.definition.constructions?.[0]?.to===7&&x.placement.x===rebased.graph.placement.x&&l.graph_annotations[0]?.id===markId
 })
 console.log('PASS same-construction conflict kept both versions; verified downloaded JSON and explicit local recovery')
 // Old applied receipts must not upsert a deleted or cleared card.
 ctrl.holdAck=true;await label(host,'edit before deletion');await until(()=>ctrl.releaseAck,'positive receipt before Delete')
 await button(card(peer),'Delete graph').click();await until(async()=>await card(host).count()===0,'live deletion reaches host')
 await releaseAck();await sleep(300);assert.equal(await card(host).count(),0);assert.equal(await card(peer).count(),0)
 await durable('delayed ACK cannot resurrect after Delete',l=>l.graphs?.length===0&&l.graph_annotations?.length===0)
 await graph();ctrl.holdAck=true;await label(host,'edit before clear');await until(()=>ctrl.releaseAck,'positive receipt before Clear')
 await boardAction(host,'Clear board…');const d=host.getByRole('dialog',{name:'Clear the board?'});await d.getByRole('checkbox',{name:/I understand/}).check();await button(d,'Clear board').click();await until(async()=>await card(host).count()===0,'confirmed clear')
 await releaseAck();await sleep(300);assert.equal(await card(host).count(),0);assert.equal(await card(peer).count(),0)
 await durable('delayed ACK cannot resurrect after Clear',l=>l.graphs?.length===0&&l.graph_annotations?.length===0)
 assert.deepEqual(failures,[]);console.log('PASS zero browser page errors; no production users, services or data touched')
}catch(e){console.error(e);process.exitCode=1}finally{clearTimeout(timer);await shut(process.exitCode??0)}
