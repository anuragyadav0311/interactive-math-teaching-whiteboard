/** P05 actual compiled private workspace: full-capability layout and
 * fail-closed reader preference/draft switching. Synthetic classroom and
 * fixture capability declaration only. No provider inference called.
 *
 * --baseline: measure/capture incumbent without imposing new P05 assertions.
 * --focused: one 1440x900 light classroom for short bounded preflight.
 * Same test file can be copied to the exact old isolated worktree to compare. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,BACKEND_DIR,REPO_ROOT,sleep} from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const baseline=process.argv.includes('--baseline'),focused=process.argv.includes('--focused'),localOnly=process.argv.includes('--local-incompatible'),mixedOnly=process.argv.includes('--mixed-selection'),dirtyOnly=process.argv.includes('--dirty-guard'),zoomOnly=process.argv.includes('--zoom-raster')
const engine=process.env.INKPLOT_P05_ENGINE||'chromium'
assert(['chromium','webkit'].includes(engine))
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
process.env.VITE_INKPLOT_LOCAL_COMPANION='1'
const stack=new Stack(),checks=[],measurements=[],trace=[],errors=[];let browser,companion
const timer=setTimeout(async()=>{console.error('P05 deadline');try{companion?.kill('SIGTERM');await browser?.close();await stack.stop()}finally{process.exit(1)}},focused||localOnly||mixedOnly||dirtyOnly||zoomOnly?120000:260000).unref()
process.once('SIGTERM',async()=>{clearTimeout(timer);console.log('P05_OWNER_RESOURCE_PAUSE');try{companion?.kill('SIGTERM');await browser?.close();await stack.stop()}finally{process.exit(15)}})
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));checks.push({name,ok:Boolean(ok)});if(!baseline)assert(ok,name)}
const until=async(fn,label,ms=20000)=>{const stop=performance.now()+ms;while(performance.now()<stop){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const geometry=p=>p.evaluate(()=>{
  const frame=document.querySelector('.workspace-inspector-frame:has(.assist-workspace)'),body=frame.querySelector('.workspace-inspector-panel'),workspace=frame.querySelector('.assist-workspace'),formula=workspace.querySelector('textarea[placeholder="e.g. x^2 - 5*x + 6 = 0"]'),privacy=workspace.querySelector('.assist-privacy')
  const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
  const text=[]
  const walker=document.createTreeWalker(workspace,NodeFilter.SHOW_TEXT)
  while(walker.nextNode()){
    const n=walker.currentNode,e=n.parentElement
    if(!formula||!(n.compareDocumentPosition(formula)&Node.DOCUMENT_POSITION_FOLLOWING))continue
    if(!e||e.closest('script,style,svg,option,[hidden],[aria-hidden="true"]')||!e.getClientRects().length)continue
    const range=document.createRange();range.selectNodeContents(n);if(range.getClientRects().length&&n.textContent.trim())text.push(n.textContent.trim())
  }
  const visible=e=>{const r=e?.getBoundingClientRect(),b=body.getBoundingClientRect();if(!r)return false;const hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);return r.top>=b.top-1&&r.bottom<=b.bottom+1&&Boolean(hit&&(hit===e||e.contains(hit)))}
  const controls=[...frame.querySelectorAll('button,[role="tab"],select,input:not([type=checkbox]),textarea')].filter(e=>e.getClientRects().length).map(e=>({label:e.getAttribute('aria-label')||e.textContent?.trim().slice(0,80)||e.labels?.[0]?.textContent?.trim(),rect:box(e)}))
  const words=text.join(' ').trim().split(/\s+/).filter(Boolean)
  const scrollAncestors=[];for(let el=body;el&&el!==document.body;el=el.parentElement){const style=getComputedStyle(el);if(/auto|scroll/.test(style.overflowY)&&el.scrollHeight>el.clientHeight+2)scrollAncestors.push(el.className)}
  const op=workspace.querySelector('select[aria-label="Operation"]'),variables=[...workspace.querySelectorAll('input')].find(e=>e.parentElement?.textContent.trim().startsWith('Variables'))
  const hub=workspace.querySelector('.assist-hub-actions'),first=hub?.querySelector('button'),primary=workspace.querySelector('.assist-form .is-primary')
  return {viewport:[innerWidth,innerHeight],theme:document.documentElement.dataset.theme,wordsBeforeFormula:words.length,beforeText:text.join(' '),formula:box(formula),privacy:box(privacy),formulaInitiallyVisible:visible(formula),firstVisibleAction:visible(first),primary:box(primary),primaryInitiallyVisible:visible(primary),body:{...box(body),clientWidth:body.clientWidth,scrollWidth:body.scrollWidth,scrollHeight:body.scrollHeight,scrollTop:body.scrollTop},hubColumns:hub&&getComputedStyle(hub).gridTemplateColumns,operation:box(op),variables:box(variables),scrollAncestors,controls,active:document.activeElement?.getAttribute('aria-label')||document.activeElement?.textContent?.trim().slice(0,80)}
})
try{
  const env=stack.backendEnv.bind(stack),launch=stack.launch.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_TIDY:'1',ASSISTANCE_PRACTICE:'1',ASSISTANCE_HOSTED:'1',ASSISTANCE_HOSTED_VISUAL:'1',ASSISTANCE_SAME_HOST_OLLAMA:'1',ASSISTANCE_LOCAL_COMPANION:'1',ASSISTANCE_WORD_PROBLEM:'1'})
  stack.launch=(n,c,a,o)=>n==='backend'?launch(n,c,a.map(x=>x==='app.main:app'?'semantic_problem_fixture_app:app':x),{...o,env:{...o.env,PYTHONPATH:join(BACKEND_DIR,'tests','fixtures')}}):launch(n,c,a,o)
  await stack.start({frontendMode:'fastapi'})
  const output=process.env.INKPLOT_P05_EVIDENCE||join(stack.runDir,'p05');await mkdir(output,{recursive:true})
  browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const teacher=await post('/auth/register',undefined,{name:'Synthetic P05 teacher',email:'p05-teacher@example.com',password:'Synthetic-only-p05!2026'})
  const student=await post('/auth/register',undefined,{name:'Synthetic P05 student',email:'p05-student@example.com',password:'Synthetic-only-p05!2026'})
  const room=await post('/rooms',teacher.access_token,{name:'Disposable P05 classroom',subject:'Mathematics'})
  if(mixedOnly){
    // Only two ordinary known fixture elements in this isolated lesson: a
    // complete pen stroke and an incompatible rectangle. No source/user data.
    const base={angle:0,backgroundColor:"transparent",fillStyle:"solid",strokeStyle:"solid",roughness:0,opacity:100,groupIds:[],frameId:null,roundness:null,seed:81,version:1,versionNonce:2,isDeleted:false,boundElements:null,updated:1700000000000,link:null,locked:false}
    const rect={...base,id:"p05-mixed-rectangle",type:"rectangle",x:550,y:300,width:110,height:100,strokeColor:"#1b5fbe",backgroundColor:"#1b5fbe",strokeWidth:1,index:"a0"}
    const pen={...base,id:"p05-mixed-ink",type:"freedraw",x:740,y:340,width:120,height:30,strokeColor:"#b91716",strokeWidth:12,index:"a1",points:[[0,0],[25,10],[50,20],[80,30],[120,25]],pressures:[],simulatePressure:true,lastCommittedPoint:null}
    await apiRequest(stack.apiUrl,'PUT','/rooms/'+room.id+'/lesson',{token:teacher.access_token,body:{schema_version:3,base_revision:0,elements:[rect,pen],equations:[],graphs:[],graph_annotations:[]}})
  }
  const invite=await post('/rooms/'+room.id+'/invitations',teacher.access_token)
  await post('/rooms/join',student.access_token,{token:invite.token})
  await post('/rooms/'+room.id+'/members/'+student.user.id+'/admit',teacher.access_token)
  const cases=zoomOnly?[[720,450,'200-percent-raster',false]]:localOnly||mixedOnly||dirtyOnly?[]:focused?[[1440,900,'desktop',false]]:[[1440,900,'desktop',false],[768,760,'compact',false],[390,844,'mobile',true],[320,640,'narrow',true],[720,450,'200-percent-effective',false],[1440,600,'short-desktop',false]]
  const open=async(actor,theme,width,height,touch=false,wordOnlyFixture=false)=>{
    const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:zoomOnly?2:1,hasTouch:touch,reducedMotion:'reduce'}),p=await ctx.newPage(),frames=[],writes=[],providerAttempts=[]
    p.on('pageerror',e=>errors.push(e.message));p.on('websocket',x=>x.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
    p.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/assistance/v1/'))writes.push(new URL(r.url()).pathname)})
    // This harness may verify the local deterministic maths path, but NEVER
    // allow a provider reading request, even to a synthetic fixture adapter.
    await p.route(u=>u.origin!==(new URL(stack.webUrl)).origin&&u.origin!==(new URL(stack.apiUrl)).origin||['hosted_word_problem','same_host_word_problem','hosted_visual','same_host_visual'].includes(u.pathname.split('/').at(-1)),async route=>{providerAttempts.push(new URL(route.request().url()).pathname);await route.abort('blockedbyclient')})
    // Valid synthetic only-word-problem capability response. Omit all disabled
    // keys as required by the actual decoder; all declared reader sources still
    // match enabled capabilities. Only exact synthetic pairing/model metadata
    // is allowed to the isolated companion; inference remains blocked.
    if(wordOnlyFixture){
      await p.route(u=>u.pathname.endsWith('/assistance/v1/capabilities'),async route=>{const response=await route.fetch(),json=await response.json();assert(json.word_problem===true&&json.local_companion===true&&json.hosted_readers?.every(reader=>reader.sources.every(source=>source==='word_problem'))&&json.same_host_readers?.every(reader=>reader.sources.every(source=>source==='word_problem')));delete json.image;delete json.ink;delete json.tidy;await route.fulfill({response,json})})
      await p.route(u=>u.origin==='http://127.0.0.1:17643'&&['/v1/pair','/v1/models','/v1/revoke'].includes(u.pathname),route=>route.continue())
    }
    await p.addInitScript(({token,theme})=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme',theme)},{token:actor.access_token,theme})
    await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(f=>f.payload?.joinReady),'actual classroom join')
    return {ctx,p,writes,providerAttempts,frames}
  }
  const peer=await open(student,'light',1440,900)
  check('admitted ordinary student has no private tools',await btn(peer.p,'AI tools').count()===0)
  for(const theme of focused?['light']:['light','dark']){
    for(const [width,height,name,touch] of cases){
      const actor=await open(teacher,theme,width,height,touch),p=actor.p,key=theme+'-'+name
      const assist=btn(p,'AI tools');await assist.waitFor();const panel=p.getByRole('dialog',{name:'Private math assistance'})
      if(touch&&engine==='chromium'){const r=await assist.boundingBox();await p.touchscreen.tap(r.x+r.width/2,r.y+r.height/2)}else{await assist.focus();await p.keyboard.press('Enter')}
      await panel.waitFor();await panel.getByLabel('Private formula').waitFor()
      const g=await geometry(p);measurements.push({state:key+' empty',...g})
      const emptyRaster=await p.screenshot({path:join(output,key+'-empty.png'),animations:'disabled'})
      check(key+' exact visible warning and four supported tools',g.beforeText.includes('Screen sharing can expose private content.')&&g.beforeText.includes('Share a separately admitted viewer tab')&&['Solve & graph tools','Interpret word problem','Practice questions','Image & ink'].every(x=>g.beforeText.includes(x)),{words:g.wordsBeforeFormula})
      check(key+' formula precedes generic visual source, bounded text and one scrolling rail',g.wordsBeforeFormula<50&&!g.beforeText.includes('Use a private local image')&&g.scrollAncestors.length<=1&&g.body.scrollWidth<=g.body.clientWidth+1,{words:g.wordsBeforeFormula,scroll:g.scrollAncestors,body:g.body})
      check(key+' all visible operation and input control hit areas are at least 44px',g.controls.every(c=>c.rect.height>=43.8),{short:g.controls.filter(c=>c.rect.height<43.8).map(c=>c.label)})
      if(width>=768&&height>=760)check(key+' empty desktop formula is visible with task control before generic help',g.formulaInitiallyVisible&&g.firstVisibleAction,{formula:g.formula,first:g.firstVisibleAction})
      if(width===1440&&height>=900)check(key+' normal desktop review action is fully visible and not covered',g.primaryInitiallyVisible,{primary:g.primary,body:g.body})
      if(width===320)check(key+' narrow task grid collapses to one column',g.hubColumns?.split(' ').length===1,{columns:g.hubColumns})
      if(width>=768)check(key+' desktop tasks pair in two columns and Operation/Variables share a row',g.hubColumns?.split(' ').length===2&&Math.abs(g.operation.top-g.variables.top)<3,{columns:g.hubColumns,operation:g.operation,variables:g.variables})
      if(zoomOnly){
        // A 1440x900 physical raster with the 720x450 effective CSS viewport
        // and DPR2 matches 200%-effective desktop pixel/layout geometry.
        const physical={width:emptyRaster.readUInt32BE(16),height:emptyRaster.readUInt32BE(20),dpr:await p.evaluate(()=>devicePixelRatio)}
        check(key+' physical 1440x900 raster at effective 200 percent CSS viewport',physical.width===1440&&physical.height===900&&physical.dpr===2,physical)
        const task=btn(panel,'Solve & graph tools');await task.scrollIntoViewIfNeeded();await task.focus();await p.keyboard.press('Enter')
        check(key+' keyboard entry focuses the formula in the existing single scroll rail',await panel.getByLabel('Private formula').evaluate(el=>document.activeElement===el))
        const action=btn(panel,'Review interpretation');await action.scrollIntoViewIfNeeded();await action.focus()
        check(key+' primary 44px action is not obscured at 200 percent effective CSS geometry',await action.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);return r.height>=43.8&&!!hit&&(el===hit||el.contains(hit))})&&actor.providerAttempts.length===0)
        await p.screenshot({path:join(output,key+'-primary.png'),animations:'disabled'})
      }
      // The same compiled teacher workspace is kept through both settings tabs.
      if(!baseline&&name==='desktop'){
        const tabs=p.getByRole('tablist',{name:'Math assist categories'}),tools=tabs.getByRole('tab',{name:'Tools'}),settingsTab=tabs.getByRole('tab',{name:'AI settings'})
        await tools.focus();await p.keyboard.press('ArrowRight');await settingsTab.waitFor();assert.equal(await settingsTab.getAttribute('aria-selected'),'true')
        trace.push({key,focus:'AI settings',input:'ArrowRight'})
        const settings=p.getByRole('region',{name:'AI settings'});await settings.getByLabel('Preferred provider mode').selectOption('hosted');await settings.getByLabel('Approved hosted profile').selectOption('fixture_reader')
        check(key+' selected exact hosted profile and all never features report no offer, not disconnected',await settings.getByText('Approved hosted reader selected',{exact:true}).count()===1&&await settings.getByText('No automatic reading offered under these preferences.',{exact:true}).count()===1&&await settings.getByText('No AI model connected',{exact:true}).count()===0&&await settings.getByText('Hosted · ask before transfer',{exact:true}).count()===0)
        await settings.getByLabel('Image and equation recognition preference').selectOption('ask');check(key+' word-problem-only exact fixture cannot offer an unsupported image transfer',await settings.getByText('Not available for this reader',{exact:true}).count()===1&&await settings.getByText('Hosted · ask before transfer',{exact:true}).count()===0);await settings.getByLabel('Image and equation recognition preference').selectOption('never');await settings.getByLabel('Word problem interpretation preference').selectOption('ask');check(key+' explicitly enabled actual hosted question offer is distinct from other never preferences',await settings.getByText('Hosted · ask before transfer',{exact:true}).count()===1);await settings.getByLabel('Word problem interpretation preference').selectOption('never')
        await p.screenshot({path:join(output,key+'-hosted-never.png'),animations:'disabled'})
        await settingsTab.focus();await p.keyboard.press('ArrowLeft');await panel.waitFor();trace.push({key,focus:'Tools',input:'ArrowLeft'})
        check(key+' Tools status does not imply transfer or infer a successful connection',await panel.getByText('Approved hosted reader selected.',{exact:true}).count()===1&&await panel.getByText('Automatic reading off by preference.',{exact:true}).count()===1)
        const draft=panel.getByLabel('Private formula');await draft.fill('x^2-5*x+6=0')
        await btn(panel,'Practice questions').click();const decision=panel.getByRole('region',{name:'Confirm tool switch'});await decision.waitFor()
        await p.screenshot({path:join(output,key+'-switch-decision.png'),animations:'disabled'})
        check(key+' switching away requires explicit decision and retains private text before approval',await btn(decision,'Keep current draft').isVisible()&&await draft.inputValue()==='x^2-5*x+6=0')
        await until(()=>p.evaluate(()=>document.activeElement?.textContent?.trim()==='Keep current draft'),'pending decision focuses safe cancellation');await p.keyboard.press('Escape');await decision.waitFor({state:'detached'});await draft.waitFor();await until(()=>p.evaluate(()=>document.activeElement?.textContent?.trim()==='Practice questions'),'keyboard cancellation restores initiating tool');trace.push({key,focus:'Practice questions',input:'Escape from pending draft switch'})
        check(key+' cancelling switch by keyboard preserves original text and no writes',await draft.inputValue()==='x^2-5*x+6=0'&&actor.writes.length===0)
        await panel.getByLabel('Operation',{exact:true}).selectOption('solve_and_graph');await panel.getByLabel('Real domain',{exact:true}).selectOption('reals')
        await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
        check(key+' teacher must confirm before calculation or public content',await panel.getByRole('region',{name:'Final answer'}).count()===0&&await peer.p.locator('.equation-card').count()===0)
        await btn(panel,'Solve & graph').click();await panel.getByRole('region',{name:'Final answer'}).waitFor();await panel.locator('[data-private-preview]').waitFor()
        check(key+' checked roots and native private graph precede explicit public review',await panel.locator('.assist-final').textContent()==='2, 3'&&await panel.getByRole('region',{name:'Share checked content'}).count()===1&&await peer.p.locator('article[data-graph-view],.equation-card').count()===0)
        await p.screenshot({path:join(output,key+'-checked-private.png'),animations:'disabled'})
        await btn(panel,'Practice questions').click();await decision.waitFor();await btn(decision,'Keep current draft').click();await panel.getByRole('region',{name:'Final answer'}).waitFor()
        check(key+' cancelling a tool switch retains the actual checked result',await panel.locator('.assist-final').textContent()==='2, 3')
      }
      await p.keyboard.press('Escape');await panel.waitFor({state:'hidden'});await until(()=>p.evaluate(()=>document.activeElement?.getAttribute('aria-label')==='AI tools'),'focus returned to native tool opener')
      trace.push({key,focus:'AI tools',input:'Escape'})
      check(key+' no provider inference reached any destination',actor.providerAttempts.length===0)
      await actor.ctx.close()
    }
  }
  if(mixedOnly){
    const actor=await open(teacher,'light',1440,900),p=actor.p,panel=p.getByRole('dialog',{name:'Private math assistance'})
    await p.locator('canvas.excalidraw__canvas.interactive').waitFor();await p.locator('label:has([data-testid="toolbar-selection"]):visible').first().click()
    // Real native board marquee encompassing the two whole fixture objects.
    const bounds=await until(()=>p.evaluate(()=>{
      for(const canvas of document.querySelectorAll('canvas.excalidraw__canvas')){
        let data;try{data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data}catch{continue}
        let minX=Infinity,minY=Infinity,maxX=-1,maxY=-1,blue=0,red=0
        for(let y=16;y<canvas.height-16;y+=2)for(let x=16;x<canvas.width-16;x+=2){const i=4*(y*canvas.width+x),p0=data[i],p1=data[i+1],p2=data[i+2];if(data[i+3]<220)continue
          const isBlue=Math.abs(p0-27)<5&&Math.abs(p1-95)<5&&Math.abs(p2-190)<5,isRed=Math.abs(p0-185)<5&&Math.abs(p1-23)<5&&Math.abs(p2-22)<5
          if(!isBlue&&!isRed)continue;if(isBlue)blue++;else red++;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y)}
        if(blue>100&&red>30){const r=canvas.getBoundingClientRect(),x=r.left+minX*r.width/canvas.width-15,y=r.top+minY*r.height/canvas.height-15,endX=r.left+maxX*r.width/canvas.width+15,endY=r.top+maxY*r.height/canvas.height+15;if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')&&document.elementFromPoint(endX,endY)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y,endX,endY,blue,red}}
      }return null
    }),'both rendered native fixture elements')
    await p.mouse.move(bounds.x,bounds.y);await p.mouse.down();for(let j=1;j<=12;j++){await p.mouse.move(bounds.x+(bounds.endX-bounds.x)*j/12,bounds.y+(bounds.endY-bounds.y)*j/12);await p.evaluate(()=>new Promise(r=>requestAnimationFrame(r)))}await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await p.mouse.up()
    await p.locator('.selected-shape-actions:visible').waitFor();await btn(p,'AI tools').click();await panel.waitFor()
    check('actual native mixed ink and rectangle capture refuses unsupported combined source',await panel.getByText(/2 item\(s\) omitted/).count()===1&&await btn(panel,'Review selected ink').count()===0&&await btn(panel,'Review selected image').count()===0&&await btn(panel,'Read handwriting').count()===0&&await panel.getByLabel('Private formula').inputValue()==='',{bounds})
    check('mixed invalid selection has no crop or transport and explicit typed alternative',await p.locator('canvas[data-private-crop-canvas]').count()===0&&actor.writes.length===0&&actor.providerAttempts.length===0&&await btn(panel,'Use typed input instead').isEnabled())
    await p.screenshot({path:join(output,'mixed-invalid-selection.png'),animations:'disabled'})
    await btn(panel,'Use typed input instead').click();await panel.getByLabel('Private formula').fill('x=2')
    check('mixed invalid selection safely supports a detached typed draft without automatic transfer',await panel.getByLabel('Private formula').inputValue()==='x=2'&&actor.writes.length===0&&actor.providerAttempts.length===0)
    await actor.ctx.close()
  }
  if(dirtyOnly){
    const actor=await open(teacher,'light',1440,900),p=actor.p,panel=p.getByRole('dialog',{name:'Private math assistance'})
    await btn(p,'AI tools').click();await panel.waitFor()
    const start=async()=>{await btn(panel,'Use a private local image').click();return panel.getByRole('region',{name:'Private visual source editor'})}
    const decision=panel.getByRole('region',{name:'Confirm tool switch'})
    const crop=await start();await crop.waitFor()
    const png=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=320;c.height=90;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,320,90);x.fillStyle='black';x.font='25px sans-serif';x.fillText('x=2',20,50);return c.toDataURL('image/png').split(',')[1]})
    await crop.getByLabel('Choose private image').setInputFiles({name:'synthetic-draft.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await crop.locator('canvas[data-private-crop-canvas]').waitFor()
    await btn(crop,'Discard private image and return').click();await crop.waitFor({state:'detached'})
    await btn(panel,'Use a private local image').click()
    // Check immediate state before a wait can mask redundant decision.
    const reopened=await until(async()=>await decision.count()?'decision':await crop.count()?'crop':null,'reopen or decision')
    check('discarding a private crop leaves no draft; immediate reopen does not ask to discard again',reopened==='crop'&&await decision.count()===0&&await crop.locator('canvas[data-private-crop-canvas]').count()===0&&actor.providerAttempts.length===0)
    await btn(crop,'Discard private image and return').click();await crop.waitFor({state:'detached'})
    await panel.getByLabel('Real domain').selectOption('reals')
    await btn(panel,'Use a private local image').click();await decision.waitFor()
    check('unsolved active domain constraint alone still requires explicit draft replacement decision',await panel.getByLabel('Real domain').inputValue()==='reals'&&await panel.getByLabel('Private formula').inputValue()===''&&actor.writes.length===0&&actor.providerAttempts.length===0)
    await btn(decision,'Keep current draft').click();await decision.waitFor({state:'detached'})
    check('cancelling constraint-only switch preserves actual domain and no provider call',await panel.getByLabel('Real domain').inputValue()==='reals'&&actor.providerAttempts.length===0)
    await panel.getByLabel('Private formula').fill('x=2');await btn(panel,'Use a private local image').click();await decision.waitFor()
    check('a real detached typed formula remains protected before explicit replacement',await panel.getByLabel('Private formula').inputValue()==='x=2'&&actor.writes.length===0)
    await btn(decision,'Switch and start new draft').click();await crop.waitFor();check('explicitly approved replacement opens local source, no inference or transfer',actor.providerAttempts.length===0&&await crop.locator('canvas[data-private-crop-canvas]').count()===0)
    await btn(crop,'Discard private image and return').click();await crop.waitFor({state:'detached'});await actor.ctx.close()
  }
  if(!baseline&&(focused||localOnly)){
    const fixture=`import sys
import inkplot_local_companion as c
class RT:
 def models(self):return [{"name":"fixture:vision-only","digest":"d"*64,"size_bytes":123000000,"vision":True,"eligible":True,"engine":"ollama","semantic":False}]
 def recognize(self,*args):raise AssertionError("No recognition allowed")
 def interpret(self,*args):raise AssertionError("No interpretation allowed")
s=c.State(sys.argv[1],RT());s.code="a"*43
server=c.Server(s);print("READY",flush=True);server.serve_forever()`
    companion=spawn('python3',['-B','-c',fixture,stack.webUrl],{cwd:join(REPO_ROOT,'local-companion'),stdio:['ignore','pipe','pipe']})
    await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('companion timeout')),10000);companion.once('exit',()=>{clearTimeout(t);reject(Error('companion exited'))});companion.stdout.on('data',d=>{if(d.toString().includes('READY')){clearTimeout(t);resolve()}})})
    const incompatible=await open(teacher,'light',1440,900,false,true),p=incompatible.p,panel=p.getByRole('dialog',{name:'Private math assistance'})
    await btn(p,'AI tools').click();await p.getByRole('tab',{name:'AI settings'}).click()
    const settings=p.getByRole('region',{name:'AI settings'});await settings.getByLabel('Preferred provider mode').selectOption('local');await settings.getByLabel('Local pairing code').fill('a'.repeat(43));await btn(settings,'Pair local companion').click();await settings.getByLabel('Installed local model').selectOption('fixture:vision-only');await settings.getByLabel('Word problem interpretation preference').selectOption('ask')
    check('valid selected local vision-only model without an enabled compatible tool is explained truthfully in settings',await settings.getByText('Local reader selected',{exact:true}).count()===1&&await settings.getByText('No enabled reading matches this reader.',{exact:true}).count()===1&&await settings.getByText('No enabled image or ink tool accepts this model.',{exact:true}).count()===1&&await settings.getByText('Not available for this reader',{exact:true}).count()===1&&await settings.getByText('Local · ask before reading',{exact:true}).count()===0)
    await p.screenshot({path:join(output,'incompatible-local-settings.png'),animations:'disabled'})
    await p.getByRole('tab',{name:'Tools',exact:true}).click()
    check('incompatible selected local reader hub does not blame preferences or offer transfer',await panel.getByText('No enabled reading matches this reader.',{exact:true}).count()===1&&await panel.getByText('Automatic reading off by preference.',{exact:true}).count()===0&&await btn(panel,'Image & ink').count()===0&&incompatible.providerAttempts.length===0)
    await p.screenshot({path:join(output,'incompatible-local-hub.png'),animations:'disabled'})
    await btn(panel,'Interpret word problem').click();const semantic=panel.getByRole('region',{name:'Word problem interpretation'});await semantic.getByLabel('Question text').fill('Find the real x satisfying 2*x+3=11.')
    check('incompatible local reader has no automatic inference action, manual entry remains',await btn(semantic,'Interpret question').count()===0&&await btn(semantic,'Back to explicit maths tools').isEnabled()&&incompatible.providerAttempts.length===0)
    await btn(semantic,'Back to explicit maths tools').click();await panel.getByLabel('Private formula').waitFor();check('manual explicit formula editor remains available after refusing incompatible reading',incompatible.providerAttempts.length===0);await p.getByRole('tab',{name:'AI settings'}).click();await btn(settings,'Disconnect').click();await incompatible.ctx.close();companion.kill('SIGTERM');companion=null
  }
  check('no page JavaScript errors',errors.length===0,{errors})
  await writeFile(join(output,'layout-and-keyboard.json'),JSON.stringify({baseline,focused,localOnly,mixedOnly,dirtyOnly,zoomOnly,engine,checks,measurements,trace},null,2))
  console.log('P05_COMPILED',JSON.stringify({baseline,focused,localOnly,mixedOnly,dirtyOnly,zoomOnly,engine,passed:checks.filter(x=>x.ok).length,total:checks.length}))
}finally{clearTimeout(timer);companion?.kill('SIGTERM');await browser?.close();await stack.stop()}
