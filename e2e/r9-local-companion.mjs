/** Actual compiled teacher UI + exact local HTTP companion, fake model only.
 * Does not use or store real provider credentials, board or model content. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,REPO_ROOT,sleep} from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const enabled=process.env.INKPLOT_LOCAL_DISABLED!=='1'
const engine=process.env.INKPLOT_LOCAL_ENGINE??'chromium'
const viewportWidth=Number(process.env.INKPLOT_LOCAL_VIEWPORT??1440)
const theme=process.env.INKPLOT_LOCAL_THEME??'light'
assert(['light','dark'].includes(theme),'verified theme only')
assert([390,1440].includes(viewportWidth),'verified viewport only')
const native=process.env.INKPLOT_LOCAL_NATIVE==='1'
const actualMetadata=process.env.INKPLOT_LOCAL_METADATA_ONLY==='1'
let pairingCode='a'.repeat(43)
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
process.env.VITE_INKPLOT_LOCAL_COMPANION=enabled?'1':'0'
const stack=new Stack(),checks=[],errors=[];let browser,companion
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
const check=(n,v)=>{assert(v,n);checks.push(n);console.log('PASS',n)}
const until=async(fn,l,ms=18000)=>{const end=performance.now()+ms;while(performance.now()<end){if(await fn())return;await sleep(50)}throw Error('Missing '+l)}
const end=setTimeout(async()=>{companion?.kill(native||actualMetadata?'SIGINT':'SIGTERM');await browser?.close();await stack.stop();process.exit(1)},native?310000:210000).unref()
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_LOCAL_COMPANION:enabled?'1':'0'})
  await stack.start({frontendMode:'fastapi'})
  const csp=(await fetch(stack.webUrl)).headers.get('content-security-policy')
  check('compiled frontend CSP grants exact companion only when separately enabled',csp.includes('http://127.0.0.1:17643')===enabled&& !csp.includes('connect-src *'))
  if(enabled){
    // Exact same production server/validation; test-only fake inference model.
    const fixture=`import sys
import inkplot_local_companion as c
from test_local_companion import FakeRuntime
s=c.State(sys.argv[1],FakeRuntime())
s.code='a'*43
server=c.Server(s)
print("READY",flush=True)
server.serve_forever()`
    if(native||actualMetadata){
      const scratch=process.env.INKPLOT_LOCAL_EVIDENCE??stack.runDir;await mkdir(scratch,{recursive:true})
      companion=spawn('python3',['-B','inkplot_local_companion.py','--origin',stack.webUrl,...(native?['--macos-text-only']:['--models',process.env.INKPLOT_LOCAL_MODELS]),'--runtime-dir',scratch],{cwd:join(REPO_ROOT,'local-companion'),stdio:['ignore','pipe','pipe']})
    }else companion=spawn('python3',['-B','-c',fixture,stack.webUrl],{cwd:join(REPO_ROOT,'local-companion'),stdio:['ignore','pipe','pipe']})
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('companion readiness timeout')),native||actualMetadata?130000:10000);let output='';companion.on('exit',()=>{clearTimeout(timer);reject(Error('companion exited'))});companion.stdout.on('data',d=>{output+=d.toString();if(native||actualMetadata){const match=/One-time pairing code.*: ([A-Za-z0-9_-]{43})\n/.exec(output);if(match){pairingCode=match[1];clearTimeout(timer);resolve()}}else if(output.includes('READY')){clearTimeout(timer);resolve()}})})
  }
  browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic local teacher',email:'localteacher@example.com',password:'Synthetic-local-only!2026'})
  const student=await post('/auth/register',undefined,{name:'Synthetic local student',email:'localstudent@example.com',password:'Synthetic-local-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Synthetic companion verification',subject:'Math'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',student.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+student.user.id+'/admit',owner.access_token)
  async function open(actor){
    const context=await browser.newContext({viewport:{width:viewportWidth,height:viewportWidth===390?844:900},reducedMotion:'reduce'}),p=await context.newPage(),frames=[],requests=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push({url:r.url(),method:r.method(),body:r.postData(),headers:r.headers()}))
    await p.addInitScript(({token,theme})=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme',theme)},{token:actor.access_token,theme})
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'real room join')
    await until(()=>p.evaluate(t=>document.documentElement.dataset.theme===t,theme),'actual theme preference applied')
    return {p,requests}
  }
  const host=await open(owner),peer=await open(student),p=host.p
  const evidence=process.env.INKPLOT_LOCAL_EVIDENCE??join(stack.runDir,'companion')
  await mkdir(evidence,{recursive:true})
  const panel=p.getByRole('dialog',{name:'Private math assistance'}),settings=p.getByRole('region',{name:'AI settings'})
  const localRequests=()=>host.requests.filter(r=>r.url.startsWith('http://127.0.0.1:17643/'))
  await btn(p,'AI tools').click();await panel.waitFor()
  await p.getByRole('tab',{name:'AI settings'}).click();await settings.waitFor()
  await settings.getByLabel('Preferred provider mode').selectOption('local')
  check('student has no AI affordance and local selection alone causes no connection',await btn(peer.p,'AI tools').count()===0&&localRequests().length===0)
  if(!enabled){
    check('default-off local setting never exposes pairing input',await settings.getByLabel('Local pairing code').count()===0)
  }else{
    await settings.getByLabel('Local pairing code').fill(pairingCode)
    await btn(settings,'Pair local companion').click()
    await settings.getByLabel('Installed local vision model').waitFor()
    check('actual fixed loopback pair and metadata discovery',localRequests().some(r=>r.url.endsWith('/v1/pair'))&&localRequests().some(r=>r.url.endsWith('/v1/models')))
    const installed=settings.getByLabel('Installed local vision model');await installed.focus();check('selected local model control receives keyboard focus',await installed.evaluate(e=>document.activeElement===e));await installed.selectOption(native?'apple-vision:literal-text':actualMetadata?process.env.INKPLOT_LOCAL_SELECTED_MODEL:'local-test:1b')
    await settings.getByLabel('Image and equation recognition preference').selectOption('ask')
    check('installed model selected, no content send from mode/model/feature choice',localRequests().every(r=>!r.url.endsWith('/recognize')))
    check('local settings have no horizontal overflow',await settings.evaluate(e=>e.scrollWidth<=e.clientWidth+2))
    await settings.screenshot({path:join(evidence,'settings.png')})
    if(actualMetadata){
      const details=settings.locator('summary').filter({hasText:'Model details'});await details.focus();await details.press('Enter')
      check('actual installed model and pinned revision selected without inference',await settings.getByLabel('Installed local vision model').inputValue()===process.env.INKPLOT_LOCAL_SELECTED_MODEL&&await settings.getByText(new RegExp(process.env.INKPLOT_LOCAL_SELECTED_DIGEST.slice(0,12))).isVisible())
      const fontMetrics=await settings.locator('.assist-reader-details > summary, .assist-settings-card > summary').evaluateAll(nodes=>nodes.map(e=>({text:e.textContent,font:parseFloat(getComputedStyle(e).fontSize),height:e.getBoundingClientRect().height,weight:Number(getComputedStyle(e).fontWeight)})))
      check('all disclosure summaries use 14px readable font, 44px touch target and medium weight',fontMetrics.length>=3&&fontMetrics.every(x=>x.font>=14&&x.height>=44&&x.weight>=500))
      check('expanded model detail copy is 14px and comfortably spaced',await details.locator('..').locator('p').evaluateAll(nodes=>nodes.length>=2&&nodes.every(e=>parseFloat(getComputedStyle(e).fontSize)>=14&&parseFloat(getComputedStyle(e).lineHeight)>=20)))
      await p.screenshot({path:join(evidence,'expanded-model-details.png')})
      await details.press('Enter');check('local advanced model details keyboard-collapsible',await details.locator('..').evaluate(e=>!e.open))
      const privacy=settings.locator('summary').filter({hasText:'Privacy and session'});await privacy.focus();await privacy.press('Enter');check('privacy details keyboard-expandable and readable',await privacy.locator('..').evaluate(e=>e.open)&&await privacy.locator('..').locator('p').evaluate(e=>parseFloat(getComputedStyle(e).fontSize)>=14));await privacy.press('Enter')
      await installed.scrollIntoViewIfNeeded()
      await p.screenshot({path:join(evidence,'actual-installed-model.png')})
      await btn(settings,'Disconnect').click();await until(()=>localRequests().some(r=>r.url.endsWith('/revoke')),'local session revoke')
      check('actual local metadata connection revoked with zero inference',localRequests().every(r=>!r.url.endsWith('/recognize')))
    }else{
    await p.getByRole('tab',{name:'Tools',exact:true}).click();await panel.waitFor()
    await btn(panel,'Use a private local image').click()
    const visual=panel.getByRole('region',{name:'Private visual source editor'});await visual.waitFor()
    const image=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=360;c.height=96;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.fillStyle='black';g.font='32px sans-serif';g.fillText('2x + 3 = 7',24,60);return c.toDataURL('image/png').split(',')[1]})
    await visual.getByLabel('Choose private image').setInputFiles({name:'synthetic-equation.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
    await visual.locator('[data-private-crop-canvas]').waitFor()
    const read=btn(visual,'Read reviewed crop locally')
    check('actual crop alone cannot trigger model inference',await read.isDisabled()&&localRequests().every(r=>!r.url.endsWith('/recognize')))
    await visual.getByRole('checkbox',{name:/I approve sending only/}).check()
    await visual.getByLabel('Crop width percent').fill('95')
    check('crop edit resets exact destination consent',await read.isDisabled())
    await visual.getByRole('checkbox',{name:/I approve sending only/}).check()
    await read.click();await visual.getByLabel('Editable visual reading').waitFor({timeout:native?80000:30000})
    const recognition=localRequests().find(r=>r.url.endsWith('/recognize')),data=JSON.parse(recognition.body)
    check('actual companion receives only bounded composited pixels, pinned model and consent; no room credentials',Object.keys(data).sort().join(',')==='consent,digest,image_base64,model,request_id,schema_version,source'&&data.consent===true&&data.source==='image'&&data.model===(native?'apple-vision:literal-text':'local-test:1b')&&data.image_base64!==image&&!recognition.body.includes(owner.access_token)&&!recognition.body.includes(room.id))
    const draft=await visual.getByLabel('Editable visual reading').inputValue()
    check('unconfirmed model reading rendered without public or checker action',(native?draft.replace(/\s/g,'').toLowerCase()==='2x+3=7':draft==='2*x+3=7')&&await btn(visual,'Use reviewed formula').isDisabled()&&host.requests.every(r=>!r.url.includes('/assistance/v1/interpret'))&&await peer.p.locator('[data-private-crop-canvas]').count()===0)
    await visual.screenshot({path:join(evidence,'review.png')})
    if(native){check('native system reader is truthfully labelled literal, not math OCR',await visual.getByText(/Literal text extraction may omit/).count()===1);await visual.getByLabel('Editable visual reading').fill('2*x+3=7')}
    await visual.getByRole('checkbox',{name:/compared the crop/}).check();await btn(visual,'Use reviewed formula').click();await visual.waitFor({state:'detached'})
    check('only teacher-reviewed text survives crop disposal',await panel.getByLabel('Private formula').inputValue()==='2*x+3=7'&&await p.locator('[data-private-crop-canvas]').count()===0)
    await panel.getByLabel('Operation',{exact:true}).selectOption('solve_and_graph');await panel.getByLabel('Real domain').selectOption('reals')
    await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    check('independent mathematical intent still requires confirmation',await panel.getByRole('region',{name:'Final answer'}).count()===0)
    await btn(panel,'Solve & graph').click();await panel.getByRole('region',{name:'Final answer'}).waitFor();await panel.locator('[data-private-preview]').waitFor()
    check('actual independent checker solves x=2 and previews graph privately',await panel.locator('.assist-final').textContent()==='2'&&await peer.p.locator('article[data-graph-view]').count()===0)
    const storage=await p.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}))
    check('one-time pairing code and local crop/reading not persisted; no image bytes to classroom backend',!storage.includes(pairingCode)&&!storage.includes(data.digest)&&!storage.includes(data.image_base64)&&host.requests.filter(r=>!r.url.startsWith('http://127.0.0.1:17643/')).every(r=>!r.body?.includes(data.image_base64)))
    await btn(p,'AI tools').click();await panel.waitFor({state:'hidden'})
    await until(()=>localRequests().some(r=>r.url.endsWith('/revoke')),'local session revoke')
    check('closing workspace revokes local session; peer never contacts companion',peer.requests.every(r=>!r.url.startsWith('http://127.0.0.1:17643/')))
    await btn(p,'AI tools').click();await panel.waitFor();await p.getByRole('tab',{name:'AI settings'}).click()
    check('reopen restores disabled preference, not the paired session',await settings.getByLabel('Preferred provider mode').inputValue()==='disabled'&&await settings.getByLabel('Installed local vision model').count()===0)
    }
  }
  check('no JavaScript errors',errors.length===0)
  await writeFile(join(evidence,'result.json'),JSON.stringify({engine,enabled,native,actualMetadata,viewportWidth,theme,checks,errors},null,2))
  console.log('LOCAL_COMPANION_BROWSER_PASS',checks.length)
}finally{clearTimeout(end);companion?.kill(native||actualMetadata?'SIGINT':'SIGTERM');await browser?.close();await stack.stop()}
