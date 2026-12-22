/** An actual production bundle, unmodified FastAPI WebSocket route, normal UI gestures.
 * Only the trusted test process can hold output, through a private disposable file.
 */
import assert from 'node:assert/strict'
import {existsSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {Stack,apiRequest,FRONTEND_DIR,REPO_ROOT,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
class HeldTransport extends Stack {
  launch(name,cmd,args,opts){
    if(name==='backend'){
      assert.ok(args.includes('app.main:app'))
      args=args.map(a=>a==='app.main:app'?'r4_join_barrier:app':a)
      opts={...opts,env:{...opts.env,PYTHONPATH:join(REPO_ROOT,'e2e','fixtures'),INKPLOT_R4_FIXTURE_DIR:this.runDir}}
    }
    return super.launch(name,cmd,args,opts)
  }
}
const stack=new HeldTransport(),errors=[]
const until=async(check,label,ms=12000)=>{for(const end=Date.now()+ms;Date.now()<end;await sleep(25)){const v=await check();if(v)return v}throw new Error('Did not observe '+label)}
let browser,room,stopped=false
async function page(user) {
  const p=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'}),frames=[]
  p.setDefaultTimeout(7000);p.on('pageerror',e=>errors.push(e.message))
  p.on('websocket',s=>s.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
  await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
  await p.goto(stack.webUrl+'/classroom/'+room.room_code,{waitUntil:'domcontentloaded'})
  return {p,frames}
}
const ready=(tab)=>until(()=>tab.frames.find(f=>f.payload?.joinReady),'own completion receipt')
const ids=(tab)=>tab.p.locator('article[data-graph-id]').evaluateAll(els=>els.map(x=>x.dataset.graphId).sort())
const button=(p,name)=>p.getByRole('button',{name,exact:true})
async function add(tab) {
  await button(tab.p,'Add graph').click()
  await tab.p.locator('.add-graph-option').filter({hasText:'2D graph'}).click()
  await button(tab.p.locator('dialog.graph-editor-dialog[open]'),'Add to board').click()
}
async function stop() {if(stopped)return;stopped=true;try{await browser?.close()}finally{await stack.stop()}}
const timer=setTimeout(()=>{console.error('Suite watchdog');process.exitCode=1;void stop()},140000).unref()
process.once('SIGTERM',()=>{process.exitCode=143;void stop()})
try {
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const reg=(name)=>post('/auth/register',undefined,{name,email:name+'@example.com',password:'Disposable-R4-test!541'})
  const h=await reg('r4host'),w=await reg('r4writer'),v=await reg('r4viewer')
  room=await post('/rooms',h.access_token,{name:'Disposable three-person handoff',subject:'Maths'})
  const invite=await post('/rooms/'+room.id+'/invitations',h.access_token)
  for(const u of [w,v]){
    await post('/rooms/join',u.access_token,{token:invite.token})
    await post('/rooms/'+room.id+'/members/'+u.user.id+'/admit',h.access_token)
  }
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+w.user.id+'/permissions',{token:h.access_token,body:{can_write:true}})
  const host=await page(h),writer=await page(w);await ready(host);await ready(writer)
  const hostTab2=await page(h);await ready(hostTab2)
  const path=n=>join(stack.runDir,n)
  for(const [index,kind] of ['BOARD_SNAPSHOT','HAND_STATE'].entries()){
    for(const file of ['arm','claimed','arrived','release'])if(existsSync(path(file)))unlinkSync(path(file))
    writeFileSync(path('arm'),kind)
    const viewer=await page(v)
    await until(()=>existsSync(path('arrived'))&&readFileSync(path('arrived'),'utf8')===kind,kind+' barrier')
    const started=Date.now(),before=await ids(host),offset=host.frames.length
    let accepted,elapsed
    try{
      await add(writer)
      accepted=(await until(()=>host.frames.slice(offset).find(f=>f.type==='GRAPH_CREATED'), 'host saw ordinary writer action')).payload
      await until(async()=>(await ids(host)).includes(accepted.graph.id),'host rendered before release')
      elapsed=Date.now()-started
      assert.equal(viewer.frames.filter(f=>f.type==='GRAPH_CREATED').length,0)
    }finally{writeFileSync(path('release'),'yes')}
    const receipt=await ready(viewer),snapshot=viewer.frames.find(f=>f.type==='BOARD_SNAPSHOT')
    assert.deepEqual(viewer.frames.slice(0,2).map(x=>x.type),['BOARD_SNAPSHOT','HAND_STATE'])
    assert.deepEqual(snapshot.payload.graphs.map(g=>g.id).sort(),before)
    assert.equal(receipt.payload.joinReady.lease,snapshot.payload.annotationLease)
    assert.equal(receipt.payload.joinReady.recovery.revisions.graphs,accepted.graphRevision)
    assert.equal(receipt.payload.joinReady.recovery.revisions.elements,snapshot.payload.recovery.revisions.elements)
    const expected=[...before,accepted.graph.id].sort()
    await until(async()=>(await ids(viewer)).join()===expected.join(),'viewer rendered unsignalled graph')
    // No subsequent gesture, no refresh, no client request for a second snapshot.
    await sleep(850)
    for(const tab of [host,hostTab2,writer,viewer])assert.deepEqual(await ids(tab),expected)
    const found=viewer.frames.filter(f=>f.type==='GRAPH_CREATED'&&f.payload.graph.id===accepted.graph.id)
    assert.equal(found.length,1);assert.deepEqual(found[0].payload,accepted)
    assert.equal(viewer.frames.filter(f=>f.type==='BOARD_SNAPSHOT').length,1)
    assert.deepEqual(receipt.payload.onlineUserIds.sort(),[h.user.id,w.user.id,v.user.id].sort())
    assert.equal(host.frames.some(f=>f.payload?.joinReady?.lease===receipt.payload.joinReady.lease),false)
    console.log('PASS '+kind+'; four rendered boards (including second host tab) agree after 850ms silence; graph '+accepted.graph.id+
      ', graph record revision '+accepted.graph.meta.revision+', collection '+accepted.graphRevision+
      ', native '+receipt.payload.joinReady.recovery.revisions.elements+'; writer UI-to-host while blocked '+elapsed+'ms')
    await viewer.p.close()
    await until(()=>host.frames.slice(offset).some(f=>f.type==='LEAVE_ROOM'&&f.senderId===v.user.id),'viewer disconnected after case '+index)
  }
  assert.deepEqual(errors,[]);console.log('PASS normal host, second host tab, writer and viewer; zero page exceptions')
}catch(e){console.error(e);process.exitCode=1}
finally{clearTimeout(timer);await stop()}
