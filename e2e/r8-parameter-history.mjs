/** Immediate Undo must target the just-finished slider gesture, even before its real room receipt. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, FRONTEND_DIR, apiRequest, sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
export async function runPendingParameterHistory({stack,browser}) {
const frames=[], errors=[], pages=[]
let released, heldView, heldPose, hold=false, holdView=false
const until=async(fn,label)=>{for(let end=Date.now()+12000;Date.now()<end;await sleep(30)){const r=await fn();if(r)return r}throw Error('Missing '+label)}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const card=p=>p.locator('article[data-graph-view]')
async function boot(user,room,wire){
  const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  pages.push(p);p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
  if(wire)await p.routeWebSocket(url=>url.host===new URL(stack.apiUrl).host&&url.pathname.startsWith('/ws/rooms/'),ws=>{
    const server=ws.connectToServer()
    ws.onMessage(raw=>{const frame=JSON.parse(String(raw));if(frame.type==='GRAPH_UPDATED')frames.push(frame.payload);server.send(raw)})
    server.onMessage(raw=>{const frame=JSON.parse(String(raw));if(holdView && frame.type==='GRAPH_VIEW_CHANGED'){holdView=false;heldPose=frame.payload;heldView=()=>ws.send(raw);return}if(hold&&frame.type==='GRAPH_UPDATE_ACK'){hold=false;released=()=>ws.send(raw);return}ws.send(raw)})
  })
  await p.goto(stack.webUrl+'/classroom/'+room.room_code);await p.getByText('Live',{exact:true}).waitFor();return p
}
try{
 const post=(path,body,token)=>apiRequest(stack.apiUrl,'POST',path,{body,token})
 const register=name=>post('/auth/register',{name,email:name+'@example.com',password:'Synthetic-Slider!572'})
 const owner=await register('r8sliderhost'),viewer=await register('r8sliderviewer')
 const room=await post('/rooms',{name:'Disposable parameter gesture',subject:'Maths'},owner.access_token)
 const invite=await post('/rooms/'+room.id+'/invitations',{},owner.access_token)
 await post('/rooms/join',{token:invite.token},viewer.access_token);await post('/rooms/'+room.id+'/members/'+viewer.user.id+'/admit',{},owner.access_token)
 const h=await boot(owner,room,true),v=await boot(viewer,room,false)
 await button(h,'Add graph').click();await h.locator('.add-graph-option').filter({hasText:'2D graph'}).click()
 const dialog=h.locator('dialog.graph-editor-dialog[open]');
 if(!await dialog.locator('.graph-template-row').isVisible())await dialog.locator('details:has(.graph-template-row) > summary').click();
 await button(dialog,'With parameters').click();await button(dialog,'Add to board').click()
 await card(v).waitFor();await button(card(h),'Edit graph').click()
 const label='Keep previous label';await dialog.locator('input.graph-label-input').first().fill(label);await button(dialog,'Save changes').click()
 await until(()=>card(h).getByRole('button',{name:'Undo edit graph',exact:true}).isEnabled(),'preceding committed history')
 for(const page of [h,v]){await button(card(page),'Math tools').click();await page.locator('#param-a').waitFor()}
 const a=p=>p.locator('#param-a'), read=async p=>Number(await a(p).inputValue())
 const start=await read(h),end=Number(await a(h).getAttribute('max'));assert.notEqual(start,end)
 holdView=true;await button(card(h),'Fit graph to its curves').click()
 await until(()=>heldView,'actual settled teacher window receipt, withheld only from the host')
 hold=true;await a(h).press('End');await until(()=>released,'real held acknowledgement')
 await until(async()=>(await read(v))===end,'peer saw final result of the real slider key')
 const writesBefore=frames.length
 await card(h).getByRole('button',{name:/^Undo /}).first().click()
 await sleep(120)
 const replayFit=heldView;heldView();heldView=null;released();released=null
 await until(async()=>(await read(h))===start&&(await read(v))===start,'both windows honor Undo after acknowledgement')
 const redo=card(h).getByRole('button',{name:/^Redo /}).first()
 await until(()=>redo.isEnabled().catch(()=>false),'Redo after accepted pending slider Undo')
 await redo.click();await until(async()=>(await read(h))===end&&(await read(v))===end,'both windows honor Redo')
 assert.ok(frames.length>=writesBefore+2)
 const lesson=await until(async()=>{const r=await h.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});if(!r.ok())return null;const l=await r.json();const g=l.graphs?.[0];return g?.definition?.curves?.some(c=>c.label===label)&&g.definition.parameters.some(p=>p.name==='a'&&p.value===end)&&g.presentationView?.xMin===heldPose.view.xMin&&l},'durable slider and unrelated previous label')
 console.log('PASS deliberately held real Fit (teacher window) and slider receipts: shared 2D presentation and original content history both survive')
 console.log('PASS keyboard End in automated Chromium: held slider receipt, Undo and Redo on both users, prior label preserved, durable lesson revision',lesson.revision,'parameter',start,'->',end,'->',start,'->',end)
 // Replay an older real checkpoint only after a newer real viewport arrived.
 const oldPose=heldPose
 holdView=true;await button(card(h),'Zoom in').click()
 await until(()=>heldView,'second actual teacher viewport receipt')
 const newPose=heldPose;assert.ok(newPose.presentationRevision>oldPose.presentationRevision)
 heldView();heldView=null;replayFit()
 await until(async()=>{const r=await h.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
  if(!r.ok())return false;const g=(await r.json()).graphs?.[0]
  return g?.presentationView?.xMin===newPose.view.xMin && g.presentationRevision===newPose.presentationRevision &&
    g.definition.parameters.some(p=>p.name==='a' && p.value===end)},'newer settled pose and redone content on disk after stale replay')
 console.log('PASS old Fit receipt cannot rewind a newer saved teacher zoom or redone content')
 // The acknowledgement-bound intent must not resurrect an object after Clear.
 hold=true; await a(h).press('Home'); await until(()=>released,'second delayed slider receipt')
 await card(h).getByRole('button',{name:/^Undo /}).first().click()
 await button(h,'Board menu').click();await h.getByText('Clear board…',{exact:true}).click()
 const clear=h.getByRole('dialog',{name:'Clear the board?'});await clear.getByRole('checkbox',{name:/I understand/}).check();await button(clear,'Clear board').click()
 await until(async()=>(await card(h).count())===0&&(await card(v).count())===0,'Clear on both peers')
 const countAfterClear=frames.length;replayFit();released();released=null;await sleep(350)
 assert.equal(await card(h).count(),0);assert.equal(await card(v).count(),0);assert.equal(frames.length,countAfterClear)
 console.log('PASS Clear cancels pending Undo; delayed acknowledgement sends no graph update or resurrection')
 const next=await post('/rooms',{name:'Unrelated fresh classroom',subject:'Maths'},owner.access_token)
 await h.goto(stack.webUrl+'/classroom/'+next.room_code);await h.getByText('Live',{exact:true}).waitFor()
 assert.equal(await card(h).count(),0)
 const nextLesson=await h.request.get(stack.apiUrl+'/rooms/'+next.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
 assert.ok(nextLesson.status()===404 || (nextLesson.ok()&&((await nextLesson.json()).graphs??[]).length===0))
 console.log('PASS fresh classroom on the same browser has no carried graph, view or pending content')

 assert.deepEqual(errors,[])
}finally{heldView?.();released?.();for(const p of pages)await p.close()}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
 const stack=new Stack();let browser
 try{
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true})
  await runPendingParameterHistory({stack,browser})
 }finally{await browser?.close();await stack.stop()}
}
