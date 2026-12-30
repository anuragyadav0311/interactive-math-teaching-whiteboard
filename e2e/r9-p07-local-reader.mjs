/** New actual browser local-first P07 flow, synthetic source, no provider calls.
 * Original provider V1 wire tests remain separately frozen. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,BACKEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const check=(name,value)=>{assert(value,name);checks.push(name);console.log('PASS',name)}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const until=async(fn,label)=>{const end=performance.now()+30000;while(performance.now()<end){if(await fn())return;await sleep(70)}throw Error('Missing '+label)}
const cases=[
 {text:'A number doubled is 14. Find the number.',formula:'2*x=14',operation:'Solve',answer:'7',domain:'reals'},
 {text:'3 notebooks cost ₹90 in total. Find the price of one notebook.',formula:'3*p=90',operation:'Solve',answer:'30',domain:'reals',unit:'INR/notebook'},
 {text:'Solve and graph 3*x-6=0 over the real numbers.',formula:'3*x-6=0',operation:'Solve & graph',answer:'2',graph:true},
 {text:'Simplify (x^2-1)/(x-1) for x.',formula:'(x^2-1)/(x-1)',operation:'Simplify',answer:'x + 1',domain:'reals'},
 {text:'Evaluate 3*x^2 at x=-2.',formula:'3*x^2',operation:'Evaluate',answer:'12',domain:'reals'},
 {text:'Differentiate x^3+2*x for x.',formula:'x^3+2*x',operation:'Differentiate',answer:'3*x^2 + 2',domain:'reals'},
 {text:'Find maximum of -x^2+4*x on [0,4].',formula:'-x^2+4*x',operation:'Find critical points',answer:'4'},
 {text:'Graph y=x^2 on [-2,2].',formula:'y=x^2',operation:'Create graph',graph:true},
]
const timeout=setTimeout(async()=>{await browser?.close();await stack.stop();process.exit(1)},240000).unref()
try{
 const env=stack.backendEnv.bind(stack),launch=stack.launch.bind(stack)
 stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_WORD_PROBLEM:'1',ASSISTANCE_HOSTED:'1',ASSISTANCE_HOSTED_VISUAL:'1'})
 stack.launch=(n,c,a,o)=>n==='backend'?launch(n,c,a.map(x=>x==='app.main:app'?'semantic_problem_fixture_app:app':x),{...o,env:{...o.env,PYTHONPATH:join(BACKEND_DIR,'tests','fixtures')}}):launch(n,c,a,o)
 await stack.start({frontendMode:'fastapi'});browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const owner=await post('/auth/register',undefined,{name:'Synthetic P07 teacher',email:'p07-teacher@example.com',password:'Synthetic-P07-teacher!2026'}),student=await post('/auth/register',undefined,{name:'Synthetic P07 learner',email:'p07-student@example.com',password:'Synthetic-P07-student!2026'})
 const room=await post('/rooms',owner.access_token,{name:'Synthetic local source proof',subject:'Math'}),invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
 await post('/rooms/join',student.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+student.user.id+'/admit',owner.access_token)
 const open=async actor=>{const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'}),p=await ctx.newPage(),requests=[],frames=[],responses=[],cancelReceipts=[];p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>requests.push({url:r.url(),method:r.method(),body:r.postData()}));p.on('response',r=>{if(r.url().includes('/assistance/v1/'))void r.json().then(v=>{responses.push(v);if(r.url().endsWith('/cancel'))cancelReceipts.push({target:r.request().postDataJSON(),http:r.status(),reply:v})}).catch(()=>{})});p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}));await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token);await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'room joined');return {p,ctx,requests,responses,frames,cancelReceipts}}
 const peer=await open(student);const boardCount=()=>peer.p.locator('article[data-graph-view],.equation-card').count();const initialCount=await boardCount()
 for(const [i,row] of cases.entries()){
  const host=await open(owner),p=host.p;await button(p,'AI tools').click();const panel=p.getByRole('dialog',{name:'Private math assistance'});await panel.waitFor()
  if(i===1){await p.getByRole('tab',{name:'AI settings'}).click();const settings=p.getByRole('region',{name:'AI settings'});await settings.getByLabel('Preferred provider mode').selectOption('hosted');await settings.getByLabel('Approved hosted profile').selectOption('fixture_reader');await settings.getByLabel('Word problem interpretation preference').selectOption('ask');await p.getByRole('tab',{name:'Tools',exact:true}).click()}
  const external=()=>host.requests.filter(r=>r.url.endsWith('_word_problem')||r.url==='http://127.0.0.1:17643/v1/interpret'),privateCalls=()=>host.requests.filter(r=>r.url.includes('/assistance/v1/')&&r.method==='POST'&&!r.url.endsWith('_word_problem'))
  await button(panel,'Interpret word problem').click();const section=panel.getByRole('region',{name:'Word problem interpretation'});await section.getByLabel('Question text').fill(row.text)
  check(i+' local route before any provider consent or native work',await button(section,'Check reading').isEnabled()&&await section.getByRole('checkbox',{name:/I approve sending/}).count()===0&&external().length===0&&privateCalls().length===0)
  await button(section,'Check reading').click();const compare=section.getByRole('region',{name:'Private built-in reading comparison'});await compare.waitFor();check(i+' original and proposed ordered formula, no transfer/calculation/publication',await compare.getByText(row.text,{exact:true}).count()===1&&await compare.getByText(row.formula,{exact:true}).count()===1&&await button(compare,'Edit in exact maths tools').isDisabled()&&external().length===0&&privateCalls().length===0&&await boardCount()===initialCount)
  await compare.getByRole('checkbox',{name:/I reviewed the proposed/}).check();await button(compare,'Edit in exact maths tools').click();check(i+' teacher-confirmed private explicit formula only',await panel.getByLabel('Private formula').inputValue()===row.formula&&external().length===0&&privateCalls().length===0)
  if(row.domain)await panel.getByLabel('Real domain').selectOption(row.domain)
  await button(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await button(panel,row.operation).click();if(row.answer){await panel.getByRole('region',{name:'Final answer'}).waitFor();await until(()=>host.responses.some(r=>r.outcome?.status==='exact_checked'),'exact checked receipt');const receipt=host.responses.findLast(r=>r.outcome?.status==='exact_checked'),claims=receipt.outcome.claims;let match=false;if(i===3)match=claims.some(c=>c.kind==='exact_relation'&&c.relation==='f(x) = x + 1'&&c.exclusions.length>0);else if(i===5)match=claims.some(c=>c.kind==='exact_relation'&&c.relation==="f'(x) = 3*x^2 + 2");else if(i===4)match=claims.some(c=>c.kind==='exact_value'&&c.value==='12');else if(i===6)match=claims.some(c=>c.kind==='critical_point'&&c.x==='2'&&c.y==='4'&&c.bounded_extremum==='maximum');else match=claims.some(c=>c.kind==='exact_set'&&c.roots.length===1&&c.roots[0].value===row.answer);check(i+' exact checked independent claim',match)}
  if(row.graph){await panel.locator('[data-private-preview]').waitFor();check(i+' actual native graph constructed',await panel.locator('[data-private-preview]').count()===1)}
  if(row.unit)check('INR unit label retained in exact checked result',await panel.getByRole('region',{name:'Final answer'}).getByText(new RegExp(row.unit)).count()>=1)
  check(i+' no original prose, reader identity, provider traffic or private result leaked to peer',external().length===0&&privateCalls().every(r=>!r.body?.includes(row.text)&&!r.body?.includes('readerKey'))&&!(await peer.p.locator('body').innerText()).includes(row.text)&&await boardCount()===initialCount)
  if(i===2){
   await button(panel,'Check graph').click();await until(()=>host.responses.some(r=>r.revision?.reason==='graph'&&r.revision?.disposition==='unchanged'&&r.revision?.detail==='agreed'&&r.revision?.method==='native_graph'&&r.revision?.provider_attempts===0),'independent graph receipt')
   await panel.locator('[data-private-preview]').waitFor();check('independent graph receipt retains current private native preview',await panel.locator('[data-private-preview]').count()===1)
   await button(panel,'Check calculation').click();await until(()=>host.responses.some(r=>r.revision?.reason==='calculation'&&r.revision?.disposition==='unchanged'&&r.revision?.detail==='agreed'&&r.revision?.method!=='none'&&r.revision?.provider_attempts===0),'independent calculation receipt')
   await until(async()=>await panel.locator('[data-private-preview]').count()===0,'calculation recheck retires previous graph')
   check('calculation recheck retires previous private graph, no provider/public action',external().length===0&&await boardCount()===initialCount)
  }
  // Exact prior test abruptly discarded every context. At eight retained
  // independent drafts the intentional bounded owner/room cap denied the final
  // preview. Exercise ordinary Close inspector and verify real cancellations
  // before deliberately releasing the independent browser context.
  const observed=host.responses.filter(r=>typeof r.job_id==='string'&&r.outcome)
  const refs=new Set(observed.map(r=>r.job_id)),plots=new Set(observed.filter(r=>r.outcome.status==='plot_only').map(r=>r.job_id))
  const notFound=(code,value)=>code===404&&value.detail?.code==='ASSISTANCE_NOT_FOUND'
  const cancelled=(code,value,id)=>code===200&&value.job_id===id&&value.outcome?.status==='cancelled'
  assert.ok(refs.size>=2,'actual reviewed and checked/preview native job refs')
  await button(p,'Close inspector').click();await panel.waitFor({state:'hidden'})
  await until(()=>[...refs].every(id=>host.cancelReceipts.some(c=>c.target.job_id===id)),'actual exact cancellation response of every original native job')
  for(const id of refs){
   const c=host.cancelReceipts.find(row=>row.target.job_id===id)
   // A calculation recheck or cancellation of a graph's parent can remove a
   // previously observed dependent preview. Never accept a blanket 404.
   assert.ok(cancelled(c.http,c.reply,id)||(plots.has(id)&&notFound(c.http,c.reply)),'same exact native ref cancelled, or actual dependent graph already removed')
   const status=await p.request.post(stack.apiUrl+'/rooms/'+room.room_code+'/assistance/v1/status',{headers:{Authorization:'Bearer '+owner.access_token},data:{...c.target,kind:'status'}})
   const value=await status.json()
   assert.ok(cancelled(status.status(),value,id)||(plots.has(id)&&notFound(status.status(),value)),'same owner/tab authority proves the exact native job terminal or deleted')
   if(notFound(c.http,c.reply))assert.ok(plots.has(id)&&notFound(status.status(),value),'known dependent preview remains absent, never resurrected')
   assert.ok(!JSON.stringify(value).includes(row.formula)&&!JSON.stringify(value).includes(row.text),'retirement does not retain source')
  }
  check(i+' real inspector close retired each native private job without provider/public action',external().length===0&&await boardCount()===initialCount)
  await host.ctx.close()
 }
 const host=await open(owner),p=host.p;await button(p,'AI tools').click();const panel=p.getByRole('dialog',{name:'Private math assistance'});await button(panel,'Interpret word problem').click();const section=panel.getByRole('region',{name:'Word problem interpretation'}),original='A rectangle is 5 cm long and 3 cm wide. Find its area.';await section.getByLabel('Question text').fill(original);await button(section,'Check reading').click();const review=section.getByRole('region',{name:'Private built-in reading comparison'});await review.waitFor();check('geometry unit boundary remains editable manual without answer or transfer',await review.getByText(/squared units are not certified/).count()===1&&await button(review,'Edit in exact maths tools').count()===0&&host.requests.every(r=>!r.url.endsWith('_word_problem')&&!r.url.endsWith('/assistance/v1/interpret')));await button(review,'Enter formula manually').click();check('original question retained as private unverified editable draft',await panel.getByLabel('Private formula').inputValue()===original)
 check('student sees no private tool or public placement',await button(peer.p,'AI tools').count()===0&&await boardCount()===initialCount);assert.deepEqual(errors,[])
 const evidence=process.env.INKPLOT_P07_EVIDENCE??join(stack.runDir,'p07-local-reader');await mkdir(evidence,{recursive:true});await writeFile(join(evidence,'results.json'),JSON.stringify({checks,errors,providerCalls:0,productRelease:false},null,2)+'\n')
}finally{clearTimeout(timeout);await browser?.close();await stack.stop()}
