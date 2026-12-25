/** Additional real S6 selected-source, camera, fixture presentation and room
 * lifecycle acceptance. Synthetic-only isolated loopback classroom. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir,readFile,writeFile } from 'node:fs/promises'
import { Stack,apiRequest,FRONTEND_DIR,sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[]
let browser
const deadline=setTimeout(async()=>{console.error('S6 additional fixture deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},240000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=12000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const panel=p=>p.getByRole('dialog',{name:'Private math assistance'})
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:'dev'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_S6_EVIDENCE??join(stack.runDir,'s6');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic S6 host',email:'s6lifecyclehost@example.com',password:'Synthetic-S6-only!2026'})
  const guest=await post('/auth/register',undefined,{name:'Synthetic S6 viewer',email:'s6lifecycleguest@example.com',password:'Synthetic-S6-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Disposable S6 selected source',subject:'Mathematics'})
  const nextRoom=await post('/rooms',owner.access_token,{name:'Disposable S6 next room',subject:'Mathematics'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  const hostContext=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'})
  const guestContext=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'})
  async function open(context,user,code=room.room_code){
    const p=await context.newPage(),frames=[],sent=[],posts=[]
    p.setDefaultTimeout(12000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>{ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)});ws.on('framesent',({payload})=>{if(typeof payload==='string')sent.push(payload)})})
    p.on('request',r=>{if(r.url().includes('/assistance/v1/')&&r.method()==='POST')posts.push({path:new URL(r.url()).pathname,body:JSON.parse(r.postData())})})
    await p.addInitScript(t=>{if(!sessionStorage.getItem('synthetic-s6-initialized')){sessionStorage.setItem('synthetic-s6-initialized','1');if(!localStorage.getItem('math-classroom-auth-token-v1'))localStorage.setItem('math-classroom-auth-token-v1',t)}},user.access_token)
    await p.goto(stack.webUrl+'/classroom/'+code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'actual join snapshot')
    return {p,frames,sent,posts}
  }
  const host=await open(hostContext,owner),second=await open(hostContext,owner),viewer=await open(guestContext,guest)
  const p=host.p
  await btn(p,'Math assist').waitFor()
  const point=await p.evaluate(()=>{
    for(let y=420;y<720;y+=55)for(let x=620;x<970;x+=55)
      if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')&&document.elementFromPoint(x+180,y+70)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y}
  });assert(point)
  const pointB={x:point.x+180,y:point.y+70}
  // Native UI, not injected elements or direct React state.
  for(const [text,a] of [['x=11',point],['x>0',pointB]]){
    await p.locator('label:has([data-testid="toolbar-text"]):visible').first().click()
    await p.mouse.click(a.x,a.y);await p.keyboard.type(text);await p.keyboard.press('Escape');await sleep(250)
  }
  await until(()=>viewer.frames.some(f=>f.includes('x=11'))&&viewer.frames.some(f=>f.includes('x>0')),'two real shared text elements')
  await p.keyboard.press('v');await p.mouse.click(point.x+12,point.y+6)
  await p.keyboard.down('Shift');await p.mouse.click(pointB.x+12,pointB.y+6);await p.keyboard.up('Shift')
  await btn(p,'Math assist').click();const multi=panel(p);await multi.waitFor()
  await btn(multi,'Review selected sources').click()
  const sources=p.getByRole('dialog',{name:'Review selected sources'});await sources.waitFor()
  const rows=sources.locator('.assist-source-row')
  assert.equal(await rows.count(),2,'actual both native text items selected')
  const initial=await rows.locator('code').allTextContents()
  assert.deepEqual(new Set(initial),new Set(['x=11','x>0']))
  await rows.nth(0).getByRole('checkbox').check();await rows.nth(1).getByRole('checkbox').check()
  await btn(rows.nth(1),'Move up').click()
  assert.deepEqual(await rows.locator('code').allTextContents(),initial.slice().reverse())
  await btn(sources,'Use included sources').click();await sources.waitFor({state:'hidden'})
  check('actual native text multi-selection explicitly includes and orders source items, requires manual formula composition',
    await multi.getByLabel('Private formula').inputValue()===''&&(await multi.textContent()).includes('x=11')&&(await multi.textContent()).includes('x>0'))
  await multi.getByLabel('Private formula').fill('x=11')
  await multi.getByLabel('Real domain').selectOption('reals')
  await btn(multi,'Review interpretation').click();await multi.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await p.mouse.click(point.x+300,point.y+160)
  await multi.getByText('Source changed',{exact:true}).waitFor()
  check('actual native selection change discards prepared reading and prevents checked result',await multi.getByRole('region',{name:'Proposed interpretation'}).count()===0)
  await btn(multi,'Start with typed input').click()
  // A real missing domain must return a clarification, not a guessed answer.
  await multi.getByLabel('Private formula').fill('x=17')
  await btn(multi,'Review interpretation').click();await multi.getByText('Clarification needed',{exact:true}).waitFor()
  check('actual unspecified domain requests clarification without automatic solve',await multi.getByRole('region',{name:'Final answer'}).count()===0)
  await multi.getByLabel('Real domain').selectOption('reals')
  await btn(multi,'Review interpretation').click();await multi.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await btn(multi,'Solve').click();await multi.getByRole('region',{name:'Final answer'}).waitFor()
  check('manual correction from clarification produces checked answer only on explicit confirmation',(await multi.getByRole('region',{name:'Final answer'}).textContent()).includes('17'))
  await btn(p,'Close inspector').click()
  // A deletion on a different owner tab invalidates a selected text's
  // existing checked result. No injected source or direct store mutation.
  await p.keyboard.press('v');await p.mouse.click(point.x+12,point.y+6)
  await btn(p,'Math assist').click();const selectedText=panel(p);await selectedText.waitFor()
  assert.equal(await selectedText.getByLabel('Private formula').inputValue(),'x=11')
  await selectedText.getByLabel('Real domain').selectOption('reals')
  await btn(selectedText,'Review interpretation').click();await selectedText.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await btn(selectedText,'Solve').click();await selectedText.getByRole('region',{name:'Final answer'}).waitFor()
  const sourceElement=viewer.frames.flatMap(f=>JSON.parse(f).payload?.elements??[]).find(e=>e.type==='text'&&e.text==='x=11'&&!e.isDeleted)
  assert(sourceElement?.id)
  await btn(second.p,'Board menu').click();await second.p.getByText('Find on canvas…',{exact:true}).click()
  const find=second.p.getByRole('dialog',{name:'Find on canvas'})
  await find.getByPlaceholder('Search on canvas').fill('x=11')
  await find.locator('.workspace-find-results button').filter({hasText:'x=11'}).click()
  await find.waitFor({state:'hidden'})
  const visibleCanvas=await second.p.locator('canvas.excalidraw__canvas.interactive').boundingBox()
  assert(visibleCanvas)
  await second.p.keyboard.press('v');await second.p.mouse.click(visibleCanvas.x+visibleCanvas.width/2,visibleCanvas.y+visibleCanvas.height/2)
  await sleep(300);await second.p.keyboard.press('Delete')
  await until(()=>viewer.frames.some(f=>(JSON.parse(f).payload?.elements??[]).some(e=>e.id===sourceElement.id&&e.isDeleted)),'actual remote native deletion receipt')
  await selectedText.getByText('Source changed',{exact:true}).waitFor()
  check('actual remote deletion of selected native text retires existing checked answer',await selectedText.getByRole('region',{name:'Final answer'}).count()===0)
  await btn(p,'Close inspector').click()
  // A selected equation produces a real private graph; remote equation edit
  // after preview immediately destroys it and its local lineage.
  await btn(p,'Insert equation').click()
  const editor=p.locator('dialog.equation-editor-dialog[open]')
  await editor.locator('#equation-raw-latex').fill('y=x+7');await btn(editor,'Add to Board').click()
  await second.p.locator('.equation-card').first().waitFor()
  await p.locator('.equation-card').first().click();await btn(p,'Math assist').click()
  const equationPanel=panel(p);await equationPanel.waitFor()
  assert.equal(await equationPanel.getByLabel('Private formula').inputValue(),'y=x+7')
  await equationPanel.getByLabel('Operation').selectOption('create_graph');await equationPanel.getByLabel('Real domain').selectOption('reals')
  await btn(equationPanel,'Review interpretation').click();await equationPanel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await btn(equationPanel,'Create graph').click();await equationPanel.getByRole('region',{name:'Private graph preview'}).waitFor({timeout:15000})
  await second.p.locator('.equation-card').first().click();await btn(second.p.locator('.equation-card').first(),'Edit equation').click()
  const edit=second.p.locator('dialog.equation-editor-dialog[open]');await edit.locator('#equation-raw-latex').fill('y=x+8');await btn(edit,'Save Equation').click()
  await equationPanel.getByText('Source changed',{exact:true}).waitFor()
  check('remote actual equation source edit after result removes native preview, not just pending reading',
    await equationPanel.getByRole('region',{name:'Private graph preview'}).count()===0)
  await btn(equationPanel,'Start with typed input').click()
  await p.evaluate(()=>{
    const get=HTMLCanvasElement.prototype.getContext,contexts=[]
    HTMLCanvasElement.prototype.getContext=function(kind,...args){
      const ctx=get.call(this,kind,...args)
      if(['webgl','webgl2','experimental-webgl'].includes(kind)&&ctx&&!contexts.some(c=>c.ctx===ctx))contexts.push({ctx,canvas:this})
      return ctx
    }
    window.__s6contexts={contexts,restore:()=>{HTMLCanvasElement.prototype.getContext=get}}
  })
  await equationPanel.getByLabel('Private formula').fill('z=(x-2)^2+(y+1)^2+3')
  await equationPanel.getByLabel('Operation').selectOption('create_graph')
  await equationPanel.getByLabel('Variables').fill('x,y')
  await equationPanel.getByLabel('Real domain').selectOption('rectangle')
  await equationPanel.getByLabel('Lower bound',{exact:true}).fill('-1')
  await equationPanel.getByLabel('Upper bound',{exact:true}).fill('5')
  await equationPanel.getByLabel('Second lower bound').fill('-4')
  await equationPanel.getByLabel('Second upper bound').fill('2')
  await btn(equationPanel,'Review interpretation').click();await equationPanel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await btn(equationPanel,'Create graph').click()
  const scene=equationPanel.getByRole('region',{name:'Private graph preview'})
  await scene.waitFor({timeout:15000})
  const viewport=scene.locator('.graph3d-viewport')
  await viewport.waitFor({timeout:15000});await until(()=>viewport.getAttribute('data-graph3d-status').then(v=>v==='ready'),'actual private 3D context',15000)
  assert(await p.evaluate(()=>window.__s6contexts.contexts.some(c=>c.canvas.isConnected&&!c.ctx.isContextLost())))
  const bounded=await viewport.evaluate(el=>{
    const box=el.getBoundingClientRect(),body=el.closest('.graph3d-body').getBoundingClientRect()
    return {width:box.width,height:box.height,bodyWidth:body.width,bodyHeight:body.height,contained:box.left>=body.left-1&&box.top>=body.top-1&&box.right<=body.right+1&&box.bottom<=body.bottom+1}
  })
  check('actual private 3D viewport clips to its native positioned container, not inspector chrome',bounded.contained&&bounded.width<=480&&bounded.height<=320,bounded)
  await viewport.scrollIntoViewIfNeeded();const pre=await viewport.screenshot({path:join(evidence,'private-3d-native-before-navigation.png')})
  const pixels=await p.evaluate(async base64=>{
    const img=new Image();img.src='data:image/png;base64,'+base64;await img.decode()
    const canvas=new OffscreenCanvas(img.width,img.height),ctx=canvas.getContext('2d');ctx.drawImage(img,0,0)
    const p=ctx.getImageData(0,0,img.width,img.height).data
    let gold=0,blue=0
    for(let i=0;i<p.length;i+=4){
      if(p[i]>125&&p[i]>p[i+2]+35&&p[i+1]>p[i+2]+35)gold++
      if(p[i+2]>p[i]+35&&p[i+2]>p[i+1]+35)blue++
    }
    return {width:img.width,height:img.height,gold,blue}
  },pre.toString('base64'))
  check('actual small bounded private 3D contains native surface and visible exact minimum point with precise caption',
    pixels.gold>0&&pixels.blue>100&&(await scene.textContent()).includes('minimum: (2, -1, 3)'),pixels)
  await viewport.focus();await p.keyboard.press('ArrowRight');await p.keyboard.press('ArrowUp');await sleep(280)
  const changed=await viewport.screenshot()
  check('actual private 3D keyboard navigation changes native rendered viewport, no classroom graph',!pre.equals(changed)&&await viewer.p.locator('.graph3d-viewport').count()===0)
  await p.locator('.workspace-inspector:has([aria-label="Private math assistance"])').screenshot({path:join(evidence,'private-3d-workspace.png')})
  await btn(p,'Close inspector').click()
  await until(()=>p.evaluate(()=>window.__s6contexts.contexts.every(c=>!c.canvas.isConnected&&c.ctx.isContextLost())),'actual private context cleanup',10000)
  check('actual private 3D close releases owned WebGL resources',true)
  await p.evaluate(()=>{window.__s6contexts.restore();delete window.__s6contexts})
  // Frozen S5 synthetic wire fixture. No real classroom API capability or
  // provider. The actual common unconfirmed renderer is mounted alone.
  const fixtures=JSON.parse(await readFile(join(FRONTEND_DIR,'../backend/tests/fixtures/assistance-s5-language-fixtures.json'),'utf8'))
  const ambiguity=fixtures.valid.find(f=>f.name==='ambiguous_fraction').value
  const beforeFixture=host.posts.length
  await p.evaluate(async snapshot=>{
    const urls=performance.getEntriesByType('resource').map(r=>r.name)
    const reactUrl=urls.find(u=>u.includes('/node_modules/.vite/deps/react.js')),domUrl=urls.find(u=>u.includes('/node_modules/.vite/deps/react-dom_client.js'))
    if(!reactUrl||!domUrl)throw Error('Actual React modules not observed')
    const React=(await import(reactUrl)).default,dom=await import(domUrl),{LanguageReviewPanel}=await import('/src/assistance/ReadingReview.tsx')
    await import('/src/assistance/workspace.css')
    const el=document.createElement('aside');el.id='synthetic-s6-language'
    Object.assign(el.style,{position:'fixed',zIndex:'50000',top:'10px',left:'10px',width:'380px',maxHeight:'90vh',overflow:'auto',background:'var(--surface)',padding:'12px'})
    document.body.append(el)
    const root=(dom.default??dom).createRoot(el)
    window.__s6language={selected:undefined,dispose:()=>{root.unmount();el.remove()}}
    root.render(React.createElement(LanguageReviewPanel,{snapshot,onEdit:r=>{window.__s6language.selected=r}}))
  },ambiguity)
  const fixture=p.locator('#synthetic-s6-language');await fixture.getByRole('region',{name:'Language interpretation review'}).waitFor()
  await btn(fixture,'Edit candidate 2').click()
  const selected=await p.evaluate(()=>window.__s6language.selected)
  assert.deepEqual(selected,ambiguity.outcome.candidates[1].reading)
  assert(selected.uncertain_spans.length>0)
  await btn(fixture,'Enter formula manually').click()
  check('actual isolated S5 wire fixture presents ambiguous candidates, copy for editing and manual correction without transport/check',await p.evaluate(()=>window.__s6language.selected===null)&&await fixture.getByText('Unconfirmed interpretation',{exact:true}).count()===1&&await fixture.getByRole('region',{name:'Final answer'}).count()===0&&host.posts.length===beforeFixture)
  await fixture.screenshot({path:join(evidence,'synthetic-language-review.png')})
  await p.evaluate(()=>{window.__s6language.dispose();delete window.__s6language})
  // Actual remote Clear and End, not merely local input mutation.
  await btn(p,'Math assist').click();const clearance=panel(p);await clearance.waitFor()
  await clearance.getByLabel('Private formula').fill('x=7654321')
  await clearance.getByLabel('Real domain').selectOption('reals')
  await btn(clearance,'Review interpretation').click();await clearance.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await btn(second.p,'Board menu').click();await second.p.getByText('Clear board…',{exact:true}).click()
  const clear=second.p.getByRole('dialog',{name:'Clear the board?'})
  await clear.getByRole('checkbox',{name:/I understand/}).check();await btn(clear,'Clear board').click()
  await clearance.waitFor({state:'hidden'})
  check('actual server-confirmed remote Clear retires even typed-only workspace',true)
  await btn(p,'Math assist').waitFor();await btn(p,'Math assist').click();await panel(p).waitFor()
  await panel(p).getByLabel('Private formula').fill('x=7654322')
  await panel(p).getByLabel('Real domain').selectOption('reals');await btn(panel(p),'Review interpretation').click()
  await panel(p).getByRole('region',{name:'Proposed interpretation'}).waitFor()
  if(!await btn(second.p,'End session').isVisible())await second.p.getByRole('button',{name:/^People \(/}).click()
  await btn(second.p,'End session').click()
  const end=second.p.getByRole('dialog',{name:'End this session?'})
  await btn(end,'End Session').click()
  await panel(p).waitFor({state:'hidden'})
  check('actual remote End invalidates old classroom private workspace',true)
  await p.goto(stack.webUrl+'/classroom/'+nextRoom.room_code);await btn(p,'Math assist').waitFor()
  await btn(p,'Math assist').click();await panel(p).waitFor()
  check('new classroom has fresh empty private state',await panel(p).getByLabel('Private formula').inputValue()==='')
  await panel(p).getByLabel('Private formula').fill('x=7654323')
  await p.keyboard.press('Escape');await panel(p).waitFor({state:'hidden'})
  await until(()=>p.evaluate(()=>document.activeElement?.getAttribute('aria-label')==='Math assist'),'focus returns to opener')
  check('actual keyboard Escape closes from private input and restores action focus',true)
  await btn(p,'Math assist').click();await panel(p).waitFor();await panel(p).getByLabel('Private formula').fill('x=7654324')
  const account=await hostContext.newPage();await account.goto(stack.webUrl+'/account')
  await btn(account,'Sign out').click();await panel(p).waitFor({state:'hidden'})
  check('actual cross-tab signout discards workspace and no recovery retains private formula',!(await p.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).includes('7654324'))
  check('no uncaught browser runtime errors',errors.length===0,errors)
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors},null,2))
  console.log('S6 WORKSPACE LIFECYCLE '+checks.length+'/'+checks.length+' real browser checks')
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
