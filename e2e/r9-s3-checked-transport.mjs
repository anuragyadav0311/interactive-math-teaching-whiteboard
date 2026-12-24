/** Actual isolated checked owner request; synthetic classroom, headless only. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'

const { chromium }=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack()
let browser
const canary='(x-733)*(x-988)=0'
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
  stack.backendEnv=()=>({...backendEnv(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',
                         ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:'dev'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic S3 host',email:'s3-browser-host@example.com',password:'Synthetic-S3-only!2026'})
  const peer=await post('/auth/register',undefined,{name:'Synthetic S3 viewer',email:'s3-browser-peer@example.com',password:'Synthetic-S3-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Disposable S3 exact',subject:'Mathematics'})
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
  // Establish a nonvacuous durable lesson and real ordinary peer board frame.
  await host.p.locator('label:has([data-testid="toolbar-freedraw"]):visible').first().click()
  await host.p.locator('.whiteboard[data-active-tool="pen"]').waitFor()
  const point=await host.p.evaluate(()=>{
    for(let y=320;y<690;y+=55)for(let x=450;x<1000;x+=55){
      if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')&&
         document.elementFromPoint(x+104,y+59)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y}
    }
  })
  assert(point)
  await host.p.mouse.move(point.x,point.y);await host.p.mouse.down()
  await host.p.mouse.move(point.x+104,point.y+59,{steps:8});await host.p.mouse.up()
  const draw=await until(()=>viewer.frames.find(f=>f.type==='BOARD_UPDATE'&&f.payload?.elements?.some(e=>e.type==='freedraw'&&!e.isDeleted)),'nonempty peer board frame',3000)
  const ink=draw.payload.elements.find(e=>e.type==='freedraw'&&!e.isDeleted)
  assert(ink.points?.length>=2)
  const data={schema_version:1,kind:'interpret',request_id:token(),tab_scope:scope,input_revision:1,
    source:{kind:'typed',origin:'synthetic',source_version:1,text:canary},operation:'solve',
    variables:['x'],domain:{kind:'reals'},assumptions:[],units:[]}
  const target=s=>({request_id:s.request_id,job_id:s.job_id,input_revision:s.input_revision})
  const lookup=s=>({schema_version:1,kind:'status',tab_scope:scope,...target(s)})
  const state=s=>post(prefix+'status',owner.access_token,lookup(s))
  const terminal=async(s,status)=>{
    const out=await until(async()=>{const x=await state(s);return x.outcome.status!=='pending'&&x},'real worker result',5000)
    assert.equal(out.outcome.status,status)
    return out
  }
  const prepared=await post(prefix+'interpret',owner.access_token,data)
  assert.equal(prepared.outcome.status,'pending')
  const reading=await terminal(prepared,'reading_ready')
  assert.equal(reading.outcome.reading.expressions[0],canary)
  assert(!('claims' in reading.outcome))
  const request={...data,kind:'verify',request_id:token(),target:target(reading),confirmed_reading:reading.outcome.reading}
  async function denied(action,actor,body,status){
    const r=await fetch(stack.apiUrl+prefix+action,{method:'POST',headers:{Authorization:'Bearer '+actor.access_token,'Content-Type':'application/json'},body:JSON.stringify(body)})
    assert.equal(r.status,status)
    assert(!JSON.stringify(await r.json()).includes(canary))
  }
  await denied('verify',peer,request,403)
  await denied('verify',owner,{...request,tab_scope:'b'.repeat(64)},404)
  await denied('verify',owner,{...request,confirmed_reading:{...request.confirmed_reading,expressions:['x=1234']}},409)
  const admission=await post(prefix+'verify',owner.access_token,request)
  assert.equal(admission.outcome.status,'pending')
  const checked=await terminal(admission,'exact_checked')
  assert.equal(checked.provenance.engine_version,'inkplot-exact-checker-s3-v1')
  assert.deepEqual(checked.outcome.claims[0].roots,[{value:'733',multiplicity:1},{value:'988',multiplicity:1}])
  assert.equal(checked.outcome.plot,null)
  const claim=checked.outcome.claims[0]
  assert(checked.outcome.receipts.every(r=>r.claim_id===claim.claim_id))
  assert(checked.outcome.receipts.some(r=>r.check_type==='completeness'&&r.engine_version.startsWith('sympy-')))
  assert(checked.outcome.receipts.some(r=>r.check_type==='completeness'&&r.engine_version.startsWith('inkplot-fraction')))
  assert(checked.outcome.receipts.some(r=>r.check_type==='substitution'&&r.engine_version.includes('original-tree')))
  assert(checked.outcome.steps.every(s=>s.claim_ids[0]===claim.claim_id))
  assert.equal((await state(reading)).outcome.status,'stale')
  await denied('status',peer,lookup(checked),403)
  console.log('PASS two-phase exact private checked request, independent completeness plus original substitution, no graph, changed reading/peer/second tab denied')
  const lesson=await until(async()=>{
    const response=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
    if(response.status===404)return false
    assert(response.ok)
    const value=await response.json()
    return JSON.stringify(value).includes(ink.id)&&value
  },'durable lesson contains genuine ink',8000)
  const b=stack.children.find(entry=>entry.name==='backend').child
  const log=await until(()=>b.tail().includes('/assistance/v1/verify')&&b.tail(),'populated actual access log')
  const artifacts=[JSON.stringify(viewer.frames),JSON.stringify(host.frames),JSON.stringify(lesson),log]
  assert(viewer.frames.some(f=>f.payload?.joinReady))
  for(const value of [canary,reading.request_id,reading.job_id,scope,checked.request_id,checked.job_id,claim.claim_id,...checked.outcome.receipts.map(r=>r.check_id)])for(const a of artifacts)assert(!a.includes(value))
  assert.deepEqual(errors,[])
  console.log('PASS zero checked-source/claim/check IDs in actual host/peer ordinary frames, durable lesson and populated logs')
  const cancelled=await post(prefix+'cancel',owner.access_token,{...lookup(checked),kind:'cancel'})
  assert.deepEqual(cancelled.outcome,{status:'cancelled'})
  assert.deepEqual((await state(checked)).outcome,{status:'cancelled'})
  console.log('PASS cancel retires the actual checked result without transmitting private content')
}finally{
  clearTimeout(deadlineTimer)
  await browser?.close()
  await stack.stop()
}
