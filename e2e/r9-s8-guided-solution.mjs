/** Guided exact solution: teacher-approved graph, then fresh answer below it.
 * Disposable isolated room; typed and synthetic private local image, no OCR/API. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const deadline=setTimeout(async()=>{console.error('Guided solution deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},240000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=16000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
try{
  const ordinaryEnv=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...ordinaryEnv(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_TIDY:'1',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticGuided42!'})
  const owner=await user('Synthetic solution owner','solution-owner@example.com'),guest=await user('Synthetic solution participant','solution-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable solution review',subject:'Mathematics'})
  const invitation=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invitation.token})
  await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true}})
  const open=async(actor)=>{
    const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'}),frames=[],responses=[],requests=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push({url:new URL(r.url()).pathname,method:r.method(),body:r.postData()}))
    p.on('response',r=>{if(r.url().includes('/assistance/v1/')&&r.request().method()==='POST')void r.json().then(v=>responses.push(v)).catch(()=>{})})
    await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'joined classroom')
    return {p,frames,responses,requests}
  }
  const host=await open(owner),peer=await open(guest),p=host.p
  const panel=p.getByRole('dialog',{name:'Private math assistance'}),share=panel.getByRole('region',{name:'Share checked content'}),review=share.getByRole('region',{name:'Exact public preview'}),progress=share.getByRole('status',{name:'Guided solution progress'})
  const graphs=peer.p.locator('article[data-graph-view]'),equations=peer.p.locator('.equation-card')
  const before=()=>({graphs:graphs.count(),equations:equations.count()})
  const openTools=async()=>{await btn(p,'AI tools').click();await panel.waitFor()}
  const checked=async(formula,expected,image=false)=>{
    if(!image)await panel.getByLabel('Private formula').fill(formula)
    else assert.equal(await panel.getByLabel('Private formula').inputValue(),formula)
    await panel.getByLabel('Operation',{exact:true}).selectOption('solve_and_graph')
    await panel.getByLabel('Real domain').selectOption('reals')
    await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    check((image?'Reviewed image':'Typed')+' still requires explicit interpretation confirmation',await panel.getByRole('region',{name:'Final answer'}).count()===0)
    await btn(panel,'Solve & graph').click()
    await panel.getByRole('region',{name:'Final answer'}).waitFor();await panel.locator('[data-private-preview]').waitFor();await share.waitFor()
    check((image?'Reviewed image':'Typed')+' has the exact expected independently checked roots and validated private plot',await panel.locator('.assist-final').textContent()===expected&&await btn(share,'Review graph + checked answer').isEnabled())
  }
  const latestReview=async(projection,from)=>until(()=>host.responses.slice(from).findLast(r=>r.projection===projection&&Array.isArray(r.items)),'exact '+projection+' ticket')
  const pair=async(count,{lost=false,discard=false}={})=>{
    const mark=host.responses.length
    await btn(share,'Review graph + checked answer').click();await review.waitFor()
    const gr=await latestReview('graph',mark),g=JSON.parse(gr.items[0].payload)
    await progress.getByText(/1 of 2/).waitFor()
    check('graph and answer stay private until graph confirmation',await graphs.count()===count&&await equations.count()===count&&gr.items.length===1&&gr.items[0].kind==='graph')
    if(lost){
      let accepted=false
      await p.route('**/assistance/v1/place',async route=>{await route.fetch();accepted=true;await route.abort('failed')},{times:1})
      await btn(review,'Confirm Add graph').click()
      await until(()=>accepted&&graphs.count().then(n=>n===count+1),'accepted graph with lost response')
      await btn(review,'Retry same confirmation').waitFor()
      check('lost graph response never auto-shares or advances to answer',await equations.count()===count&&host.responses.slice(mark).filter(r=>r.projection==='answer'&&r.items).length===0)
      await btn(review,'Retry same confirmation').click()
    }else await btn(review,'Confirm Add graph').click()
    await progress.getByText(/2 of 2/).waitFor();await btn(review,'Confirm Add answer').waitFor()
    const ar=await latestReview('answer',mark),a=JSON.parse(ar.items[0].payload)
    await until(async()=>await graphs.count()===count+1,'ordinary graph reaches participant')
    check('answer preview is anchored below the exact ordinary graph, not shared yet',ar.items[0].kind==='equation'&&a.x===g.placement.x&&a.y>=g.placement.y+g.placement.height+32&&await equations.count()===count,{graph:g.placement,answer:{x:a.x,y:a.y}})
    if(discard){
      await btn(review,'Discard private preview').click();await review.waitFor({state:'hidden'})
      check('discard answer leaves the acknowledged graph intact; answer still private',await graphs.count()===count+1&&await equations.count()===count&&await btn(share,'Review checked answer below graph').isEnabled())
      await btn(share,'Review checked answer below graph').click();await btn(review,'Confirm Add answer').waitFor()
      const again=await until(()=>host.responses.slice(mark).findLast(r=>r.projection==='answer'&&r.ticket_id!==ar.ticket_id&&r.items),'fresh exact answer ticket')
      const b=JSON.parse(again.items[0].payload)
      check('retry creates a fresh answer review at the retained graph anchor',b.x===a.x&&b.y>=g.placement.y+g.placement.height+32)
    }
    await btn(review,'Confirm Add answer').click();await progress.getByText('Graph and answer both acknowledged live').waitFor()
    await until(async()=>await equations.count()===count+1,'ordinary answer reaches participant')
    check('one ordinary graph and one ordinary answer accepted; no duplicate or mixed-layer claim',await graphs.count()===count+1&&await equations.count()===count+1&&peer.frames.map(JSON.parse).filter(f=>f.type==='GRAPH_CREATED'&&f.payload?.graph?.id===g.id).length===1)
    await btn(review,'Done').click()
    await btn(p,'AI tools').click();await panel.waitFor({state:'hidden'})
  }
  await openTools();await checked('x^2-5*x+6=0','2, 3');await pair(0,{lost:true})
  await openTools()
  await btn(panel,'Use a private local image').click()
  const visual=p.getByRole('region',{name:'Private visual source editor'});await visual.waitFor()
  // A real synthetic image of a single equation, with no personal data. No
  // automatic reading provider is configured; the teacher transcribes it.
  const encoded=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=360;c.height=96;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,360,96);ctx.fillStyle='#111';ctx.font='32px sans-serif';ctx.fillText('x² − 9 = 0',24,60);return c.toDataURL('image/png').split(',')[1]})
  const beforeImage=host.requests.length
  await visual.getByLabel('Choose private image').setInputFiles({name:'synthetic-equation.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')})
  await visual.locator('[data-private-crop-canvas]').waitFor()
  await visual.getByRole('checkbox',{name:/Keep this crop/}).check()
  await btn(visual,'Confirm crop and review reading').click()
  await visual.getByLabel('Editable visual reading').waitFor()
  check('image reading is honestly manual; no crop upload or connected OCR',await visual.getByText(/Automatic image reading is not configured/).count()===1&&await btn(visual,'Use reviewed formula').isDisabled())
  await visual.getByLabel('Editable visual reading').fill('x^2-9=0')
  await visual.getByRole('checkbox',{name:/compared the crop/}).check()
  await btn(visual,'Use reviewed formula').click();await visual.waitFor({state:'detached'})
  check('private crop bytes released before typed mathematical checker',await p.locator('[data-private-crop-canvas]').count()===0&&host.requests.slice(beforeImage).every(r=>!r.body?.includes('data:image')&&!r.body?.includes(encoded)))
  await checked('x^2-9=0','-3, 3',true);await pair(1,{discard:true})
  await until(async()=>{const response=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});if(!response.ok)return false;const saved=await response.json();return saved.graphs?.length===2&&saved.equations?.length===2},'ordinary autosave of both guided pairs',70000)
  check('both exact pairs durable through normal classroom autosave; participant never receives a private workspace',await btn(peer.p,'AI tools').count()===0&&peer.requests.every(r=>!r.url.includes('/assistance/v1/'))&&errors.length===0)
  console.log('Guided solution '+checks.length+'/'+checks.length)
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
