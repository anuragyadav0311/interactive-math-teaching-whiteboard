/** Final S6 toolbar glyph discoverability and accessible keyboard only.
 * The actual broader S6 workflow is tested by the other exact suites. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir,writeFile } from 'node:fs/promises'
import { Stack,apiRequest,FRONTEND_DIR,sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const enabled=process.env.INKPLOT_S6_DISABLED!=='1'
process.env.VITE_INKPLOT_ASSISTANCE_UI=enabled?'1':'0'
const stack=new Stack(),checks=[]
let browser
const timeout=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},150000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label)=>{const end=performance.now()+12000;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_TIDY:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_PRACTICE:'1'})
  if(enabled){
    const local=stack.backendEnv.bind(stack)
    // Inert synthetic declarations only, never resolve, connect, authenticate
    // or use an actual provider. Verify that status reveals no identity data.
    stack.backendEnv=()=>({...local(),ASSISTANCE_PROVIDER_CONFIG_JSON:JSON.stringify({mode:'local',declarations:[
      {mode:'local',identity:{transport_id:'mock-local',model_id:'opaque-local/model',revision:'artifact-02'},endpoint:'http://127.0.0.1:11434/v1/interpret',pinned_addresses:['127.0.0.1'],operator_approved:true},
      {mode:'hosted',identity:{transport_id:'mock-hosted',model_id:'opaque-hosted/model',revision:'artifact-01'},endpoint:'https://api.example.com/v1/interpret',pinned_addresses:['8.8.8.8'],secret_ref:'PROVIDER_HOSTED_SERVER_REF',operator_approved:true}
    ]})})
  }
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic toolbar teacher',email:'s6toolbarhost@example.com',password:'Synthetic-S6-only!2026'})
  const guest=await post('/auth/register',undefined,{name:'Synthetic toolbar guest',email:'s6toolbarguest@example.com',password:'Synthetic-S6-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Synthetic toolbar check',subject:'Math'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true}})
  async function open(actor){
    const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'}),frames=[],requests=[]
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push([r.method(),new URL(r.url()).pathname]))
    await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'real room join')
    return {p,requests}
  }
  const host=await open(owner),peer=await open(guest)
  const evidence=process.env.INKPLOT_S6_EVIDENCE??join(stack.runDir,'toolbar');await mkdir(evidence,{recursive:true})
  if(enabled){
    const assist=btn(host.p,'AI tools');await assist.waitFor()
    const glyph=locator=>locator.locator('svg path').first().getAttribute('d')
    const math=await glyph(assist),equation=await glyph(btn(host.p,'Insert equation'))
    check('actual compiled host toolbar has distinct existing glyph for Math assist and unchanged Sigma Insert equation',await assist.count()===1&&math&&equation&&math!==equation&&await btn(peer.p,'AI tools').count()===0,{math,equation})
    await host.p.locator('.math-toolbar').screenshot({path:join(evidence,'compiled-toolbar.png')})
    await assist.focus();await host.p.keyboard.press('Enter')
    const panel=host.p.getByRole('dialog',{name:'Private math assistance'});await panel.waitFor()
    const hub=panel.getByRole('region',{name:'AI tools navigation'})
    await until(()=>host.p.evaluate(()=>document.activeElement?.textContent==='Solve & graph tools'),'AI tools first navigation focus')
    check('one host hub advertises local tools honestly, with no automatic OCR/action',await hub.getByText('Automatic reading not connected.').count()===1&&await btn(hub,'Image & ink').count()===1&&await btn(peer.p,'AI tools').count()===0)
    const settingsTab=host.p.getByRole('tab',{name:'AI settings'}),toolsTab=host.p.getByRole('tab',{name:'Tools',exact:true})
    const settings=host.p.getByRole('region',{name:'AI settings'})
    const stores=()=>host.p.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}))
    await panel.getByLabel('Private formula').fill('x+1=2')
    const beforeSettings=await stores()
    await settingsTab.click();await settings.waitFor()
    check('dedicated settings tab shows local/hosted redacted declarations without actual connection',await settings.getByText('No AI model connected').count()===1&&(await settings.textContent()).includes('Hosted API / Local AI server')&&await settings.locator('input').count()===0&&!(await settings.textContent()).includes('opaque-local/model')&&!(await settings.textContent()).includes('PROVIDER_HOSTED_SERVER_REF')&&!(await settings.textContent()).includes('127.0.0.1'))
    await settings.getByLabel('Preferred provider mode').selectOption('hosted')
    check('teacher preference cannot override operator-selected local mode',(await settings.getByRole('status',{name:'Preferred provider availability'}).textContent()).includes('not selected by the deployment operator'))
    await settings.getByLabel('Preferred provider mode').selectOption('local')
    await settings.getByLabel('Image and equation recognition preference').selectOption('ask')
    check('declared and approved local mode plus ask preference still cannot send to an unconnected model',(await settings.getByRole('status',{name:'Preferred provider availability'}).textContent()).includes('no real inference adapter is connected')&&await stores()===beforeSettings&&host.requests.every(([method,path])=>!path.includes('/assistance/v1/')||method==='GET'))
    await toolsTab.click();await panel.waitFor()
    check('settings navigation preserves current private workspace formula',await panel.getByLabel('Private formula').inputValue()==='x+1=2')
    await settingsTab.click();await settings.waitFor()
    check('preferences persist only during this open workspace',await settings.getByLabel('Image and equation recognition preference').inputValue()==='ask')
    await toolsTab.click();await panel.waitFor()
    await panel.getByLabel('Private formula').fill('')
    await btn(hub,'Image & ink').focus();await host.p.keyboard.press('Enter')
    const visual=panel.getByRole('region',{name:'Private image or ink sources'})
    await until(()=>host.p.evaluate(()=>document.activeElement?.getAttribute('aria-label')==='Private image or ink sources'),'keyboard navigation to image and ink')
    check('without compatible selected ink, explains exact selection and offers no false smoothing action',await visual.getByText(/select complete unlocked ordinary strokes/).count()===1&&await btn(visual,'Smooth strokes').count()===0)
    await btn(hub,'Solve & graph tools').focus();await host.p.keyboard.press('Enter')
    await until(()=>host.p.evaluate(()=>document.activeElement?.tagName==='TEXTAREA'),'keyboard navigation to private formula')
    await host.p.keyboard.press('Escape');await panel.waitFor({state:'hidden'})
    await until(()=>host.p.evaluate(()=>document.activeElement?.getAttribute('aria-label')==='AI tools'),'opener focus return')
    check('actual compiled AI hub opens with Enter, focuses chosen tool and restores opener on Escape',host.requests.every(([method,path])=>!path.includes('/assistance/v1/')||method==='GET')&&peer.requests.every(([,path])=>!path.includes('/assistance/v1/')))
    await assist.click();await panel.waitFor()
    await settingsTab.click();await settings.waitFor()
    check('closing and reopening resets non-authoritative preferences without storage',await settings.getByLabel('Preferred provider mode').inputValue()==='disabled'&&await settings.getByLabel('Image and equation recognition preference').inputValue()==='never')
    await toolsTab.click();await panel.waitFor()
    const practice=host.p.getByRole('dialog',{name:'Similar practice questions'})
    const practiceAction=btn(panel,'Practice questions')
    const studyPath=await glyph(practiceAction)
    check('practice shortcut uses the selected study-book outline, with its decorative glyph hidden',studyPath?.startsWith('M12 19.5c-2')&&await practiceAction.locator('svg').first().getAttribute('aria-hidden')==='true'&&await practiceAction.locator('svg').first().getAttribute('stroke-width')==='1.75')
    await practiceAction.click();await practice.waitFor();await panel.waitFor({state:'hidden'})
    check('the private question generation action uses the same book mark',await glyph(btn(practice,'Generate private questions'))===studyPath)
    check('AI hub opens exactly one existing practice dialog and retires its private math inspector',await practice.count()===1)
    await btn(practice,'Close').click();await practice.waitFor({state:'hidden'})
    await btn(host.p,'Board menu').click()
    const boardPractice=btn(host.p,'Similar practice questions…')
    check('existing Board menu practice shortcut uses the same book mark',await glyph(boardPractice)===studyPath)
    await boardPractice.click();await practice.waitFor()
    check('existing Board menu remains a shortcut to the same dialog, no provider or private POST on launch',await practice.count()===1&&host.requests.every(([method,path])=>!path.includes('/assistance/v1/')||method==='GET'))
    await btn(practice,'Close').click();await practice.waitFor({state:'hidden'})
    await host.p.setViewportSize({width:390,height:844});await assist.click();await panel.waitFor()
    const bounds=await hub.evaluate(e=>({client:e.clientWidth,scroll:e.scrollWidth,buttons:[...e.querySelectorAll('button')].map(b=>({height:b.getBoundingClientRect().height,inside:b.getBoundingClientRect().left>=e.getBoundingClientRect().left-1&&b.getBoundingClientRect().right<=e.getBoundingClientRect().right+1}))}))
    check('mobile AI tools controls stay within panel with 44px touch targets',bounds.scroll<=bounds.client+1&&bounds.buttons.length>=2&&bounds.buttons.every(b=>b.height>=44&&b.inside),bounds)
    await host.p.screenshot({path:join(evidence,'mobile-ai-tools.png')})
    await settingsTab.click();await settings.waitFor()
    const settingsBounds=await settings.evaluate(e=>({client:e.clientWidth,scroll:e.scrollWidth,controls:[...e.querySelectorAll('select,button')].map(b=>({height:b.getBoundingClientRect().height,inside:b.getBoundingClientRect().left>=e.getBoundingClientRect().left-1&&b.getBoundingClientRect().right<=e.getBoundingClientRect().right+1}))}))
    check('mobile settings controls do not overflow and remain at least 44px high',settingsBounds.scroll<=settingsBounds.client+1&&settingsBounds.controls.every(b=>b.height>=44&&b.inside),settingsBounds)
    await host.p.screenshot({path:join(evidence,'mobile-ai-settings.png')})
  }else{
    await sleep(500)
    check('final compiled ordinary toolbar has existing equation but no Math assist and zero private requests',await btn(host.p,'Insert equation').count()===1&&await btn(host.p,'AI tools').count()===0&&host.requests.every(([,path])=>!path.includes('/assistance/v1/')))
  }
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,enabled},null,2))
}finally{clearTimeout(timeout);await browser?.close();await stack.stop()}
