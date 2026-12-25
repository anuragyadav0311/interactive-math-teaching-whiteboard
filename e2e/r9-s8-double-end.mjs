/** Additional strictly isolated exact S8 browser evidence. No product edits,
 * real classroom/provider, external service, or hidden browser windows. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const watchdog=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
const btn=(page,name)=>page.getByRole('button',{name,exact:true}),panel=page=>page.getByRole('dialog',{name:'Private math assistance'})
const until=async(fn,label,ms=20000)=>{const end=performance.now()+ms;while(performance.now()<end){const result=await fn();if(result)return result;await sleep(40)}throw Error('Missing '+label)}
const check=(label,ok)=>{assert(ok,label);checks.push(label);console.log('PASS',label)}
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:'preview'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Disposable S8 End host',email:'fixture-end-host@example.com',password:'Synthetic123!'})
  const viewer=await post('/auth/register',undefined,{name:'Disposable S8 End viewer',email:'fixture-end-viewer@example.com',password:'Synthetic123!'})
  const room=await post('/rooms',owner.access_token,{name:'Disposable S8 held-End evidence',subject:'Mathematics'})
  const invitation=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',viewer.access_token,{token:invitation.token})
  await post('/rooms/'+room.id+'/members/'+viewer.user.id+'/admit',owner.access_token)
  const hc=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'}),vc=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'})
  const open=async(ctx,actor)=>{
    const page=await ctx.newPage(),frames=[],requests=[]
    page.on('pageerror',e=>errors.push(e.message));page.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
    page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/assistance/v1/place'))requests.push(r.postDataJSON())})
    await page.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),actor.access_token)
    await page.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>f.payload?.joinReady),'real joined snapshot')
    return {page,frames,requests}
  }
  const host=await open(hc,owner),second=await open(hc,owner),peer=await open(vc,viewer),p=host.page
  await btn(p,'Math assist').click();const priv=panel(p);await priv.waitFor()
  await priv.getByLabel('Private formula').fill('x=17')
  await priv.getByLabel('Real domain').selectOption('reals')
  await btn(priv,'Review interpretation').click()
  await priv.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await btn(priv,'Solve').click();await priv.getByRole('region',{name:'Final answer'}).waitFor()
  const share=priv.getByRole('region',{name:'Share checked content'})
  await btn(share,'Add answer').click()
  const preview=share.getByRole('region',{name:'Exact public preview'});await preview.waitFor()
  let release,started,accepted
  const held=new Promise(r=>{release=r}),admitted=new Promise(r=>{started=r})
  await p.route('**/assistance/v1/place',async route=>{
    const response=await route.fetch();accepted=await response.json();started();await held;await route.fulfill({response})
  },{times:1})
  const confirm=btn(preview,'Confirm Add answer');await confirm.scrollIntoViewIfNeeded()
  const box=await confirm.boundingBox();assert(box)
  await p.mouse.dblclick(box.x+box.width/2,box.y+box.height/2,{delay:10})
  await admitted
  assert.equal(accepted.status,'accepted_live');const id=accepted.object_ids[0],event=await until(()=>peer.frames.find(f=>f.type==='EQUATION_CREATED'&&f.payload.equation.id===id),'actual participant ordinary event')
  await until(()=>second.frames.some(f=>f.type==='EQUATION_CREATED'&&f.payload.equation.id===id),'other owner tab')
  check('trusted rapid double click submits exactly one real confirmation; prior accepted ordinary object delivered once',host.requests.length===1&&peer.frames.filter(f=>f.type==='EQUATION_CREATED'&&f.payload.equation.id===id).length===1)
  const lesson=async()=>{const r=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});return r.ok?r.json():null}
  await until(async()=>{const row=await lesson();return row?.equations?.some(e=>e.id===id&&e.latex===event.payload.equation.latex)},'ordinary saved equation before End',70000)
  if(!await btn(second.page,'End session').isVisible())await second.page.getByRole('button',{name:/^People \(/}).click()
  await btn(second.page,'End session').click()
  const end=second.page.getByRole('dialog',{name:'End this session?'});await btn(end,'End Session').click()
  await panel(p).waitFor({state:'hidden'})
  const roomState=async()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:owner.access_token})
  const terminal=await until(async()=>{const row=await roomState();return row.status==='ENDED'&&row.active===false&&row},'actual terminal room state').catch(async e=>{console.error('End outcome',await second.page.getByRole('dialog').allTextContents());throw e})
  await until(()=>peer.frames.some(f=>f.type==='MEETING_ENDED'),'actual participant End event')
  const savedBefore=await lesson();assert(savedBefore.equations.filter(e=>e.id===id).length===1)
  release()
  await sleep(300)
  const savedAfter=await lesson(),roomAfter=await roomState()
  check('held successful confirmation arriving only after actual remote End cannot reopen private workspace, mutate final saved lesson or duplicate accepted object',
        await panel(p).count()===0&&host.requests.length===1&&roomAfter.status===terminal.status&&roomAfter.active===false&&savedAfter.equations.filter(e=>e.id===id).length===1&&JSON.stringify(savedAfter)===JSON.stringify(savedBefore)&&peer.frames.filter(f=>f.type==='EQUATION_CREATED'&&f.payload.equation.id===id).length===1)
  const log=stack.children.findLast(e=>e.name==='backend').child.tail()
  const privateFields=[host.requests[0].request_id,host.requests[0].ticket_id,host.requests[0].public_digest,host.requests[0].tab_scope,host.requests[0].target.job_id]
  check('actual request audit log records placement endpoint without private body identities or ticket',/path=.*assistance\/v1\/place status=200/.test(log)&&privateFields.every(v=>!log.includes(v)))
  check('no runtime exceptions',errors.length===0)
  const out=process.env.INKPLOT_S8_TARGETED_EVIDENCE;await mkdir(out,{recursive:true});await writeFile(join(out,'result.json'),JSON.stringify({checks,errors},null,2)+'\n');console.log('S8 exact rapid-double/late-End '+checks.length+'/'+checks.length)
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
