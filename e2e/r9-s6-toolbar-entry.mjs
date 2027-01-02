/** Final S6 toolbar glyph discoverability and accessible keyboard only.
 * The actual broader S6 workflow is tested by the other exact suites. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join,relative } from 'node:path'
import { createHash } from 'node:crypto'
import { mkdir,writeFile,readdir,readFile } from 'node:fs/promises'
import { Stack,apiRequest,FRONTEND_DIR,sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const enabled=process.env.INKPLOT_S6_DISABLED!=='1'
const deviceScaleFactor=Number(process.env.INKPLOT_S6_DPR??1)
assert([1,2].includes(deviceScaleFactor),'native icon DPR must be 1 or 2')
process.env.VITE_INKPLOT_ASSISTANCE_UI=enabled?'1':'0'
const stack=new Stack(),checks=[]
let browser
const timeout=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},150000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label)=>{const end=performance.now()+12000;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const yPaths=['M1.0 20.25h5M3.25 20.25 7.75 5.25H10.5L14.9 20.25M10.8 20.25h4.9M7.75 5.25l4.5 15M5.15 14.25h5.3','M17.25 5.25c1.6.28 3.5.28 5.25 0M18.75 5.5v14.5M21.75 5.5v14.5M17.25 20.25c1.6-.28 3.5-.28 5.25 0']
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
    const p=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor,reducedMotion:'reduce'}),frames=[],requests=[]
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
    const markInfo=()=>assist.locator('svg[data-ai-tools-mark]').evaluate(e=>({paths:[...e.querySelectorAll('path')].map(v=>v.getAttribute('d')),stroke:e.getAttribute('stroke-width'),hidden:e.getAttribute('aria-hidden'),focusable:e.getAttribute('focusable'),grid:e.getAttribute('viewBox'),width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,text:e.querySelectorAll('text').length,pointer:getComputedStyle(e).pointerEvents}))
    const exactMark=m=>JSON.stringify(m.paths)===JSON.stringify(yPaths)&&m.stroke==='1.5'&&m.hidden==='true'&&m.focusable==='false'&&m.grid==='0 0 24 24'&&m.width===16&&m.height===16&&m.text===0&&m.pointer==='none'
    const initialMark=await markInfo();check('exact selected Y serif outlines, actual native 16px size, no font or focus surface',exactMark(initialMark),initialMark)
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
    const permissions=settings.locator('summary').filter({hasText:'Reading permissions'})
    const imagePreference=settings.getByLabel('Image and equation recognition preference')
    check('built-in mode starts with the reader preferences collapsed',await permissions.isVisible()&&!await imagePreference.isVisible())
    await permissions.focus();await host.p.keyboard.press('Enter')
    check('reader preferences are available from the keyboard',await imagePreference.isVisible())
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
    const keypadToggle=panel.getByText('Scientific keypad',{exact:true})
    await keypadToggle.click()
    const keypad=panel.getByRole('group',{name:'Formula keys'})
    const keyBounds=await keypad.evaluate(e=>({client:e.clientWidth,scroll:e.scrollWidth,targets:[...e.querySelectorAll('button')].map(b=>b.getBoundingClientRect().height)}))
    check('scientific keypad fits the mobile inspector with 44px touch targets',keyBounds.scroll<=keyBounds.client+1&&keyBounds.targets.every(height=>height>=44),keyBounds)
    await keypadToggle.click()
    await settingsTab.click();await settings.waitFor()
    const settingsBounds=()=>settings.evaluate(e=>({client:e.clientWidth,scroll:e.scrollWidth,controls:[...e.querySelectorAll('select,button,summary')].filter(b=>b.getClientRects().length).map(b=>({height:b.getBoundingClientRect().height,inside:b.getBoundingClientRect().left>=e.getBoundingClientRect().left-1&&b.getBoundingClientRect().right<=e.getBoundingClientRect().right+1}))}))
    const collapsed=await settingsBounds()
    await permissions.click()
    const expanded=await settingsBounds()
    check('mobile settings controls fit with both collapsed and expanded permissions',expanded.controls.length>collapsed.controls.length&&[collapsed,expanded].every(bounds=>bounds.scroll<=bounds.client+1&&bounds.controls.every(b=>b.height>=44&&b.inside)),{collapsed,expanded})
    await permissions.click()
    await host.p.screenshot({path:join(evidence,'mobile-ai-settings.png')})
    await btn(host.p,'Close inspector').click();await panel.waitFor({state:'hidden'})
    const headerInfo=()=>host.p.locator('.workspace-inspector-frame:has(.assist-workspace) .workspace-inspector-glyph').evaluate(e=>{const pseudo=getComputedStyle(e,'::before');return {mask:decodeURIComponent(pseudo.maskImage),width:parseFloat(pseudo.width),height:parseFloat(pseudo.height),content:pseudo.content,oldGlyph:getComputedStyle(e.querySelector('svg')).display,color:pseudo.backgroundColor}})
    const exactHeader=m=>yPaths.every(d=>m.mask.includes(d))&&m.mask.includes("stroke-width='1.5'")&&m.width===17&&m.height===17&&m.oldGlyph==='none'&&m.content==='""'
    const settle=width=>until(()=>host.p.evaluate(async width=>{
      const expected=width===390?'mobile':'desktop',snap=()=>{const b=document.querySelector('button[aria-label="AI tools"]'),t=b?.closest('.math-toolbar'),rail=document.querySelector('[data-workspace-rail="'+expected+'"]');if(!b?.isConnected||!t?.isConnected||!rail?.isConnected||innerWidth!==width||Boolean(document.querySelector('.excalidraw--mobile'))!==(expected==='mobile'))return null;const r=t.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth+1?{x:r.x,y:r.y,width:r.width,height:r.height}:null};const a=snap();if(!a)return null;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const b=snap();return b&&Object.keys(a).every(k=>Math.abs(a[k]-b[k])<1)?b:null
    },width),'stable actual toolbar '+width)
    for(const theme of ['light','dark']){
      await host.p.setViewportSize({width:1440,height:960});await host.p.evaluate(t=>localStorage.setItem('math-classroom-theme',t),theme);await host.p.reload({waitUntil:'domcontentloaded'});await until(()=>host.p.evaluate(t=>document.documentElement.dataset.theme===t,theme),'stored actual classroom theme');await assist.waitFor()
      for(const width of [1440,390]){
        await host.p.setViewportSize({width,height:width===1440?960:844});await assist.waitFor();const clip=await settle(width);const mark=await markInfo();const targets=await assist.evaluate(e=>{const a=e.getBoundingClientRect(),b=document.querySelector('button[aria-label="Insert equation"]').getBoundingClientRect();return {sameTarget:a.width===b.width&&a.height===b.height,width:a.width,height:a.height}})
        if(width===1440)await host.p.screenshot({path:join(evidence,'y-toolbar-'+theme+'.png'),clip})
        await assist.click();await panel.waitFor();await until(()=>host.p.evaluate(()=>document.activeElement?.textContent==='Solve & graph tools'),'open marker header');const header=await headerInfo(),freshMark=await markInfo();
        const geometry=await hub.evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,targets:[...e.querySelectorAll('button')].map(b=>b.getBoundingClientRect().height)}))
        check(theme+' '+width+'px exact same Y toolbar and private panel mask, native control geometry preserved',exactMark(mark)&&exactMark(freshMark)&&exactHeader(header)&&targets.sameTarget&&geometry.scroll<=geometry.width+1&&geometry.targets.every(h=>h>=44),{toolbar:mark,header,targets,geometry})
        if(width===1440)await host.p.locator('.workspace-inspector-frame:has(.assist-workspace) .workspace-inspector-head').screenshot({path:join(evidence,'y-panel-header-'+theme+'.png')});else await host.p.screenshot({path:join(evidence,'y-mobile-'+theme+'.png')})
        await host.p.keyboard.press('Escape');await panel.waitFor({state:'hidden'});await until(()=>host.p.evaluate(()=>document.activeElement?.getAttribute('aria-label')==='AI tools'),'responsive focus restoration')
      }
    }
    check('exact opted-in icon renders in both themes and viewport sizes without any private POST or participant affordance',host.requests.every(([method,path])=>!path.includes('/assistance/v1/')||method==='GET')&&await btn(peer.p,'AI tools').count()===0)

  }else{
    await sleep(500)
    check('final compiled ordinary toolbar has existing equation but no Math assist and zero private requests',await btn(host.p,'Insert equation').count()===1&&await btn(host.p,'AI tools').count()===0&&await host.p.locator('[data-ai-tools-mark]').count()===0&&host.requests.every(([,path])=>!path.includes('/assistance/v1/')))
    const files={},found=[];async function collect(dir){for(const d of await readdir(dir,{withFileTypes:true})){const path=join(dir,d.name);if(d.isDirectory())await collect(path);else if(d.isFile()){const data=await readFile(path),name=relative(stack.distDir,path);files[name]=createHash('sha256').update(data).digest('hex');if(/\.(?:js|css)$/.test(name)&&['data-ai-tools-mark',yPaths[0],yPaths[1]].some(mark=>data.includes(mark)))found.push(name)}}}await collect(stack.distDir)
    check('actual default-off build excludes private Y mark and mask from emitted assets',found.length===0,{assets:Object.keys(files).length,found})
    await writeFile(join(evidence,'default-off-asset-digests.json'),JSON.stringify(files,null,2)+'\n')

  }
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,enabled,deviceScaleFactor},null,2))
}finally{clearTimeout(timeout);await browser?.close();await stack.stop()}
