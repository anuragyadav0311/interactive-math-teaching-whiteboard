/** Compiled real UI + actual durable SQLite accounting, synthetic free of live credentials. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,BACKEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const mode=process.argv[2]??'unqualified';assert(['unqualified','metered'].includes(mode))
const metered=mode==='metered',stack=new Stack(),checks=[],errors=[],external=[];let browser
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const check=(label,ok,detail={})=>{console.log(ok?'PASS':'FAIL',label,JSON.stringify(detail));assert(ok,label);checks.push(label)}
const until=async(fn,label,ms=16000)=>{const end=performance.now()+ms;while(performance.now()<end){if(await fn())return;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
const watchdog=setTimeout(async()=>{await browser?.close();await stack.stop();process.exit(1)},180000).unref()
try{
 const env=stack.backendEnv.bind(stack),launch=stack.launch.bind(stack)
 const profile={id:'fixture_reader',label:'Synthetic declared reader',protocol:'inkplot-visual-v1',declaration:{mode:'hosted',identity:{transport_id:'fixture',model_id:'fixture-vision',revision:'fixed-v1'},endpoint:'https://api.reader-fixture.com/v1/read',pinned_addresses:['8.8.8.8'],secret_ref:'P11_ABSENT_SYNTHETIC_KEY',operator_approved:true},sources:['image','ink']}
 const limits={allow_hosted:true,currency:'XTS',owner_daily_micros:200,global_daily_micros:300,total_micros:600}
 stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_HOSTED:'1',ASSISTANCE_HOSTED_VISUAL:'1',ASSISTANCE_SAME_HOST_OLLAMA:'0',P11_ABSENT_SYNTHETIC_KEY:'',ASSISTANCE_HOSTED_VISUAL_CONFIG_JSON:metered?'':JSON.stringify({allowed_origins:['https://api.reader-fixture.com'],profiles:[profile]}),ASSISTANCE_PROVIDER_ACCOUNTING_JSON:metered?JSON.stringify(limits):''})
 if(metered)stack.launch=(name,command,args,options)=>name==='backend'?launch(name,command,args.map(x=>x==='app.main:app'?'provider_accounting_fixture_app:app':x),{...options,env:{...options.env,PYTHONPATH:join(BACKEND_DIR,'tests','fixtures')}}):launch(name,command,args,options)
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad','--disable-background-networking']})
 const out=process.env.INKPLOT_P11_EVIDENCE??join(stack.runDir,'p11');await mkdir(out,{recursive:true})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const owner=await post('/auth/register',undefined,{name:'Synthetic P11 owner',email:'p11-owner@example.com',password:'Synthetic-Test-Only-42!'}),viewer=await post('/auth/register',undefined,{name:'Synthetic P11 viewer',email:'p11-viewer@example.com',password:'Synthetic-Test-Only-42!'})
 const room=await post('/rooms',owner.access_token,{name:'Synthetic P11 accounting',subject:'Mathematics'}),invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
 await post('/rooms/join',viewer.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+viewer.user.id+'/admit',owner.access_token)
 async function open(actor){const context=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'}),p=await context.newPage(),frames=[],requests=[];p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}));p.on('request',r=>{const u=new URL(r.url());if(['http:','https:'].includes(u.protocol)&&u.origin!==stack.webUrl)external.push(u.origin);requests.push({url:u.pathname,body:r.postData()})});await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token);await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(f=>f.payload?.joinReady),'actual joined room');return{p,frames,requests}}
 const host=await open(owner),guest=await open(viewer),p=host.p,panel=p.getByRole('dialog',{name:'Private math assistance'}),settings=p.getByRole('region',{name:'AI settings'}),reads=()=>host.requests.filter(r=>r.url.endsWith('/hosted_visual'))
 await btn(p,'AI tools').click();await p.getByRole('tab',{name:'AI settings'}).click();await settings.waitFor();await settings.getByLabel('Preferred provider mode').selectOption('hosted');const select=settings.getByLabel('Approved hosted profile');await select.waitFor()
 check('actual admitted viewer has no AI controls and merely opening settings sent no crop',await btn(guest.p,'AI tools').count()===0&&reads().length===0)
 if(!metered){
  check('declared hosted profile appears but cannot be selected without approved metering',await select.locator('option[value="fixture_reader"]').isDisabled()&&await settings.getByText('Hosted reading is not qualified for approved spending limits. Built-in tools remain available.').isVisible())
  await p.screenshot({path:join(out,'actual-unqualified-hosted.png')})
  await p.getByRole('tab',{name:'Tools',exact:true}).click();await panel.getByLabel('Private formula').fill('2*x+3=7');await panel.getByLabel('Operation',{exact:true}).selectOption('solve');await panel.getByLabel('Real domain').selectOption('reals');await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor();await btn(panel,'Solve').click();await panel.getByRole('region',{name:'Final answer'}).waitFor()
  check('actual deterministic manual solve works while hosted default spend zero',await panel.locator('.assist-final').textContent()==='2'&&reads().length===0)
  const edit=btn(panel,'Edit / back'),formula=panel.getByLabel('Private formula'),bound=panel.getByLabel('Bound',{exact:true}),direction=panel.getByLabel('Direction',{exact:true}),proposed=panel.getByRole('region',{name:'Proposed interpretation'})
  await edit.focus();await edit.click();await until(()=>formula.evaluate(el=>document.activeElement===el),'normal intentional formula handoff')
  check('uninterrupted keyboard Edit/back still deliberately focuses the new formula',await formula.evaluate(el=>document.activeElement===el))
  await formula.fill('2*x=8');await panel.getByLabel('Real domain').selectOption('halfline');await bound.fill('3');await direction.selectOption('upper');await btn(panel,'Review interpretation').click();await proposed.waitFor()
  const holdFormulaFrame=async()=>{
    // Hold only the actual deferred focus callback scheduled by the focused
    // Edit/back action. Release after real later pointer/keyboard input,
    // including if cancelAnimationFrame was called: model an already queued frame.
    await edit.focus();await p.evaluate(()=>{const view=window,original=view.requestAnimationFrame;const eventTrace=[];const report=e=>{const t=e.target;if(t instanceof HTMLElement)eventTrace.push({type:e.type,label:t.getAttribute('aria-label')??t.closest('label')?.innerText??t.innerText?.slice(0,30),value:t instanceof HTMLInputElement||t instanceof HTMLTextAreaElement?t.value:undefined,trusted:e.isTrusted})};for(const type of ['focusin','pointerdown','keydown','input'])document.addEventListener(type,report,true);const state={held:null,original,eventTrace,report};window.__p11FocusHold=state;view.requestAnimationFrame=function(cb){if(!state.held&&String(cb).includes('.focus(')&&document.activeElement?.textContent?.trim()==='Edit / back'){state.held=cb;return 2147483000}return original.call(view,cb)}})
    await edit.click();await p.evaluate(()=>{const s=window.__p11FocusHold;window.requestAnimationFrame=s.original;if(!s.held)throw Error('No actual Edit/back deferred focus frame observed')})
    const release=async()=>p.evaluate(()=>{const s=window.__p11FocusHold;s.held(performance.now());return s.eventTrace})
    const finish=async()=>p.evaluate(()=>{const s=window.__p11FocusHold;for(const t of ['focusin','pointerdown','keydown','input'])document.removeEventListener(t,s.report,true);delete window.__p11FocusHold;return s.eventTrace})
    return{release,finish}
  }
  const pointerLease=await holdFormulaFrame();await bound.click();await bound.selectText();await pointerLease.release();await p.keyboard.insertText('5');const pointerTrace=await pointerLease.finish(),pointerActual={formula:await formula.inputValue(),bound:await bound.inputValue(),active:await bound.evaluate(el=>document.activeElement===el),events:pointerTrace}
  if(pointerActual.formula!=='2*x=8'||pointerActual.bound!=='5'||!pointerActual.active)await p.screenshot({path:join(out,'actual-formula-focus-red.png')})
  check('later trusted Bound pointer/typing keeps focus and original formula despite released deferred frame',pointerActual.formula==='2*x=8'&&pointerActual.bound==='5'&&pointerActual.active,pointerActual)
  await bound.fill('3');await btn(panel,'Review interpretation').click();await proposed.waitFor();check('restored bound has exact original formula and strict x<3 reading',await proposed.getByText('2*x=8',{exact:true}).count()===1&&await proposed.getByText('x < 3',{exact:true}).count()===1)
  const keyLease=await holdFormulaFrame();await bound.focus();await p.keyboard.press('Tab');const beforeTab=await direction.evaluate(el=>document.activeElement===el);await keyLease.release();const keyboardTrace=await keyLease.finish()
  check('later real keyboard Tab selection remains on Direction instead of delayed formula focus',beforeTab&&await direction.evaluate(el=>document.activeElement===el)&&await formula.inputValue()==='2*x=8',{events:keyboardTrace})
  await btn(panel,'Review interpretation').click();await proposed.waitFor();await btn(panel,'Solve').click();await panel.getByRole('region',{name:'Final answer'}).waitFor();check('actual verified half-line excludes root with original untouched equation after rapid pointer and keyboard edits',await panel.locator('.assist-final').textContent()==='No real solutions'&&reads().length===0)

 }else{
  await select.selectOption('fixture_reader');await settings.getByLabel('Image and equation recognition preference').selectOption('ask');await p.getByRole('tab',{name:'Tools',exact:true}).click();await btn(panel,'Use a private local image').click();const visual=panel.getByRole('region',{name:'Private visual source editor'});const png=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=320;c.height=90;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,320,90);g.fillStyle='black';g.font='30px sans-serif';g.fillText('2x+3=7',20,55);return c.toDataURL('image/png').split(',')[1]});await visual.getByLabel('Choose private image').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await visual.locator('[data-private-crop-canvas]').waitFor()
  const action=btn(visual,'Read approved crop with hosted API'),consent=visual.getByRole('checkbox',{name:/I approve sending only this cropped/});check('no automatic transfer before source-specific consent',await action.isDisabled()&&reads().length===0)
  await consent.check();await action.click();await visual.getByRole('alert').waitFor();await until(async()=>!(await consent.isChecked())&&await action.isDisabled(),'failure requires fresh consent')
  check('actual first unavailable credential retires attempt and revokes consent; no auto retry',reads().length===1&&await action.isDisabled()&&!(await consent.isChecked())&&await visual.getByRole('alert').isVisible())
  await visual.getByRole('alert').scrollIntoViewIfNeeded();await p.screenshot({path:join(out,'actual-failure-fresh-consent.png')})
  await consent.check();await action.click();await visual.getByLabel('Editable visual reading').waitFor()
  const bodies=reads().map(x=>JSON.parse(x.body));check('fresh consent generates distinct exact request and preserves private reviewed result',bodies.length===2&&bodies[0].request_id!==bodies[1].request_id&&bodies.every(b=>b.consent===true&&!Object.hasOwn(b,'accounting')&&!Object.hasOwn(b,'credential'))&&await visual.getByLabel('Editable visual reading').inputValue()==='2*x+3=7'&&await btn(visual,'Use reviewed formula').isDisabled())
  await visual.getByRole('checkbox',{name:/compared the crop/}).check();await btn(visual,'Use reviewed formula').click();await panel.getByLabel('Operation',{exact:true}).selectOption('solve');await panel.getByLabel('Real domain').selectOption('reals');await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor();await btn(panel,'Solve').click();await panel.getByRole('region',{name:'Final answer'}).waitFor()
  check('checked independent mathematical answer after consented synthetic proposal, no automatic public graph or private proposal',await panel.locator('.assist-final').textContent()==='2'&&await guest.p.locator('article[data-graph-view]').count()===0&&guest.requests.every(r=>!r.url.includes('/assistance/v1/')))
 }
 check('actual no outside browser HTTP, viewer crop/AI absence and no page exceptions',external.length===0&&errors.length===0&&await guest.p.locator('[data-private-crop-canvas]').count()===0,{external,errors})
 await writeFile(join(out,'result.json'),JSON.stringify({mode,checks,external,errors},null,2)+'\n');console.log('P11 PROVIDER CONSENT',mode,checks.length)
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
