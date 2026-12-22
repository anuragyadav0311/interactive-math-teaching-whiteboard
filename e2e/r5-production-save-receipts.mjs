// Actual production bundle + API + SQLite; only the delivery of the first
// real PUT response is delayed. No mock receipts and no permanent services.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {Stack, FRONTEND_DIR, apiRequest} from './lib/stack.mjs'

const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack()
let browser,release
let closing=false
async function stop(status) {
  if(closing)return
  closing=true;release?.()
  try { await browser?.close() } finally { await stack.stop();process.exit(status) }
}
const timer=setTimeout(()=>void stop(1),90000).unref()
process.once('SIGTERM',()=>void stop(143))
process.once('SIGINT',()=>void stop(130))
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(f,why) {
  for(let i=0;i<130;i++){if(await f())return;await sleep(100)}
  throw new Error(why)
}
try {
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',args:['--disable-breakpad','--disable-crash-reporter']})
  const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{
    name:'Receipt owner',email:'r5@example.com',password:'R5-Disposable-Only-42!'}})
  const req=(m,p,body)=>apiRequest(stack.apiUrl,m,p,{token:owner.access_token,body})
  const room=await req('POST','/rooms',{name:'Independent owner sessions',subject:'Mathematics'})
  const path='/rooms/'+room.id+'/lesson'
  const eq={id:'r5-equation',type:'equation',latex:'x+1',x:450,y:320,scale:1,rotation:0}
  await req('PUT',path,{base_revision:0,schema_version:3,title:'Seed',notes:'',elements:[],equations:[eq]})
  const host=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'})
  host.setDefaultTimeout(12000)
  await host.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),owner.access_token)
  await host.goto(stack.webUrl+'/classroom/'+room.room_code)
  await host.getByText('Live',{exact:true}).waitFor()
  await host.locator('.equation-card').waitFor()
  await host.locator('.lesson-save-dot.dot-loaded,.lesson-save-dot.dot-saved').waitFor()
  let first, failure, routeError
  const requests=[]
  const wait=new Promise(r=>{release=r})
  await host.route('**/rooms/*/lesson',async route=>{
    if(route.request().method()!=='PUT')return route.continue()
    try{
      const body=route.request().postDataJSON()
      requests.push(body.base_revision)
      const response=await route.fetch()
      if(requests.length===1){
        first={status:response.status(),data:await response.json(),submitted:body}
        await wait
      }else if(response.status()===409){failure=await response.json()}
      await route.fulfill({response})
    }catch(e){routeError=e;await route.abort().catch(()=>{})}
  })
  const zoom=async()=>{const card=host.locator('.equation-card');await card.hover()
    await card.getByRole('button',{name:'Increase equation size',exact:true}).click()}
  await zoom()
  await until(()=>Boolean(first)||routeError,'no first real autosave');if(routeError)throw routeError
  assert.equal(first.status,200);assert.equal(first.data.revision,2)
  assert.deepEqual(first.data,await req('GET',path))
  // Ordinary owner in a separate session: a change this first browser did not see.
  const second=await apiRequest(stack.apiUrl,'POST','/auth/login',{body:{
    email:'r5@example.com',password:'R5-Disposable-Only-42!'}})
  const seen=await apiRequest(stack.apiUrl,'GET',path,{token:second.access_token})
  assert.deepEqual(seen,first.data)
  const b=await apiRequest(stack.apiUrl,'PUT',path,{token:second.access_token,body:{
    schema_version:3,base_revision:seen.revision,
    title:'Second owner save',notes:'Keep this independent proof',elements:[],
    equations:[{...eq,latex:'z=37'}]}})
  assert.equal(b.revision,3)
  await zoom();release()
  await host.locator('.lesson-save-dot.dot-conflict').waitFor()
  if(routeError)throw routeError
  assert.deepEqual(requests,[1,2]);assert.equal(failure.detail.current_revision,3)
  await host.getByRole('button',{name:'Reload saved copy',exact:true}).waitFor()
  assert.deepEqual(await req('GET',path),b)
  assert.match(room.id,/^[a-f0-9-]{36}$/)
  const row=JSON.parse(execFileSync('sqlite3',['-readonly',join(stack.runDir,'e2e.db'),
    "SELECT json_object('revision',revision,'title',title,'notes',notes,'equations',json(equations_json)) FROM lessons WHERE room_id='"+room.id+"'"],{encoding:'utf8'}))
  assert.equal(row.revision,3);assert.equal(row.title,b.title);assert.equal(row.notes,b.notes)
  assert.deepEqual(row.equations,b.equations)
  await sleep(1600);assert.deepEqual(requests,[1,2])
  console.log('PASS production browser: held real PUT 1→2, independent owner wrote 2→3, queued PUT base 2 returned 409/current 3; conflict UI, no auto-overwrite; API and SQLite retain the independent content.')
  clearTimeout(timer);await stop(0)
}catch(e){console.error(e);await stop(1)}
