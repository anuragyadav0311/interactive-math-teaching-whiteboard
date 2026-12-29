/** Actual compiled host + student views, ordinary authenticated server route,
 * fixture-only synthetic adapter. No real hosted connection/credential. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,BACKEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const enabled=process.env.INKPLOT_HOSTED_DISABLED!=='1'
const sameHost=process.env.INKPLOT_SERVER_READER==='same_host'
const settingsOnly=process.env.INKPLOT_SETTINGS_ONLY==='1'
const theme=process.env.INKPLOT_READER_THEME??'light'
const stack=new Stack(),checks=[],errors=[];let browser
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
const check=(name,ok,details={})=>{assert(ok,name);checks.push(name);console.log('PASS',name,JSON.stringify(details))}
const until=async(fn,l,ms=16000)=>{const end=performance.now()+ms;while(performance.now()<end){if(await fn())return;await sleep(50)}throw Error('Missing '+l)}
const timeout=setTimeout(async()=>{await browser?.close();await stack.stop();process.exit(1)},220000).unref()
try{
  const env=stack.backendEnv.bind(stack),launch=stack.launch.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_HOSTED:'1',ASSISTANCE_HOSTED_VISUAL:enabled&&!sameHost?'1':'0',ASSISTANCE_SAME_HOST_OLLAMA:enabled&&sameHost?'1':'0'})
  if(enabled)stack.launch=(name,command,args,options)=>name==='backend'?launch(name,command,args.map(a=>a==='app.main:app'?'hosted_visual_fixture_app:app':a),{...options,env:{...options.env,PYTHONPATH:join(BACKEND_DIR,'tests','fixtures')}}):launch(name,command,args,options)
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic hosted teacher',email:'hostedteacher@example.com',password:'Synthetic-hosted-only!2026'})
  const student=await post('/auth/register',undefined,{name:'Synthetic hosted student',email:'hostedstudent@example.com',password:'Synthetic-hosted-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Synthetic hosted verification',subject:'Math'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',student.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+student.user.id+'/admit',owner.access_token)
  async function open(actor,width=1440,height=900,roomCode=room.room_code){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'}),p=await context.newPage(),frames=[],requests=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push({url:r.url(),method:r.method(),body:r.postData()}))
    await p.addInitScript(({token,theme})=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme',theme)},{token:actor.access_token,theme})
    await p.goto(stack.webUrl+'/classroom/'+roomCode)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'real room join')
    await until(()=>p.evaluate(t=>document.documentElement.dataset.theme===t,theme),'actual theme preference applied')
    return {p,requests,context}
  }
  const peer=await open(student),evidence=process.env.INKPLOT_HOSTED_EVIDENCE??join(stack.runDir,'hosted-visual')
  await mkdir(evidence,{recursive:true})
  for(const width of enabled?[1440,390]:[1440]){
    const host=await open(owner,width,width===390?844:900),p=host.p,suffix=String(width)
    const panel=p.getByRole('dialog',{name:'Private math assistance'}),settings=p.getByRole('region',{name:'AI settings'})
    const readingRequests=()=>host.requests.filter(r=>r.url.endsWith(sameHost?'/assistance/v1/same_host_visual':'/assistance/v1/hosted_visual'))
    await btn(p,'AI tools').click();await panel.waitFor()
    await p.getByRole('tab',{name:'AI settings'}).click();await settings.waitFor()
    const mode=settings.getByLabel('Preferred provider mode')
    await mode.focus();check(suffix+' provider selector has keyboard focus',await mode.evaluate(e=>document.activeElement===e));await mode.selectOption(sameHost?'same_host':'hosted')
    check(suffix+' no student AI control or automatic hosted send',await btn(peer.p,'AI tools').count()===0&&readingRequests().length===0)
    if(!enabled){
      check('default-off hosted profile absent',await settings.getByLabel(sameHost?'Approved server local model':'Approved hosted profile').count()===0)
      await host.context.close();continue
    }
    if(sameHost){check(suffix+' no same-host discovery before explicit check',host.requests.every(r=>!r.url.endsWith('/same_host_readers')));await btn(settings,'Check server models').click()}
    const select=settings.getByLabel(sameHost?'Approved server local model':'Approved hosted profile');await select.waitFor();await select.focus();check(suffix+' profile selector has keyboard focus',await select.evaluate(e=>document.activeElement===e));await select.selectOption(sameHost?'fixture_local':'fixture_reader')
    await settings.getByLabel('Image and equation recognition preference').selectOption('ask')
    check(suffix+' configured synthetic approved profile chosen, not called',await select.inputValue()===(sameHost?'fixture_local':'fixture_reader')&&readingRequests().length===0)
    const advanced=settings.locator('summary').filter({hasText:'Connection details and privacy'});await advanced.focus();await advanced.press('Enter')
    check(suffix+' advanced details keyboard expandable',await advanced.locator('..').evaluate(e=>e.open))
    check(suffix+' all provider disclosures 14px and 44px targets',await settings.locator('.assist-settings-card > summary,.assist-reader-details > summary').evaluateAll(nodes=>nodes.length>=2&&nodes.every(e=>parseFloat(getComputedStyle(e).fontSize)>=14&&e.getBoundingClientRect().height>=44)))
    await advanced.press('Enter')
    check(suffix+' advanced details collapsed and no horizontal overflow',await advanced.locator('..').evaluate(e=>!e.open)&&await settings.evaluate(e=>e.scrollWidth<=e.clientWidth+2))
    await select.scrollIntoViewIfNeeded();await p.screenshot({path:join(evidence,'settings-'+suffix+'.png')})
    if(settingsOnly){await host.context.close();continue}
    await p.getByRole('tab',{name:'Tools',exact:true}).click();await panel.waitFor()
    await btn(panel,'Read handwriting photo').click()
    const visual=panel.getByRole('region',{name:'Private visual source editor'});await visual.waitFor()
    const image=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=360;c.height=96;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,360,96);g.fillStyle='black';g.font='32px sans-serif';g.fillText('2x + 3 = 7',24,60);return c.toDataURL('image/png').split(',')[1]})
    await visual.getByLabel('Choose private image').setInputFiles({name:'synthetic-equation.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
    await visual.locator('[data-private-crop-canvas]').waitFor()
    const action=btn(visual,sameHost?'Read approved crop on server':'Read approved crop with hosted API')
    check(suffix+' hosted transfer visibly distinguished, one primary disabled until consent',await action.isDisabled()&&await visual.getByRole('button',{name:'Confirm crop and review reading'}).isVisible()===false&&readingRequests().length===0)
    await action.scrollIntoViewIfNeeded();await p.screenshot({path:join(evidence,'consent-'+suffix+'.png')})
    const consent=visual.getByRole('checkbox',{name:/I approve sending only this cropped/})
    await consent.check();await visual.getByLabel('Crop width percent').fill('95')
    check(suffix+' crop edit revokes hosted consent',await action.isDisabled())
    await consent.check();await action.click();await visual.getByLabel('Editable visual reading').waitFor()
    const data=JSON.parse(readingRequests()[0].body)
    check(suffix+' one exact bounded consented crop request; no provider URL/key in browser',readingRequests().length===1&&Object.keys(data).sort().join(',')==='consent,image_base64,profile_id,profile_revision,request_id,schema_version,source'&&data.consent===true&&data.image_base64!==image&&!JSON.stringify(data).includes(owner.access_token))
    check(suffix+' draft not a proof and confirmation still required',await visual.getByLabel('Editable visual reading').inputValue()==='2*x+3=7'&&await btn(visual,'Use reviewed formula').isDisabled()&&await peer.p.locator('[data-private-crop-canvas]').count()===0)
    await visual.getByLabel('Editable visual reading').scrollIntoViewIfNeeded();await p.screenshot({path:join(evidence,'review-'+suffix+'.png')})
    await visual.getByRole('checkbox',{name:/compared the crop/}).check();await btn(visual,'Use reviewed formula').click();await visual.waitFor({state:'detached'})
    check(suffix+' reviewed formula reaches typed checker unchanged',await panel.getByLabel('Private formula').inputValue()==='2*x+3=7')
    await panel.getByLabel('Operation',{exact:true}).selectOption('solve_and_graph');await panel.getByLabel('Real domain').selectOption('reals')
    await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor().catch(async err=>{console.log('CHECKER_TIMEOUT_UI',await panel.textContent());await p.screenshot({path:join(evidence,'checker-timeout-'+suffix+'.png')});throw err})
    await btn(panel,'Solve & graph').click();await panel.getByRole('region',{name:'Final answer'}).waitFor();await panel.locator('[data-private-preview]').waitFor()
    check(suffix+' independent checked answer2 + private plot, no automatic sharing',await panel.locator('.assist-final').textContent()==='2'&&await peer.p.locator('article[data-graph-view]').count()===0)
    const store=await p.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}))
    check(suffix+' crop and profile not persisted',!store.includes(data.image_base64)&&!store.includes(data.profile_revision))
    await host.context.close()
  }
  if(enabled&&!settingsOnly){
    const endingOwner=await post('/auth/register',undefined,{name:'Synthetic handwriting late End',email:'handwriting-late-end@example.com',password:'Synthetic-hosted-only!2026'})
    const endingRoom=await post('/rooms',endingOwner.access_token,{name:'Disposable handwriting late End',subject:'Math'})
    const host=await open(endingOwner,1440,900,endingRoom.room_code),second=await open(endingOwner,1440,900,endingRoom.room_code),p=host.p
    const panel=p.getByRole('dialog',{name:'Private math assistance'}),settings=p.getByRole('region',{name:'AI settings'})
    await btn(p,'AI tools').click();await p.getByRole('tab',{name:'AI settings'}).click();await settings.getByLabel('Preferred provider mode').selectOption(sameHost?'same_host':'hosted')
    if(sameHost)await btn(settings,'Check server models').click()
    await settings.getByLabel(sameHost?'Approved server local model':'Approved hosted profile').selectOption(sameHost?'fixture_local':'fixture_reader');await settings.getByLabel('Image and equation recognition preference').selectOption('ask')
    await p.getByRole('tab',{name:'Tools',exact:true}).click();await btn(panel,'Read handwriting photo').click()
    const visual=panel.getByRole('region',{name:'Private visual source editor'})
    const bytes=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=360;c.height=96;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,360,96);g.fillStyle='black';g.font='32px serif';g.fillText('2*x+3=7',15,55);return c.toDataURL('image/png').split(',')[1]})
    await visual.getByLabel('Choose private image').setInputFiles({name:'synthetic-late-reading.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')});await p.locator('canvas[data-private-crop-canvas]').waitFor()
    let held=false,release;const gate=new Promise(r=>release=r)
    const routeName=sameHost?'same_host_visual':'hosted_visual';await p.route('**/assistance/v1/'+routeName,async route=>{const response=await route.fetch();assert(response.ok());held=true;await gate;await route.fulfill({response}).catch(()=>{})},{times:1})
    await visual.getByRole('checkbox',{name:/I approve sending only this cropped/}).check();await btn(visual,sameHost?'Read approved crop on server':'Read approved crop with hosted API').click();await until(()=>held,'genuine approved synthetic image response held')
    check('cancellable in-flight dedicated handwriting has no premature proposal',await visual.getByLabel('Editable visual reading').count()===0)
    await second.p.bringToFront();if(!await btn(second.p,'End session').isVisible())await second.p.getByRole('button',{name:/^People \(/}).click()
    await btn(second.p,'End session').click();await btn(second.p.getByRole('dialog',{name:'End this session?'}),'End Session').click()
    await panel.waitFor({state:'hidden'});await until(async()=>{const row=await apiRequest(stack.apiUrl,'GET','/rooms/'+endingRoom.id,{token:endingOwner.access_token});return row.status==='ENDED'&&row.active===false},'actual remote End before held specialist reply',70000)
    release();await sleep(200)
    check('late approved crop response after actual room closure cannot reopen handwriting, calculate or place',await panel.count()===0&&await p.locator('canvas[data-private-crop-canvas]').count()===0&&host.requests.filter(r=>r.url.endsWith('/'+routeName)).length===1&&host.requests.every(r=>!r.url.endsWith('/assistance/v1/interpret')&&!r.url.endsWith('/assistance/v1/place')))
    await second.context.close();await host.context.close()
  }
  check('no JavaScript errors or external hosted destination contacted',errors.length===0&&peer.requests.every(r=>!r.url.includes('/hosted_visual')))
  await writeFile(join(evidence,'result.json'),JSON.stringify({enabled,sameHost,settingsOnly,theme,checks,errors},null,2))
  console.log('HOSTED_VISUAL_BROWSER_PASS',checks.length)
}finally{clearTimeout(timeout);await browser?.close();await stack.stop()}
