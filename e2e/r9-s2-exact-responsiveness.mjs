/** Real owner/private requests, headless native pen and participant reconnect.
 * Two expensive synthetic expressions exercise the actual process path; no
 * hidden server endpoint, fixture job injection, model or visible test window.
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'

const { chromium }=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack()
let browser
const canary='0.1029384756102938475610293847561+0.2'
const errors=[]
const deadlineTimer=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},120_000).unref()
const token=()=>randomUUID().replaceAll('-','')
const scope=randomBytes(32).toString('hex')
async function until(predicate,label,ms=5000){
  const end=performance.now()+ms
  while(performance.now()<end){
    const value=await predicate()
    if(value)return value
    await sleep(20)
  }
  throw Error('Missing '+label)
}
try{
  const backendEnv=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...backendEnv(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'0',
                         ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:'dev'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic S2 host',email:'s2-browser-host@example.com',password:'Synthetic-S2-only!2026'})
  const peer=await post('/auth/register',undefined,{name:'Synthetic S2 viewer',email:'s2-browser-peer@example.com',password:'Synthetic-S2-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Disposable S2 exact',subject:'Mathematics'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',peer.access_token,{token:invite.token})
  await post('/rooms/'+room.id+'/members/'+peer.user.id+'/admit',owner.access_token)
  const prefix='/rooms/'+room.id+'/assistance/v1/'
  async function open(user){
    const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'}),frames=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{
      if(typeof payload==='string')frames.push(JSON.parse(payload))
    }))
    await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>f.payload?.joinReady),'actual join snapshot',8000)
    return {p,frames}
  }
  const host=await open(owner),viewer=await open(peer)
  await host.p.locator('label:has([data-testid="toolbar-freedraw"]):visible').first().click()
  await host.p.locator('.whiteboard[data-active-tool="pen"]').waitFor()
  const point=await host.p.evaluate(()=>{
    for(let y=320;y<690;y+=55)for(let x=450;x<1000;x+=55){
      if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')&&
         document.elementFromPoint(x+104,y+59)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y}
    }
  })
  assert(point)
  async function launch(text){
    const data={schema_version:1,kind:'interpret',request_id:token(),tab_scope:scope,input_revision:1,
                source:{kind:'typed',origin:'synthetic',source_version:1,text},operation:'evaluate',
                variables:[],domain:{kind:'reals'},assumptions:[],units:[]}
    const result=await post(prefix+'interpret',owner.access_token,data)
    assert.equal(result.outcome.status,'pending')
    return {kind:'status',schema_version:1,request_id:result.request_id,job_id:result.job_id,tab_scope:scope,input_revision:1}
  }
  const state=job=>post(prefix+'status',owner.access_token,job)
  async function finish(job,expected){
    const out=await until(async()=>{const status=await state(job);return status.outcome.status!=='pending'&&status},'terminal worker status',5000)
    assert.equal(out.outcome.status,expected)
    assert(!('claims' in out.outcome)&&!('candidates' in out.outcome))
    return out
  }
  // Real worker, measured CPU-bound symbolic request (no injected delay).
  let job=await launch('floor(exp(exp(30)))')
  assert.equal((await state(job)).outcome.status,'pending')
  const start=performance.now(),frameOffset=viewer.frames.length
  await host.p.mouse.move(point.x,point.y);await host.p.mouse.down()
  await host.p.mouse.move(point.x+104,point.y+59,{steps:8});await host.p.mouse.up()
  const draw=await until(()=>viewer.frames.slice(frameOffset).find(f=>f.type==='BOARD_UPDATE'&&f.payload?.elements?.some(e=>e.type==='freedraw'&&!e.isDeleted)),'peer native freedraw',1600)
  const ink=draw.payload.elements.find(e=>e.type==='freedraw'&&!e.isDeleted)
  assert(ink.points?.length>=2)
  assert.equal((await state(job)).outcome.status,'pending','must prove draw while child pending, not after timeout')
  console.log('PASS real host pen→peer freedraw while expensive child pending, '+Math.round(performance.now()-start)+' ms')
  await finish(job,'timeout')
  console.log('PASS expensive input exhausted worker budget without checked claim')
  job=await launch('floor(exp(exp(30)))')
  const secondStart=performance.now(),old=viewer.frames.length
  await viewer.p.reload({waitUntil:'domcontentloaded'})
  const fresh=await until(()=>viewer.frames.slice(old).some(f=>f.payload?.joinReady)&&viewer.frames.slice(old).find(f=>f.type==='BOARD_SNAPSHOT'&&f.payload?.elements?.some(e=>e.id===ink.id)),'participant rejoin with real ink',1800)
  assert(fresh)
  assert.equal((await state(job)).outcome.status,'pending','must prove reconnect while child pending')
  console.log('PASS real participant reload/rejoin recovered host ink while child pending, '+Math.round(performance.now()-secondStart)+' ms')
  await finish(job,'timeout')
  job=await launch(canary)
  const result=await finish(job,'reading_ready')
  assert.equal(result.outcome.reading.expressions[0],canary)
  assert.equal(result.provenance.engine_version,'sympy-1.14.0')
  console.log('PASS normal exact typed preparation healthy after both timeouts; no provider or certified result')
  const lesson=await apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token})
  const bad=await fetch(stack.apiUrl+prefix+'status',{method:'POST',headers:{Authorization:'Bearer '+peer.access_token,'Content-Type':'application/json'},body:JSON.stringify(job)})
  assert.equal(bad.status,403)
  const b=stack.children.find(entry=>entry.name==='backend').child
  const log=await until(()=>b.tail().includes('/assistance/v1/status')&&b.tail(),'nonempty private access log')
  const artifacts=[JSON.stringify(viewer.frames),JSON.stringify(lesson),log]
  for(const value of [canary,job.request_id,job.job_id,scope])for(const a of artifacts)assert(!a.includes(value))
  assert.deepEqual(errors,[])
  console.log('PASS actual peer frames, durable lesson and populated logs contain zero private canaries, writer/student read denied, no page errors')
}finally{
  clearTimeout(deadlineTimer)
  await browser?.close()
  await stack.stop()
}
