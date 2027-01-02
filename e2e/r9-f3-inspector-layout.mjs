/** Actual compiled private AI inspector: geometry, independent scrolling, focus
 * and existing controls at desktop/compact/mobile widths in both themes.
 * Synthetic classroom only; no reader/provider or classroom writes. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir,writeFile } from 'node:fs/promises'
import { Stack,apiRequest,FRONTEND_DIR,sleep } from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.INKPLOT_F3_ENGINE||'chromium'
assert(['Chromium','chromium','webkit'].includes(engine))
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[],measurements=[];let browser,evidence
const deadline=setTimeout(async()=>{console.error('F3 deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},300000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));checks.push({name,ok:!!ok})}
const until=async(fn,label,ms=20000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const geometry=p=>p.evaluate(()=>{
  const frame=document.querySelector('.workspace-inspector-frame:has(.assist-workspace)')
  const body=frame.querySelector('.workspace-inspector-panel'),header=frame.querySelector('.workspace-inspector-head'),tabs=frame.querySelector('.workspace-inspector-tabs'),aside=frame.closest('.workspace-inspector'),rail=aside.closest('[data-workspace-rail]')
  const privacy=frame.querySelector('.assist-privacy'),zoom=document.querySelector('.zoom-actions')
  const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
  const size=e=>{const c=getComputedStyle(e);return {...rect(e),clientWidth:e.clientWidth,clientHeight:e.clientHeight,scrollWidth:e.scrollWidth,scrollHeight:e.scrollHeight,scrollTop:e.scrollTop,overflowX:c.overflowX,overflowY:c.overflowY,position:c.position}}
  const chain=[];for(let e=body;e&&chain.length<15;e=e.parentElement)chain.push({tag:e.tagName,cls:e.className?.baseVal??e.className,...size(e)})
  const bounds=body.getBoundingClientRect()
  const controls=[...body.querySelectorAll('button,input:not([type=checkbox]),select,textarea,summary')].filter(e=>e.getClientRects().length).map(e=>({label:e.getAttribute('aria-label')||e.textContent?.trim().slice(0,70)||e.labels?.[0]?.textContent||e.tagName,rect:rect(e),width:e.clientWidth,scroll:e.scrollWidth}))
  const focus=document.activeElement,fr=rect(focus),hit=fr&&document.elementFromPoint((fr.left+fr.right)/2,(fr.top+fr.bottom)/2)
  const headerHit=document.elementFromPoint(header.getBoundingClientRect().left+header.getBoundingClientRect().width/2,header.getBoundingClientRect().top+header.getBoundingClientRect().height/2)
  return {viewport:[innerWidth,innerHeight],theme:document.documentElement.dataset.theme,mode:rail?.dataset.workspaceRail,frame:size(frame),body:size(body),header:size(header),tabs:size(tabs),aside:size(aside),rail:rail&&size(rail),privacy:rect(privacy),zoom:rect(zoom),chain,controls,focus:{label:focus?.getAttribute('aria-label')||focus?.textContent?.trim().slice(0,60),rect:fr,hit:!!(focus&&hit&&(hit===focus||focus.contains(hit))),inBody:body.contains(focus),inside:!!fr&&fr.top>=bounds.top-2&&fr.bottom<=bounds.bottom+2},headerHit:header.contains(headerHit)}
})
const close=(a,b)=>Math.abs(a-b)<2
const measure=async(p,label)=>{const g=await geometry(p);measurements.push({label,...g});console.log('GEOMETRY',label,JSON.stringify({viewport:g.viewport,theme:g.theme,mode:g.mode,body:g.body,header:g.header,tabs:g.tabs,aside:g.aside,rail:g.rail,privacy:g.privacy,focus:g.focus,headerHit:g.headerHit,overflow:g.controls.filter(e=>e.rect.right>g.body.left+g.body.clientWidth+2||e.rect.left<g.body.left-1||e.scroll>e.width+2).map(e=>e.label)}));return g}
const snap=async(p,label)=>p.screenshot({path:join(evidence,label+'.png'),animations:'disabled'})
const fit=g=>g.body.scrollWidth<=g.body.clientWidth+1&&g.controls.every(e=>e.rect.left>=g.body.left-1&&e.rect.right<=g.body.left+g.body.clientWidth+2)
const pane=g=>g.body.scrollHeight>g.body.clientHeight+5&&g.body.top>=g.tabs.bottom-1&&g.tabs.top>=g.header.bottom-1&&g.body.bottom<=g.aside.bottom+1&&g.aside.top>=0&&g.aside.bottom<=g.viewport[1]+1&&g.headerHit
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_TIDY:'1',ASSISTANCE_PRACTICE:'1',ASSISTANCE_QUESTION_BANK:'0'})
  await stack.start({frontendMode:'fastapi'})
  evidence=process.env.INKPLOT_F3_EVIDENCE||join(stack.runDir,'f3');await mkdir(evidence,{recursive:true})
  browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,ignoreDefaultArgs:['--hide-scrollbars'],args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic F3 teacher',email:'f3-teacher@example.com',password:'SyntheticOnly-F3!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Disposable F3 layout classroom',subject:'Mathematics'})
  for(const theme of ['dark','light']){
    const ctx=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:engine==='webkit'?2:1,reducedMotion:'reduce'})
    const p=await ctx.newPage(),frames=[],privateWrites=[]
    p.setDefaultTimeout(16000);p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
    p.on('request',r=>{if(r.url().includes('/assistance/v1/')&&r.method()==='POST')privateWrites.push(new URL(r.url()).pathname)})
    await p.addInitScript(({token,theme})=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme',theme)}, {token:owner.access_token,theme})
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>f.payload?.joinReady),'actual room join')
    const assist=btn(p,'AI tools'),dialog=p.getByRole('dialog',{name:'Private math assistance'}),footer=dialog.getByRole('region',{name:'Private recheck options'})
    const body=p.locator('.workspace-inspector-frame:has(.assist-workspace) .workspace-inspector-panel')
    const settingsTab=p.getByRole('tab',{name:'AI settings'}),toolsTab=p.getByRole('tab',{name:'Tools',exact:true})
    const cases=[[1440,900,'desktop'],[1024,720,'compact'],[390,844,'mobile'],[320,740,'narrow-mobile'],[720,450,'zoom-effective']]
    for(const [width,height,label] of cases){
      await p.setViewportSize({width,height})
      // The pinned editor changes its mobile tree asynchronously on resize.
      // Observe the expected actual rail twice across paint; never open a
      // transient old desktop inspector that is about to be unmounted.
      await until(()=>p.evaluate(async ({w,mode})=>{
        const snap=()=>{const board=document.querySelector('.excalidraw'),rail=document.querySelector('[data-workspace-rail="'+mode+'"]'),trigger=document.querySelector('button[aria-label="AI tools"]');if(innerWidth!==w||!board||Boolean(board.classList.contains('excalidraw--mobile'))!==(mode==='mobile')||!rail?.isConnected||!trigger?.isConnected)return null;const r=trigger.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=w+1?[r.left,r.top,r.width,r.height]:null}
        const first=snap();if(!first)return null;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const second=snap();return second&&first.every((v,i)=>Math.abs(v-second[i])<1)
      },{w:width,mode:width<730?'mobile':'desktop'}),'stable actual native rail')
      await assist.focus();await p.keyboard.press('Enter');await dialog.waitFor()
      await until(()=>p.evaluate(()=>document.activeElement?.textContent==='Solve & graph tools'),'the focused menu command')
      const hub=await measure(p,theme+'-'+label+'-hub');await snap(p,theme+'-'+label+'-hub')
      check(theme+' '+label+' initial real hub has no horizontal spill, no covered header',hub.theme===theme&&fit(hub)&&hub.focus.hit&&hub.headerHit)
      if(hub.zoom){
        const zoom=p.locator('.zoom-actions'),before=await zoom.innerText()
        check(theme+' '+label+' inspector never covers native board zoom strip',hub.aside.bottom<=hub.zoom.top+1)
        await zoom.locator('.zoom-in-button').click();await until(async()=>await zoom.innerText()!==before,'native zoom changed')
        await zoom.locator('.zoom-out-button').click();await until(async()=>await zoom.innerText()===before,'native zoom restored')
        await dialog.waitFor()
        check(theme+' '+label+' real board zoom in/out remains clickable with private tools open',await dialog.isVisible())
      }
      await toolsTab.focus();await p.keyboard.press('ArrowRight');await settingsTab.waitFor();await p.getByRole('region',{name:'AI settings'}).waitFor()
      const settings=await measure(p,theme+'-'+label+'-settings');await snap(p,theme+'-'+label+'-settings')
      check(theme+' '+label+' real keyboard tab changes and settings width',await settingsTab.getAttribute('aria-selected')==='true'&&fit(settings)&&settings.headerHit&&settings.focus.hit)
      await p.keyboard.press('ArrowLeft');await dialog.waitFor()
      check(theme+' '+label+' restores actual Tools tab by keyboard',await toolsTab.getAttribute('aria-selected')==='true')
      if(label!=='zoom-effective'){
        await dialog.getByLabel('Private formula').fill('x^4−2x^3+6x−x^2=12')
        await dialog.getByLabel('Variables',{exact:true}).fill('x')
        await dialog.getByLabel('Operation',{exact:true}).selectOption('solve_and_graph')
        await dialog.getByLabel('Real domain').selectOption('reals')
        await btn(dialog,'Review interpretation').click()
        await dialog.getByRole('region',{name:'Proposed interpretation'}).waitFor()
        await btn(dialog,'Solve & graph').click()
        await dialog.getByRole('region',{name:'Final answer'}).waitFor()
        await dialog.locator('[data-private-preview]').waitFor()
        const comment=footer.getByLabel('Teacher comment (optional)')
        await comment.fill('Synthetic teacher note, only to check the private comment input and keyboard focus.')
        const commentLayout=await comment.evaluate(e=>{const c=getComputedStyle(e);return {width:e.clientWidth,scroll:e.scrollWidth,whiteSpace:c.whiteSpace,weight:c.fontWeight,family:c.fontFamily}})
        check(theme+' '+label+' the private teacher comment wraps as readable prose with no horizontal overflow',commentLayout.whiteSpace==='pre-wrap'&&commentLayout.scroll<=commentLayout.width+1&&commentLayout.weight==='400'&&!commentLayout.family.startsWith('ui-monospace'),commentLayout)
        await body.evaluate(e=>{for(let a=e;a&&a.closest('.workspace-inspector');a=a.parentElement)a.scrollTop=0})
        const top=await measure(p,theme+'-'+label+'-long-top');await snap(p,theme+'-'+label+'-long-top')
        const br=top.body
        // Real wheel event from the actual visible content surface, never CSS injection.
        await p.mouse.move(Math.min(br.right-18,br.left+80),Math.min(top.aside.bottom-18,Math.max(br.top+20,top.header.bottom+35)))
        await p.mouse.wheel(0,600);await sleep(300)
        const scrolled=await measure(p,theme+'-'+label+'-long-scroll');await snap(p,theme+'-'+label+'-long-scroll')
        check(theme+' '+label+' long content independent scroll with fixed title and tabs, no overlap or horizontal spill',pane(top)&&fit(top)&&fit(scrolled)&&scrolled.body.scrollTop>10&&close(scrolled.header.top,top.header.top)&&close(scrolled.tabs.top,top.tabs.top)&&close(scrolled.aside.scrollTop,top.aside.scrollTop)&&pane(scrolled),{topBody:top.body.scrollTop,afterBody:scrolled.body.scrollTop,afterAside:scrolled.aside.scrollTop})
        await comment.click()
        const commentFocused=await measure(p,theme+'-'+label+'-comment-focus');await snap(p,theme+'-'+label+'-comment-focus')
        check(theme+' '+label+' real private comment is fully reachable and hit-testable after scrolling',commentFocused.focus.hit&&commentFocused.focus.inside&&commentFocused.focus.inBody)
        // The teacher comment follows the recheck buttons. Traverse them in
        // reverse DOM order using actual keyboard input (Option on macOS WebKit).
        const previousControl=engine==='webkit'&&process.platform==='darwin'?'Alt+Shift+Tab':'Shift+Tab'
        for(const action of ['Check graph','Check calculation','Check my reading']){
          await p.keyboard.press(previousControl)
          const focused=await measure(p,theme+'-'+label+'-keyboard-'+action)
          check(theme+' '+label+' reverse Tab reaches '+action,focused.focus.label===action&&focused.focus.hit&&focused.focus.inside&&focused.focus.inBody&&fit(focused)&&pane(focused))
        }
        await snap(p,theme+'-'+label+'-long-keyboard')
        await p.keyboard.press('Space')
        await dialog.getByRole('heading',{name:'Correct the mathematical reading'}).waitFor()
        check(theme+' '+label+' focused recheck remains interactive without sending provider data',!privateWrites.some(path=>/hosted|reader|provider/.test(path)))
      }
      // Use real Close rather than Escape on an arbitrary tab inside the inspector.
      await btn(p,'Close inspector').click();await dialog.waitFor({state:'hidden'})
      await until(()=>p.evaluate(()=>document.activeElement?.getAttribute('aria-label')==='AI tools'),'opener focus restored')
    }
    await ctx.close()
  }
  check('no renderer error and no live or provider actions',errors.length===0,{errors})
  console.log('F3 COMPILED INSPECTOR',checks.filter(c=>c.ok).length+'/'+checks.length)
  assert(checks.every(c=>c.ok),'F3 layout regressions')
}finally{
  if(evidence)await writeFile(join(evidence,'result.json'),JSON.stringify({checks,measurements,errors},null,2)+'\n')
  clearTimeout(deadline);await browser?.close();await stack.stop()
}
