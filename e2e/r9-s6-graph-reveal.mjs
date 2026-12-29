/** Explicit private 3D reveal at actual phone width; no scroll/focus stealing. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser,releaseHeld
const watchdog=setTimeout(async()=>{console.error('3D reveal watchdog');try{releaseHeld?.();await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
const check=(name,ok,detail={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(detail));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=18000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true}),panel=p=>p.getByRole('dialog',{name:'Private math assistance'}),preview=p=>panel(p).getByRole('region',{name:'Private graph preview'})
const bounds=async p=>preview(p).locator('.graph3d-viewport').evaluate(node=>{const box=node.getBoundingClientRect(),inspector=node.closest('.workspace-inspector'),body=node.closest('.workspace-inspector-panel'),clip=body.getBoundingClientRect(),outer=inspector.getBoundingClientRect();return {viewport:{x:box.x,y:box.y,w:box.width,h:box.height},clip:{top:clip.top,bottom:clip.bottom,left:clip.left,right:clip.right},outer:{top:outer.top,bottom:outer.bottom,scroll:inspector.scrollTop,client:inspector.clientHeight,content:inspector.scrollHeight},visible:Math.min(box.bottom,clip.bottom)>Math.max(box.top,clip.top)&&Math.min(box.right,clip.right)>Math.max(box.left,clip.left),scroll:body.scrollTop,client:body.clientHeight,content:body.scrollHeight,pageScroll:scrollY,canvas:!!node.querySelector('canvas'),status:node.getAttribute('data-graph3d-status'),focus:document.activeElement?.getAttribute('aria-label'),docVisibility:document.visibilityState}})
try{
  const base=stack.backendEnv.bind(stack);stack.backendEnv=()=>({...base(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:'dev'});browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_S6_EVIDENCE??join(stack.runDir,'3d-reveal');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic reveal teacher',email:'3dreveal-owner@example.com',password:'SyntheticGraphRevealOnly42!'}),guest=await post('/auth/register',undefined,{name:'Synthetic reveal writer',email:'3dreveal-writer@example.com',password:'SyntheticGraphRevealOnly42!'})
  const room=await post('/rooms',owner.access_token,{name:'Disposable private 3D reveal',subject:'Mathematics'});const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token);await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true}})
  const open=async(actor,viewport)=>{const context=await browser.newContext({viewport,reducedMotion:'reduce'}),p=await context.newPage(),frames=[];p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}));await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),actor.access_token);await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'real joined room');return p}
  const p=await open(owner,{width:390,height:844}),peer=await open(guest,{width:1440,height:960})
  const prepare=async()=>{await btn(p,'AI tools').click();await panel(p).waitFor();const f=panel(p);await f.getByLabel('Private formula').fill('z=(x-2)^2+(y+1)^2+3');await f.getByLabel('Operation').selectOption('create_graph');await f.getByLabel('Variables').fill('x,y');await f.getByLabel('Real domain').selectOption('rectangle');await f.getByLabel('Lower bound',{exact:true}).fill('-1');await f.getByLabel('Upper bound',{exact:true}).fill('5');await f.getByLabel('Second lower bound').fill('-4');await f.getByLabel('Second upper bound').fill('2');await btn(f,'Review interpretation').click();await f.getByRole('region',{name:'Proposed interpretation'}).waitFor({timeout:20000})}
  await btn(p,'AI tools').waitFor();await prepare()
  await btn(panel(p),'Create graph').focus();await p.keyboard.press('Enter')
  await preview(p).waitFor({timeout:20000});await preview(p).locator('.graph3d-viewport').waitFor()
  try{await until(()=>preview(p).locator('.graph3d-viewport').getAttribute('data-graph3d-status').then(s=>s==='ready'),'private 3D ready after explicit mobile graph, without test scroll',20000)}catch(error){console.log('P10 ACTUAL 3D REVEAL RED',JSON.stringify(await bounds(p)));await p.screenshot({path:join(evidence,'phone-3d-reveal-red.png')});throw error}
  const mobile=await bounds(p)
  check('actual 390px explicit result is revealed and rendered, keyboard focus follows private result',mobile.status==='ready'&&mobile.canvas&&mobile.visible&&mobile.viewport.w<=390&&mobile.focus==='Private 3D preview'&&mobile.pageScroll===0&&mobile.outer.scroll===0,mobile)
  check('private graph remains private and admitted writer receives no AI hub',await peer.locator('article[data-graph-view]').count()===0&&await btn(peer,'AI tools').count()===0)
  await p.screenshot({path:join(evidence,'phone-3d-explicit-reveal.png')})
  await btn(p,'Close inspector').click();await panel(p).waitFor({state:'hidden'});await p.setViewportSize({width:1440,height:960});await btn(p,'AI tools').waitFor();await prepare()
  let started;const reached=new Promise(r=>started=r),hold=new Promise(r=>releaseHeld=r)
  await p.route('**/assistance/v1/preview',async route=>{const response=await route.fetch();started();await hold;await route.fulfill({response})},{times:1})
  await btn(panel(p),'Create graph').click();await reached
  // A later real user keystroke and pointer scroll intentionally move to the
  // stable existing Close control while the actual server receipt is held.
  await btn(p,'Close inspector').focus();await p.keyboard.press('Shift')
  const clip=await p.locator('.workspace-inspector[data-open="true"]').boundingBox();assert(clip)
  await p.mouse.move(clip.x+clip.width/2,clip.y+Math.min(100,clip.height/2));await p.mouse.wheel(0,-1800)
  await until(()=>panel(p).evaluate(el=>el.closest('.workspace-inspector-panel').scrollTop<5),'user scroll before release')
  releaseHeld();await preview(p).waitFor({timeout:20000});await preview(p).locator('.graph3d-viewport').waitFor();await sleep(750)
  const notStolen=await bounds(p)
  check('later actual interaction cancels pending reveal; stable focus and user scroll are preserved',notStolen.focus==='Close inspector'&&notStolen.scroll<5&&notStolen.pageScroll===0&&notStolen.outer.scroll===0,notStolen)
  // User can still deliberately scroll to the result; no lease override or
  // destructive cancellation of the calculation was used.
  await preview(p).locator('.graph3d-viewport').scrollIntoViewIfNeeded();await until(()=>preview(p).locator('.graph3d-viewport').getAttribute('data-graph3d-status').then(s=>s==='ready'),'manual result navigation still works',20000)
  check('late result remains normally scrollable and native after reveal cancellation',(await bounds(p)).canvas&&await peer.locator('article[data-graph-view]').count()===0)
  check('no runtime page errors',errors.length===0,{errors})
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors,mobile,notStolen},null,2)+'\n')
}finally{clearTimeout(watchdog);releaseHeld?.();await browser?.close();await stack.stop()}
