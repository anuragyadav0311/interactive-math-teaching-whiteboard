/** P10 synthetic five-client pilot, not a live educator/physical screen
 * capture/real provider session. One isolated production build per phase.
 * Compare identical native mouse-draw samples in off and pending practice. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
const { chromium }=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const phase=process.argv[2]??'off'
assert(['off','typed','practice'].includes(phase))
const enabled=phase!=='off',practice=phase==='practice'
process.env.VITE_INKPLOT_ASSISTANCE_UI=enabled?'1':'0'
const flags=Object.fromEntries(['CORE','EXACT','CHECKED','PLOT','RECHECK','PLACE','HOSTED','HOSTED_VISUAL','IMAGE','INK','TIDY','LOCAL_COMPANION','SAME_HOST_OLLAMA','WORD_PROBLEM','PRACTICE','QUESTION_BANK','QUESTION_BANK_INDEXED'].map(k=>['ASSISTANCE_'+k,'0']))
if(enabled)for(const k of ['CORE','EXACT','CHECKED','PLOT','RECHECK','PLACE'])flags['ASSISTANCE_'+k]='1'
if(practice)for(const k of ['PRACTICE','QUESTION_BANK','QUESTION_BANK_INDEXED'])flags['ASSISTANCE_'+k]='1'
const stack=new Stack(),checks=[],errors=[],external=[],clients=[],timings=[],privateValues=new Set()
let browser,evidence
const watchdog=setTimeout(async()=>{console.error('P10 synthetic pilot watchdog');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},360000).unref()
const check=(label,yes,detail={})=>{console.log(yes?'PASS':'FAIL',label,JSON.stringify(detail));assert(yes,label);checks.push(label)}
const until=async(fn,label,ms=20000)=>{const end=performance.now()+ms;while(performance.now()<end){const result=await fn();if(result)return result;await sleep(30)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true}),panel=p=>p.getByRole('dialog',{name:'Private math assistance'}),card=p=>p.locator('article[data-graph-view]'),equation=p=>p.locator('.equation-card'),dialog=p=>p.locator('dialog.practice-dialog[open]')
const formula='x^2-5*x+6=0',draft='x+938274619=0',secondDraft='x+826491735=0',comment='P10_PRIVATE_COMMENT_47381629'
privateValues.add(draft);privateValues.add(secondDraft);privateValues.add(comment)
const round=ms=>Math.round(ms*100)/100
const sample=(label,start)=>{const ms=round(performance.now()-start);timings.push({label,ms});return ms}
const id=()=>randomUUID().replaceAll('-','')
function publicSafe(value){const text=typeof value==='string'?value:JSON.stringify(value);return [...privateValues].every(x=>!text.includes(x))}
function trackIdentifiers(value){if(!value||typeof value!=='object')return;for(const field of ['request_id','job_id','tab_scope','ticket_id','start_id'])if(typeof value[field]==='string')privateValues.add(value[field]);if(Array.isArray(value.items)&&value.status)for(const item of value.items)if(typeof item.item_id==='string')privateValues.add(item.item_id)}
try{
 const base=stack.backendEnv.bind(stack);stack.backendEnv=()=>({...base(),...flags,LOG_LEVEL:'INFO',ASSISTANCE_PROVIDER_CONFIG_JSON:'',ASSISTANCE_HOSTED_VISUAL_CONFIG_JSON:'',ASSISTANCE_SAME_HOST_OLLAMA_CONFIG_JSON:''})
 let start=performance.now();await stack.start({frontendMode:'fastapi'});sample('compiledStackReady',start)
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad','--disable-background-networking']})
 evidence=process.env.INKPLOT_P10_EVIDENCE??join(stack.runDir,'p10');await mkdir(evidence,{recursive:true})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const user=(role)=>post('/auth/register',undefined,{name:'Synthetic P10 '+role,email:'p10-'+role+'@example.com',password:'SyntheticP10-Only-42!'})
 const owner=await user('owner'),writer=await user('writer'),viewer=await user('viewer'),outsider=await user('outsider')
 const room=await post('/rooms',owner.access_token,{name:'Disposable P10 board-only presentation',subject:'Mathematics'})
 for(const actor of [writer,viewer]){const inv=await post('/rooms/'+room.id+'/invitations',owner.access_token);await post('/rooms/join',actor.access_token,{token:inv.token});await post('/rooms/'+room.id+'/members/'+actor.user.id+'/admit',owner.access_token)}
 await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+writer.user.id+'/permissions',{token:owner.access_token,body:{can_write:true,can_highlight:true}})
 const prefix='/rooms/'+room.id+'/assistance/v1/'
 const cap=async actor=>{const at=performance.now(),r=await fetch(stack.apiUrl+prefix+'capabilities',{headers:actor?{Authorization:'Bearer '+actor.access_token}:{}});const body=await r.json();return {status:r.status,body,cache:r.headers.get('cache-control'),ms:round(performance.now()-at)}}
 let initialCaps=await cap(owner);for(let i=0;i<3;i++){const warm=await cap(owner);timings.push({label:'capabilityWarmHttp',ms:warm.ms});assert.equal(warm.status,initialCaps.status)}
 timings.push({label:'capabilityFirstHttpAfterReadiness',ms:initialCaps.ms})
 for(const [actor,expected] of [[writer,403],[viewer,403],[outsider,404],[null,401]]){const r=await cap(actor);assert.equal(r.status,expected);assert.equal(r.cache,'private, no-store')}
 check('real owner, admitted writer/viewer, nonmember and anonymous private API authorization',initialCaps.status===(enabled?200:503)&&initialCaps.cache==='private, no-store',{owner:initialCaps.status})
 if(enabled)check('typed-only capabilities; no image/ink/local/hosted reader/model routes',initialCaps.body.exact&&initialCaps.body.checked&&initialCaps.body.plot&&initialCaps.body.place&&initialCaps.body.recheck&&!initialCaps.body.image&&!initialCaps.body.ink&&!initialCaps.body.language&&!initialCaps.body.hosted_readers&&!initialCaps.body.same_host_readers&&!initialCaps.body.local_companion)
 const context=()=>browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true})
 const hc=await context(),wc=await context(),vc=await context(),oc=await context()
 async function open(ctx,actor,name,admitted=true){
   const p=await ctx.newPage(),frames=[],requests=[],responses=[],sent=[],net=[];p.setDefaultTimeout(18000)
   p.on('pageerror',e=>errors.push({actor:name,message:e.message}))
   p.on('websocket',ws=>{ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))});ws.on('framesent',({payload})=>{if(typeof payload==='string')sent.push(payload)})})
   p.on('request',r=>{const u=new URL(r.url());if(u.protocol==='http:'||u.protocol==='https:'){if(u.origin!==stack.webUrl)external.push(u.origin)}
     const b=r.postData();requests.push({path:u.pathname,method:r.method(),body:b})
     if(name==='owner'&&u.pathname.includes('/assistance/v1/')&&b){try{trackIdentifiers(JSON.parse(b))}catch{}}
     net.push({request:r,at:performance.now()})
   })
   p.on('response',r=>{if(r.url().includes('/assistance/v1/')&&r.request().method()==='POST')void r.json().then(v=>{responses.push(v);if(name==='owner')trackIdentifiers(v);const started=net.findLast(x=>x.request===r.request());if(started&&name==='owner')timings.push({label:'privateHttp:'+new URL(r.url()).pathname.split('/').pop(),ms:round(performance.now()-started.at)})}).catch(()=>{})})
   await p.addInitScript(({token,theme})=>{if(!sessionStorage.getItem('p10-init')){sessionStorage.setItem('p10-init','1');if(!localStorage.getItem('math-classroom-auth-token-v1'))localStorage.setItem('math-classroom-auth-token-v1',token)}if(!localStorage.getItem('math-classroom-theme'))localStorage.setItem('math-classroom-theme',theme)},{token:actor.access_token,theme:'light'})
   const at=performance.now();await p.goto(stack.webUrl+'/classroom/'+room.room_code)
   if(admitted){await until(()=>frames.some(f=>f.payload?.joinReady),'actual join '+name);await p.locator('canvas.excalidraw__canvas.interactive').waitFor();sample(name+'JoinUi',at)}
   else await p.waitForLoadState('networkidle').catch(()=>{})
   const c={p,frames,requests,responses,sent,name};clients.push(c);return c
 }
 const teacher=await open(hc,owner,'owner'),second=await open(hc,owner,'second-owner'),w=await open(wc,writer,'writer'),v=await open(vc,viewer,'viewer'),o=await open(oc,outsider,'outsider',false),p=teacher.p
 if(enabled){await btn(p,'AI tools').waitFor();await btn(second.p,'AI tools').waitFor()}
 check('actual four admitted clients plus separate unauthorized browser; only authorized owner sees private action',(!enabled||await btn(p,'AI tools').isVisible())&&await btn(p,'AI tools').count()===(enabled?1:0)&&await btn(second.p,'AI tools').count()===(enabled?1:0)&&[w,v,o].every(c=>!c.requests.some(r=>r.path.includes('/assistance/v1/')))&&await btn(w.p,'AI tools').count()===0&&await btn(v.p,'AI tools').count()===0&&await btn(o.p,'AI tools').count()===0&&await o.p.locator('canvas.excalidraw__canvas.interactive').count()===0)
 const lesson=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token}).catch(()=>null)
 const seen=new Set(v.frames.flatMap(f=>(f.payload?.elements??[]).map(e=>e.id)))
 const draw=async(label,pen=false)=>{
   await w.p.bringToFront();await w.p.locator('label:has([data-testid="toolbar-freedraw"]):visible').first().click()
   await w.p.locator('.whiteboard[data-active-tool="pen"]').waitFor()
   const point=await w.p.evaluate(()=>{for(let y=310;y<760;y+=47)for(let x=110;x<1140;x+=53)if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')&&document.elementFromPoint(x+64,y+35)?.matches('canvas.excalidraw__canvas.interactive'))return{x,y};return null})
   assert(point)
   const mark=v.frames.length,at=performance.now()
   if(pen){
     await w.p.evaluate(()=>{window.__p10Pen=[];document.addEventListener('pointerdown',e=>{if(e.target?.matches?.('canvas.excalidraw__canvas.interactive'))window.__p10Pen.push({type:e.pointerType,trusted:e.isTrusted})},{once:true,capture:true})})
     const cdp=await wc.newCDPSession(w.p)
     await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',buttons:1,clickCount:1,pointerType:'pen',force:.5})
     for(let i=1;i<=8;i++)await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x+8*i,y:point.y+4*i,button:'left',buttons:1,pointerType:'pen',force:.5})
     await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x+64,y:point.y+32,button:'left',buttons:0,clickCount:1,pointerType:'pen'});await cdp.detach()
     const pointer=await w.p.evaluate(()=>window.__p10Pen)
     assert(pointer.some(e=>e.type==='pen'&&e.trusted))
   }else{
     await w.p.mouse.move(point.x,point.y);await w.p.mouse.down();await w.p.mouse.move(point.x+64,point.y+35,{steps:8});await w.p.mouse.up()
   }
   const stroke=await until(()=>{for(const f of v.frames.slice(mark)){if(f.type!=='BOARD_UPDATE')continue;const e=f.payload?.elements?.find(e=>e.type==='freedraw'&&!e.isDeleted&&!seen.has(e.id)&&e.points?.length>=2);if(e)return e}return null},'real writer freedraw on viewer',2000)
   seen.add(stroke.id);sample(label,at);return stroke.id
 }
 if(!enabled){
   for(let i=0;i<3;i++)await draw('offMousePeer')
   await draw('offPenPeer',true)
   check('all flags and compile-time UI off; ordinary mouse and emulated trusted pen still reach viewer',timings.filter(x=>x.label==='offMousePeer').length===3&&timings.filter(x=>x.label==='offPenPeer').length===1&&teacher.requests.every(r=>!r.path.includes('/assistance/v1/')))
 }else if(!practice){
   const enter=async(text)=>{
     await p.bringToFront();await btn(p,'AI tools').click();await panel(p).waitFor();const priv=panel(p)
     if(await btn(priv,'Use typed input instead').count())await btn(priv,'Use typed input instead').click()
     await priv.getByLabel('Private formula').fill(text);await priv.getByLabel('Operation',{exact:true}).selectOption('solve_and_graph');await priv.getByLabel('Real domain').selectOption('reals');return priv
   }
   const priv=await enter(draft)
   check('explicit accurate screen-sharing warning in current private entry, no promise to hide shared pixels',await priv.getByText(/Screen sharing can expose private content/).isVisible()&&await priv.getByText(/Share a separately admitted viewer tab/).isVisible())
   await priv.getByLabel('Private formula').fill(formula)
   let at=performance.now();await btn(priv,'Review interpretation').click();await priv.getByRole('region',{name:'Proposed interpretation'}).waitFor();sample('typedFirstInterpretUi',at)
   at=performance.now();await btn(priv,'Solve & graph').click();await priv.getByRole('region',{name:'Final answer'}).waitFor();await priv.locator('[data-private-preview]').waitFor();sample('typedFirstCheckedUi',at)
   check('actual checked answer/graph private before explicitly confirming; unsent draft stays out of requests',await priv.locator('.assist-final').textContent()==='2, 3'&&await card(v.p).count()===0&&await equation(w.p).count()===0&&teacher.requests.every(r=>!r.body?.includes(draft)))
   await priv.getByLabel('Teacher comment (optional)').fill(comment)
   await btn(priv,'Check graph').click();await until(async()=>await priv.getByRole('status',{name:'Recheck outcome'}).first().getAttribute('data-revision-outcome')==='unchanged','checked graph recheck')
   await second.p.bringToFront();await btn(second.p,'AI tools').click();await panel(second.p).waitFor()
   check('same-owner second tab has no first-tab private checked result, graph, source or comment',await panel(second.p).getByRole('region',{name:'Final answer'}).count()===0&&await panel(second.p).getByLabel('Private formula').inputValue()==='')
   await panel(second.p).getByLabel('Private formula').fill(secondDraft);await btn(second.p,'Close inspector').click()
   await v.p.bringToFront();await v.p.screenshot({path:join(evidence,'admitted-board-only-viewer.png')})
   check('separate admitted view-only presentation surface displays none of the private inspector or exact unsent source',await panel(v.p).count()===0&&await btn(v.p,'AI tools').count()===0&&publicSafe(await v.p.locator('body').innerText())&&await card(v.p).count()===0)
   await p.bringToFront();await p.screenshot({path:join(evidence,'teacher-private-before-confirmation.png')})
   const share=priv.getByRole('region',{name:'Share checked content'}),preview=share.getByRole('region',{name:'Exact public preview'})
   await btn(share,'Add graph').click();await preview.waitFor();await btn(preview,'Discard private preview').click();await preview.waitFor({state:'detached'})
   check('explicit cancelled graph preview left all ordinary clients unchanged',await card(v.p).count()===0&&await equation(w.p).count()===0)
   await btn(share,'Add graph').click();await preview.waitFor()
   const reviewed=await until(()=>teacher.responses.findLast(v=>v.projection==='graph'&&v.items),'exact prepared public graph'),g=JSON.parse(reviewed.items[0].payload)
   let lost=false;await p.route('**/assistance/v1/place',async route=>{await route.fetch();lost=true;await route.abort('failed')},{times:1})
   await btn(preview,'Confirm Add graph').click();await until(()=>lost,'actual accepted lost graph confirmation')
   for(const c of [v,w,second])await card(c.p).waitFor()
   await btn(preview,'Retry same confirmation').click();await preview.getByText(/Existing receipt; no duplicate/).waitFor()
   check('lost response recovered with exact same graph once in writer, viewer and second owner; no answer yet',[v,w,second].every(c=>c.frames.filter(f=>f.type==='GRAPH_CREATED'&&f.payload?.graph?.id===g.id).length===1)&&await equation(v.p).count()===0)
   await btn(preview,'Done').click();await btn(share,'Add answer').click();await preview.waitFor();check('answer stays private until separate exact confirmation',await equation(v.p).count()===0)
   await btn(preview,'Confirm Add answer').click();await preview.getByText(/Acknowledged live by the room/).waitFor()
   for(const c of [v,w,second])await equation(c.p).waitFor()
   await btn(preview,'Done').click();await btn(p,'Close inspector').click()
   const durable=await until(async()=>{const l=await lesson();return l?.graphs?.some(graph=>graph.id===g.id)&&l?.equations?.length===1&&l},'ordinary exact public durable graph and answer',35000)
   for(const c of [v,w,second]){const mark=c.frames.length;await c.p.reload();await until(()=>c.frames.slice(mark).some(f=>f.payload?.joinReady),'ordinary current reload '+c.name);await card(c.p).waitFor();await equation(c.p).waitFor();assert.equal(await panel(c.p).count(),0)}
   check('cold ordinary viewers and other owner retain one graph/one answer and no private handles',publicSafe(durable)&&[v,w,second].every(c=>publicSafe(c.frames)))
   await p.bringToFront()
   const exportBoard=p.waitForEvent('download');await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click();await p.getByRole('dialog',{name:'Export board'}).getByRole('button',{name:/Export PDF/}).click()
   const f=join(evidence,'ordinary-board-only.pdf');await (await exportBoard).saveAs(f);await p.keyboard.press('Escape')
   const extracted=execFileSync('pdftotext',[f,'-'],{encoding:'utf8'})
   check('actual ordinary public PDF contains room but no unsent private source or teacher comment/revision',extracted.includes('Disposable P10 board-only presentation')&&publicSafe(extracted))
   // Both supported themes and requested CSS viewport widths. A 720×480
   // viewport is the 1440×960 200%-reflow equivalent, not real OS capture.
   const dimensions=[[390,844],[768,960],[1440,960],[720,480]]
   for(const theme of ['light','dark']){
     await p.evaluate(t=>localStorage.setItem('math-classroom-theme',t),theme);await p.reload();await btn(p,'AI tools').waitFor()
     assert.equal(await p.locator('html').getAttribute('data-theme'),theme)
     for(const [width,height] of dimensions){
       await p.setViewportSize({width,height})
       // Exact accepted F3 fixture: native desktop/mobile tree settles over
       // two paint frames before opening the inspector, not a generic delay.
       await until(()=>p.evaluate(async ({w,mode})=>{
         const snap=()=>{const board=document.querySelector('.excalidraw'),rail=document.querySelector('[data-workspace-rail="'+mode+'"]'),trigger=document.querySelector('button[aria-label="AI tools"]');if(innerWidth!==w||!board||Boolean(board.classList.contains('excalidraw--mobile'))!==(mode==='mobile')||!rail?.isConnected||!trigger?.isConnected)return null;const r=trigger.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=w+1?[r.left,r.top,r.width,r.height]:null}
         const first=snap();if(!first)return null;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const second=snap();return second&&first.every((v,i)=>Math.abs(v-second[i])<1)
       },{w:width,mode:width<730?'mobile':'desktop'}),'stable actual native rail')
       await btn(p,'AI tools').focus();await p.keyboard.press('Enter');await panel(p).waitFor()
       const note=panel(p).getByText(/Screen sharing can expose private content/);await note.scrollIntoViewIfNeeded()
       const sizes=await panel(p).evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,viewport:innerWidth}))
       check('reachable private warning and no horizontal clipping '+theme+' '+width,await note.isVisible()&&sizes.width<=width&&sizes.scroll<=sizes.width+1,sizes)
       if(width===768||width===720)await p.screenshot({path:join(evidence,'guidance-'+theme+'-'+width+'.png')})
       await p.keyboard.press('Escape');await panel(p).waitFor({state:'hidden'})
     }
   }
   await p.setViewportSize({width:1440,height:960})
   await draw('typedMousePeer');await draw('typedPenPeer',true)
   // Individually rehearse existing typed flags with real backend restarts.
   for(const [key,field,isBoolean] of [['CHECKED','checked',true],['PLOT','plot',true],['RECHECK','recheck',false],['PLACE','place',false]]){
     flags['ASSISTANCE_'+key]='0';await stack.restartBackend();const value=await cap(owner);check('operator-off '+key+' exact capability removed',value.status===200&&(isBoolean?value.body[field]===false:!Object.hasOwn(value.body,field)));flags['ASSISTANCE_'+key]='1'
   }
   flags.ASSISTANCE_EXACT='0';await stack.restartBackend();let disabled=await cap(owner)
   check('operator-off EXACT retires dependent typed capability',disabled.status===200&&!disabled.body.exact&&!disabled.body.checked&&!disabled.body.plot&&!disabled.body.recheck&&!disabled.body.place)
   flags.ASSISTANCE_CORE='0';await stack.restartBackend();disabled=await cap(owner)
   const freshMark=teacher.frames.length
   const discovery=p.waitForResponse(r=>r.request().method()==='GET'&&r.url().endsWith('/assistance/v1/capabilities'))
   await p.reload();await p.locator('canvas.excalidraw__canvas.interactive').waitFor()
   const serverDiscovery=await discovery
   const fresh=await until(()=>{const frames=teacher.frames.slice(freshMark);for(const [i,frame] of frames.entries()){if(frame.type!=='BOARD_SNAPSHOT'||!frame.payload?.graphs?.some(x=>x.id===g.id))continue;const ready=frames.slice(i+1).find(f=>f.type==='USER_PRESENCE'&&f.payload?.joinReady?.lease===frame.payload.annotationLease);if(ready)return {snapshot:frame,receipt:ready}}return null},'fresh authoritative snapshot and matching join receipt after operator CORE off')
   await until(()=>card(p).count().then(n=>n===1),'ordinary graph hydration after operator CORE off')
   const afterOff=await lesson(),details={directCapability:disabled.status,browserCapability:serverDiscovery.status(),joinReady:!!fresh.receipt.payload?.joinReady,ordinaryGraphCount:await card(p).count(),privateActionCount:await btn(p,'AI tools').count(),snapshotGraphIds:fresh.snapshot.payload.graphs.map(x=>x.id),durableGraphIds:afterOff?.graphs?.map(x=>x.id)??[]}
   check('operator-off CORE on previously enabled bundle disables AI while ordinary board remains',disabled.status===503&&serverDiscovery.status()===503&&await btn(p,'AI tools').count()===0&&await card(p).count()===1&&afterOff.graphs.some(x=>x.id===g.id),details)
 }else{
   await p.bringToFront();await btn(p,'Board menu').click();await btn(p,'Similar practice questions…').click();await dialog(p).waitFor()
   check('teacher practice private screen-sharing guidance remains visible',await dialog(p).getByText(/Screen sharing can expose private content/).isVisible())
   const bank=dialog(p).getByRole('region',{name:'Source question bank'});await bank.waitFor()
   await bank.getByLabel('Question bank maths branch').selectOption('calculus');await bank.getByLabel('Question bank topic').selectOption('powers');await bank.getByLabel('Question bank difficulty').selectOption('Easy');await bank.getByLabel('Question bank count').selectOption('1')
   await btn(bank,'Retrieve stored questions').click()
   await bank.getByRole('button',{name:'Show private answer key'}).waitFor()
   await btn(bank,'Show private answer key').click()
   check('optional indexed stored question key is teacher-only, viewer has no answer or generation UI',await bank.getByLabel('Private checked answer').count()===1&&await dialog(v.p).count()===0&&await btn(v.p,'AI tools').count()===0)
   await btn(bank,'Hide private answer key').click();await btn(dialog(p),'Original variants').click()
   for(let i=0;i<3;i++){
     await p.bringToFront();const picker=dialog(p).getByRole('region',{name:'Generate by maths topic'});await picker.waitFor()
     await picker.getByLabel('1. Maths branch').selectOption('calculus');await picker.getByLabel('2. Topic').selectOption('polynomial-integrals');await picker.getByLabel('3. Difficulty').selectOption('Standard');await picker.getByLabel('4. Number of questions').selectOption('10')
     const mark=teacher.responses.length,requestMark=teacher.requests.length,at=performance.now();await btn(picker,'Generate private questions').click()
     const pending=await until(()=>teacher.responses.slice(mark).find(v=>v.status==='pending'&&v.requested_count===10),'actual pending ten');sample('practiceStartPendingUi',at)
     const startRequest=teacher.requests.slice(requestMark).filter(r=>r.path.endsWith('/assistance/v1/practice')&&r.method==='POST'&&r.body).map(r=>JSON.parse(r.body)).find(x=>x.kind==='start');assert(startRequest)
     const status=()=>post(prefix+'practice',owner.access_token,{schema_version:1,kind:'status',request_id:id(),tab_scope:startRequest.tab_scope,job_id:pending.job_id})
     assert.equal((await status()).status,'pending')
     await draw('pendingPracticeMousePeer')
     check('native writer stroke reaches viewer while same actual ten-item request still pending '+(i+1),(await status()).status==='pending')
     await p.bringToFront();await dialog(p).getByRole('status').filter({hasText:'10 of 10 independently checked'}).waitFor({timeout:45000});sample('practiceTenReadyUi',at)
     await btn(dialog(p),'Discard private set').click()
     if(await btn(dialog(p),'Original variants').count())await btn(dialog(p),'Original variants').click()
   }
   check('three actual comparable native mouse samples while verified ten-item practice pending',timings.filter(x=>x.label==='pendingPracticeMousePeer').length===3)
   await btn(dialog(p),'Close').click()
   flags.ASSISTANCE_QUESTION_BANK_INDEXED='0';await stack.restartBackend()
   const indexDenied=await fetch(stack.apiUrl+prefix+'question-bank/v2',{headers:{Authorization:'Bearer '+owner.access_token}})
   const legacy=await fetch(stack.apiUrl+prefix+'question-bank',{headers:{Authorization:'Bearer '+owner.access_token}})
   check('operator-off indexed path unavailable and explicit legacy route still working',indexDenied.status===503&&legacy.status===200)
   flags.ASSISTANCE_QUESTION_BANK='0';await stack.restartBackend()
   const bankDenied=await fetch(stack.apiUrl+prefix+'question-bank',{headers:{Authorization:'Bearer '+owner.access_token}})
   check('operator-off stored question bank denies retrieval',bankDenied.status===503)
   flags.ASSISTANCE_PRACTICE='0';await stack.restartBackend();await p.reload();await btn(p,'AI tools').waitFor();await btn(p,'Board menu').click()
   check('operator-off practice removes action while ordinary typed capability stays available',await btn(p,'Similar practice questions…').count()===0&&(await cap(owner)).status===200)
 }
 // Actual ordinary peers, database read, browser reconnect/local storage, and
 // server diagnostics; never print real auth tokens or synthetic private IDs.
 const current=await lesson()
 const publicPeers=[second,w,v,o]
 const storage=await Promise.all(clients.map(c=>c.p.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}})).catch(()=>'')))
 const diagnostic=stack.children.filter(c=>c.name==='backend').map(c=>c.child.tail()).join('\n')
 check('no private handles, unsent drafts or teacher comments in peer traffic, ordinary durable scene, diagnostics or browser storage',publicSafe(current)&&publicPeers.every(c=>publicSafe(c.frames)&&publicSafe(c.sent))&&storage.every(publicSafe)&&publicSafe(diagnostic))
 check('no outside HTTP requests and no browser runtime exceptions',external.length===0&&errors.length===0,{external,errors})
 const output={phase,checks,timings,flags,synthetic:true,viewOnlyPresentation:true,limitations:['No real screen capture or physical pen; CDP emits trusted synthetic pen pointer.','720x480 is a 200%-reflow CSS viewport equivalent, not desktop browser zoom certification.','No human educator, actual provider, student data or production deployment.','First HTTP sample follows service readiness; warm repeats are local descriptive measurements.']}
 await writeFile(join(evidence,'result.json'),JSON.stringify(output,null,2)+'\n')
 console.log('P10 TYPED PILOT '+phase+' '+checks.length+'/'+checks.length,JSON.stringify(timings))
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
