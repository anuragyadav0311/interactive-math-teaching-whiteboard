/** Actual compiled teacher/student UI and all three bounded semantic routes.
 * Offline synthetic adapters, no user source or real hosted account. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,BACKEND_DIR,REPO_ROOT,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const enabled=process.env.INKPLOT_SEMANTIC_DISABLED!=='1'
const nativeProtocol=process.env.INKPLOT_P12_SYNTHETIC_NATIVE??''
assert(['','openai-responses-v1','vllm-chat-v1'].includes(nativeProtocol),'exact synthetic-only native test protocol')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
process.env.VITE_INKPLOT_LOCAL_COMPANION='1'
const stack=new Stack(),checks=[],errors=[];let browser,companion
const check=(name,v)=>{assert(v,name);checks.push(name);console.log('PASS',name)}
const until=async(fn,label)=>{const end=performance.now()+30000;while(performance.now()<end){if(await fn())return;await sleep(50)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const text='Solve and graph 2*x+3=7 over the real numbers.',wrongText='Find the real x satisfying 2*x+3=11.',boundText='Solve for real x: 2*x=8 with x<3.'
const unresolvedText='A box holds 18 pens split into 3 identical packets. How many in each packet?',unresolvedWrong='A draft note contains x and 2, 3, 11; the equation and its signs are not stated. What relationship is intended?'
const timeout=setTimeout(async()=>{companion?.kill('SIGTERM');await browser?.close();await stack.stop();process.exit(1)},260000).unref()
try{
  const env=stack.backendEnv.bind(stack),launch=stack.launch.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_HOSTED:'1',ASSISTANCE_HOSTED_VISUAL:'1',ASSISTANCE_SAME_HOST_OLLAMA:'1',ASSISTANCE_LOCAL_COMPANION:'1',ASSISTANCE_WORD_PROBLEM:enabled?'1':'0',...(nativeProtocol?{INKPLOT_P12_SYNTHETIC_NATIVE:nativeProtocol,INKPLOT_P12_SYNTHETIC_WIRE_LOG:join(stack.runDir,'native-wire.jsonl'),ASSISTANCE_PROVIDER_ACCOUNTING_JSON:JSON.stringify({allow_hosted:true,currency:'XTS',owner_daily_micros:20000,global_daily_micros:200000,total_micros:200000})}:{})})
  stack.launch=(n,c,a,o)=>n==='backend'?launch(n,c,a.map(x=>x==='app.main:app'?'semantic_problem_fixture_app:app':x),{...o,env:{...o.env,PYTHONPATH:join(BACKEND_DIR,'tests','fixtures')}}):launch(n,c,a,o)
  await stack.start({frontendMode:'fastapi'})
  if(enabled){
    const fixture=`import sys
import inkplot_local_companion as c
import semantic_protocol as s
class RT:
 def models(self):return [{"name":"fixture:1b","digest":"a"*64,"size_bytes":123000000,"vision":False,"eligible":True,"engine":"ollama","semantic":True}]
 def interpret(self,name,digest,text,cancel):
  if cancel.is_set():raise c.Refusal("recognition cancelled")
  assert not s.locally_determined(text),"locally determined text must never reach device fixture"
  if text=="A draft note contains x and 2, 3, 11; the equation and its signs are not stated. What relationship is intended?":return dict(disposition="proposed",goal="solve",formula="2*x-3=11",variable="x",domain="reals",lower="",upper="",include_lower=False,include_upper=False,point="",evidence=[text],reason="none")
  return s.refusal("clarification","missing_detail")
state=c.State(sys.argv[1],RT());state.code="a"*43
server=c.Server(state);print("READY",flush=True);server.serve_forever()`
    companion=spawn('python3',['-B','-c',fixture,stack.webUrl],{cwd:join(REPO_ROOT,'local-companion'),stdio:['ignore','pipe','pipe']})
    companion.stderr.on('data',d=>process.stderr.write(d))
    await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('companion timeout')),10000);companion.once('exit',()=>{clearTimeout(t);reject(Error('companion exited'))});companion.stdout.on('data',d=>{if(d.toString().includes('READY')){clearTimeout(t);resolve()}})})
  }
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic semantic teacher',email:'semanticteacher@example.com',password:'Synthetic-semantic-only!2026'})
  const student=await post('/auth/register',undefined,{name:'Synthetic semantic student',email:'semanticstudent@example.com',password:'Synthetic-semantic-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Synthetic semantic verification',subject:'Math'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',student.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+student.user.id+'/admit',owner.access_token)
  const evidence=process.env.INKPLOT_SEMANTIC_EVIDENCE??join(stack.runDir,'semantic')
  await mkdir(evidence,{recursive:true})
  const open=async(actor,width=1440,roomCode=room.room_code)=>{
    const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},reducedMotion:'reduce'}),p=await ctx.newPage(),frames=[],requests=[],responses=[],responseMeta=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push({url:r.url(),method:r.method(),body:r.postData(),headers:r.headers()}))
    p.on('response',r=>{if((r.url().includes('/assistance/v1/')||r.url().endsWith('/v1/interpret'))&&r.request().method()==='POST')void r.json().then(v=>{responses.push(v);responseMeta.push({path:new URL(r.url()).pathname.split('/').at(-1),status:r.status(),code:v.detail?.code??v.error??null,outcome:v.outcome?.status??v.proposal?.disposition??null,input_revision:v.input_revision??null})}).catch(()=>{})})
    await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+roomCode)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'room joined')
    return {p,ctx,requests,responses,responseMeta}
  }
  const peer=await open(student),graphs=peer.p.locator('article[data-graph-view]'),equations=peer.p.locator('.equation-card')
  for(const mode of enabled?['hosted','same_host','device']:['disabled']){
    const host=await open(owner,mode==='device'?390:1440),p=host.p
    await btn(p,'AI tools').click()
    const panel=p.getByRole('dialog',{name:'Private math assistance'});await panel.waitFor()
    check(mode+' teacher-only toolbar',await btn(peer.p,'AI tools').count()===0)
    if(!enabled){check('default-off semantic action absent and no semantic traffic',await btn(panel,'Interpret word problem').count()===0&&host.requests.every(r=>!r.url.endsWith('_word_problem')&&!r.url.endsWith('/v1/interpret')));await host.ctx.close();continue}
    await p.getByRole('tab',{name:'AI settings'}).click()
    const settings=p.getByRole('region',{name:'AI settings'})
    await settings.getByLabel('Preferred provider mode').selectOption(mode==='device'?'local':mode)
    if(mode==='hosted')await settings.getByLabel('Approved hosted profile').selectOption('fixture_reader')
    if(mode==='same_host'){await btn(settings,'Check server models').click();await settings.getByLabel('Approved server local model').selectOption('fixture_local')}
    if(mode==='device'){await settings.getByLabel('Local pairing code').fill('a'.repeat(43));await btn(settings,'Pair local companion').click();await settings.getByLabel('Installed local model').selectOption('fixture:1b')}
    await settings.getByLabel('Word problem interpretation preference').selectOption('ask')
    const traffic=()=>host.requests.filter(r=>r.url.endsWith('_word_problem')||r.url==='http://127.0.0.1:17643/v1/interpret')
    check(mode+' mode/model preference alone does not send question',traffic().length===0)
    await p.getByRole('tab',{name:'Tools',exact:true}).click()
    await btn(panel,'Interpret word problem').click()
    const rawSection=panel.getByRole('region',{name:'Word problem interpretation'})
    await rawSection.getByLabel('Question text').fill('Graph x=y^3 on [-2,2].')
    check(mode+' alternative x=f(y) graph explicitly directs manual native axes without provider transfer',await rawSection.getByText(/x as a function of y/).count()===1&&await btn(rawSection,'Enter formula manually').isEnabled()&&await btn(rawSection,'Interpret question').count()===0&&traffic().length===0)
    await rawSection.getByLabel('Question text').fill('Graph z=x^2+y^2 on x in [-2,2].')
    check(mode+' 3D surface keeps x,y and explicit rectangle, no invented range or transfer',await rawSection.getByText(/both interval bounds in a rectangular domain/).count()===1&&await btn(rawSection,'Enter formula manually').isEnabled()&&await btn(rawSection,'Interpret question').count()===0&&traffic().length===0)
    await btn(rawSection,'Enter formula manually').click()
    check(mode+' native-axis manual editor retains verbatim full source and no inferred axis/domain or request',await panel.getByLabel('Private formula').inputValue()==='Graph z=x^2+y^2 on x in [-2,2].'&&await panel.getByLabel('Variables').inputValue()===''&&await panel.getByLabel('Real domain').inputValue()==='unspecified'&&traffic().length===0&&host.requests.every(r=>!r.url.endsWith('/assistance/v1/interpret')))
    await btn(panel,'Interpret word problem').click();await rawSection.getByLabel('Question text').fill('2x+3=7')
    check(mode+' explicit raw notation bypasses provider controls, including implicit multiplication',await btn(rawSection,'Use exact maths tools').isEnabled()&&await btn(rawSection,'Interpret question').count()===0&&traffic().length===0)
    await btn(rawSection,'Use exact maths tools').click()
    check(mode+' raw notation remains unmodified editable input, no domain or calculation inferred',await panel.getByLabel('Private formula').inputValue()==='2x+3=7'&&await panel.getByLabel('Variables').inputValue()===''&&await panel.getByLabel('Real domain').inputValue()==='unspecified'&&await panel.getByRole('region',{name:'Final answer'}).count()===0&&traffic().length===0&&host.requests.every(r=>!r.url.endsWith('/assistance/v1/interpret')))
    if(mode==='device'){
      await btn(panel,'Use a private local image').click()
      const imageSwitch=panel.getByRole('region',{name:'Confirm tool switch'});await imageSwitch.waitFor()
      check('real device typed draft remains intact with no reader traffic before explicit image switch',await panel.getByLabel('Private formula').inputValue()==='2x+3=7'&&traffic().length===0&&host.requests.every(r=>!r.url.endsWith('/assistance/v1/interpret')))
      await btn(imageSwitch,'Switch and start new draft').click()
      const visual=panel.getByRole('region',{name:'Private visual source editor'})
      const data=await p.evaluate(t=>{const c=document.createElement('canvas');c.width=600;c.height=110;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,600,110);x.fillStyle='#111';x.font='18px sans-serif';x.fillText(t,12,50);return c.toDataURL('image/png').split(',')[1]},text)
      await visual.getByLabel('Choose private image').setInputFiles({name:'synthetic-word-problem.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')})
      await visual.locator('[data-private-crop-canvas]').waitFor()
      await visual.getByRole('checkbox',{name:/Keep this crop/}).check();await btn(visual,'Confirm crop and review reading').click()
      await visual.getByLabel('Editable visual reading').fill(text)
      check('image question cannot enter interpretation before teacher compares crop',await btn(visual,'Interpret reviewed question').isDisabled())
      await visual.getByRole('checkbox',{name:/compared the crop/}).check();await btn(visual,'Interpret reviewed question').click()
      check('reviewed prose survives only as text, crop gone, no send',await p.locator('[data-private-crop-canvas]').count()===0&&traffic().length===0)
    }else{
      await btn(panel,'Interpret word problem').click()
      await panel.getByLabel('Question text').fill(text)
    }
    const section=panel.getByRole('region',{name:'Word problem interpretation'});await section.waitFor()
    const input=section.getByLabel('Question text'),consent=section.getByRole('checkbox',{name:/I approve sending/})
    check(mode+' exact determined source retains local-first check, no provider controls, consent or traffic',await input.inputValue()===text&&await btn(section,'Check reading').isEnabled()&&await btn(section,'Interpret question').count()===0&&await consent.count()===0&&traffic().length===0)
    await input.fill(unresolvedText)
    check(mode+' genuinely unresolved source requires explicit transfer consent',await btn(section,'Interpret question').isDisabled()&&traffic().length===0)
    await consent.check();await input.fill(unresolvedText+' ');check(mode+' editing invalidates consent',await btn(section,'Interpret question').isDisabled())
    await input.fill(unresolvedText)
    if(mode==='hosted'){
      let held=false,release
      const pause=new Promise(resolve=>release=resolve)
      await p.route('**/assistance/v1/hosted_word_problem',async route=>{
        const response=await route.fetch();held=true;await pause
        try{await route.fulfill({response})}catch{/* The browser aborted the obsolete request. */}
      },{times:1})
      await consent.check();await btn(section,'Interpret question').click()
      await until(()=>held,'genuine server response held at old request')
      await input.fill('Changed question after the previous response')
      release();await sleep(150)
      check('late exact server response retired after source edit; consent resets',await section.getByRole('region',{name:'Unconfirmed word-problem reading'}).count()===0&&await btn(section,'Interpret question').isDisabled()&&traffic().length===1)
      await input.fill(unresolvedText)
    }
    await consent.check();await btn(section,'Interpret question').click()
    const model=section.getByRole('region',{name:'Unconfirmed word-problem reading'})
    try{await model.waitFor()}catch(error){
      const actual={mode,panel:await section.innerText(),requests:traffic().map(r=>({url:r.url,schema_version:JSON.parse(r.body??'{}').schema_version})),responses:host.responseMeta}
      await writeFile(join(evidence,mode+'-reader-red.json'),JSON.stringify(actual,null,2));await p.screenshot({path:join(evidence,mode+'-reader-red.png')});console.log('ACTUAL_READER_RED',JSON.stringify(actual));throw error
    }
    check(mode+' bounded text-only packet and honest unresolved refusal, no exact request or unsafe editing',traffic().length===(mode==='hosted'?2:1)&&JSON.parse(traffic().at(-1).body).text===unresolvedText&&!traffic()[0].body.includes(owner.access_token)&&!traffic()[0].body.includes('image_base64')&&await btn(model,'Edit in exact maths tools').count()===0&&await btn(model,'Enter formula manually').isEnabled()&&host.requests.every(r=>!r.url.endsWith('/assistance/v1/interpret')))
    if(mode==='hosted'){
      const packet=JSON.parse(traffic().at(-1).body)
      const viewer=await p.request.post(traffic().at(-1).url,{data:packet,headers:{Authorization:'Bearer '+student.access_token}})
      const outside=await p.request.post(traffic().at(-1).url,{data:packet})
      check('actual viewer and anonymous raw requests cannot reuse teacher reader admission',viewer.status()===403&&outside.status()===401)
    }
    const priorTraffic=traffic().length
    await input.fill(text);await btn(section,'Check reading').click()
    const result=section.getByRole('region',{name:'Private built-in reading comparison'});await result.waitFor()
    check(mode+' original, exact relation, ordered source roles, domain and units visible before comparison',await result.getByText('Original question',{exact:true}).count()===1&&await result.getByText(text,{exact:true}).count()>=1&&await result.getByText('Original quantities and roles',{exact:true}).count()===1&&await result.getByText('2*x+3=7',{exact:true}).count()===1&&await result.getByText('Domain: Real numbers',{exact:true}).count()===1&&await result.getByText('Units: None inferred',{exact:true}).count()===1&&await btn(result,'Edit in exact maths tools').isDisabled()&&traffic().length===priorTraffic)
    check(mode+' prose wraps within the narrow inspector with readable font and review focus',await input.evaluate(e=>{const css=getComputedStyle(e);return e.scrollWidth<=e.clientWidth+2&&parseFloat(css.fontSize)>=14&&css.whiteSpace==='pre-wrap'})&&await result.evaluate(e=>document.activeElement===e))
    await p.screenshot({path:join(evidence,mode+'-unconfirmed.png')})
    if(mode==='device'){
      await result.getByRole('checkbox',{name:/I reviewed the proposed/}).check()
      check('teacher confirmation is only current input revision',await btn(result,'Edit in exact maths tools').isEnabled())
      await input.fill(text+' changed')
      check('editing confirmed question retires entire review and confirmation, no exact request or transfer',await result.count()===0&&host.requests.every(r=>!r.url.endsWith('/assistance/v1/interpret'))&&traffic().length===priorTraffic)
      await input.fill(text);await btn(section,'Check reading').click();await result.waitFor()
      check('fresh built-in comparison requires explicit confirmation, old confirmation not reused',await btn(result,'Edit in exact maths tools').isDisabled()&&traffic().length===priorTraffic)
    }
    await result.getByRole('checkbox',{name:/I reviewed the proposed/}).check();await btn(result,'Edit in exact maths tools').click()
    const lineage=panel.locator('details[aria-label="Private question interpretation provenance"]')
    await lineage.locator('summary').click()
    check(mode+' private source kind, version-bound reader and teacher-reviewed original survive only in current tab',await lineage.getByText(mode==='device'?'Teacher-reviewed image text':'Typed question',{exact:true}).count()===1&&await lineage.getByText(text,{exact:true}).count()===1&&await lineage.getByText('Reader version binding',{exact:true}).count()===1&&await lineage.getByText('Built-in deterministic reader',{exact:true}).count()===1&&traffic().length===priorTraffic&&await lineage.getByText('Not independently checked yet',{exact:true}).count()===1&&!(await peer.p.locator('body').innerText()).includes(text))
    check(mode+' explicit editable formula and domain; no solve or graph yet',await panel.getByLabel('Private formula').inputValue()==='2*x+3=7'&&await panel.getByLabel('Real domain').inputValue()==='reals'&&await panel.getByRole('region',{name:'Final answer'}).count()===0)
    await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    const oldGraphs=await graphs.count(),oldEquations=await equations.count()
    await btn(panel,'Solve & graph').click();await panel.getByRole('region',{name:'Final answer'}).waitFor();await panel.locator('[data-private-preview]').waitFor()
    check(mode+' actual independently checked root 2 and native graph preview, peer unchanged',await panel.locator('.assist-final').textContent()==='2'&&await graphs.count()===oldGraphs&&await equations.count()===oldEquations)
    check(mode+' current private provenance includes actual checker version, never interpreted-context certification',await lineage.getByText(/inkplot-.*v[0-9]/).count()>=1&&await lineage.getByText(/not the original real-world context/).count()===1&&host.requests.filter(r=>r.url.endsWith('/assistance/v1/interpret')||r.url.endsWith('/assistance/v1/verify')).every(r=>!r.body?.includes(text)&&!r.body?.includes('readerKey')))

    if(mode==='hosted'){
      const share=panel.getByRole('region',{name:'Share checked content'}),preview=share.getByRole('region',{name:'Exact public preview'}),progress=share.getByRole('status',{name:'Guided solution progress'})
      await btn(share,'Review graph + checked answer').click();await btn(preview,'Confirm Add graph').waitFor()
      check('unconfirmed placement adds nothing',await graphs.count()===oldGraphs&&await equations.count()===oldEquations)
      await btn(preview,'Confirm Add graph').click();await btn(preview,'Confirm Add answer').waitFor()
      await until(async()=>await graphs.count()===oldGraphs+1,'native graph reaches peer')
      const graph=host.responses.findLast(r=>r.projection==='graph'&&r.items),answer=host.responses.findLast(r=>r.projection==='answer'&&r.items)
      const g=JSON.parse(graph.items[0].payload),a=JSON.parse(answer.items[0].payload)
      check('answer correctly anchored below confirmed graph, not yet shared',a.x===g.placement.x&&a.y>=g.placement.y+g.placement.height+32&&await equations.count()===oldEquations)
      await btn(preview,'Confirm Add answer').click();await progress.getByText('Graph and answer both acknowledged live').waitFor()
      await until(async()=>await equations.count()===oldEquations+1,'native answer reaches peer')
      check('ordinary one-layer graph and answer confirmed separately',await graphs.count()===oldGraphs+1&&await equations.count()===oldEquations+1)

      // P11: changing classrooms does NOT replenish this teacher's rate bucket.
      // The original owner already issued the held/retired and successful hosted
      // requests. Prove actual rejection from a different room before starting
      // genuinely independent synthetic-account mathematics cases.
      const throttledRoom=await post('/rooms',owner.access_token,{name:'Disposable same-owner cross-room rate',subject:'Mathematics'})
      const blocked=await open(owner,1440,throttledRoom.room_code),bp=blocked.p;await btn(bp,'AI tools').click();const bpanel=bp.getByRole('dialog',{name:'Private math assistance'});await bpanel.waitFor()
      await bp.getByRole('tab',{name:'AI settings'}).click();const bsettings=bp.getByRole('region',{name:'AI settings'})
      await bsettings.getByLabel('Preferred provider mode').selectOption('hosted');await bsettings.getByLabel('Approved hosted profile').selectOption('fixture_reader');await bsettings.getByLabel('Word problem interpretation preference').selectOption('ask')
      await bp.getByRole('tab',{name:'Tools',exact:true}).click();await btn(bpanel,'Interpret word problem').click()
      const bsection=bpanel.getByRole('region',{name:'Word problem interpretation'}),bconsent=bsection.getByRole('checkbox',{name:/I approve sending/});await bsection.getByLabel('Question text').fill(unresolvedText);await bconsent.check()
      const refusal=bp.waitForResponse(r=>r.url().endsWith('/hosted_word_problem'))
      await btn(bsection,'Interpret question').click();const denied=await refusal;const detail=await denied.json()
      await until(async()=>await btn(bsection,'Interpret question').isDisabled()&&!(await bconsent.isChecked()),'same-owner rate failure clears consent')
      check('same owner opening another classroom does not reset hosted quota; exact429, no proposal/ordinary write or exact request',denied.status()===429&&detail.detail?.code==='ASSISTANCE_BUSY'&&!Object.hasOwn(detail,'proposal')&&await bsection.getByRole('region',{name:'Unconfirmed word-problem reading'}).count()===0&&blocked.requests.filter(r=>r.url.endsWith('/hosted_word_problem')).length===1&&blocked.requests.every(r=>!r.url.endsWith('/assistance/v1/interpret'))&&await bp.locator('article[data-graph-view],.equation-card').count()===0)
      await blocked.ctx.close()
    }
    if(mode!=='hosted'){
      // The same hosted-independent verifier also checks the actual synthetic
      // server-local reader and actual paired standalone companion responses.
      // Keep their real admission policy (device-local minimum interval).
      const oldTraffic=traffic().length,oldExact=host.requests.filter(r=>r.url.endsWith('/assistance/v1/interpret')).length
      await btn(panel,'Interpret word problem').click()
      const switchDecision=panel.getByRole('region',{name:'Confirm tool switch'});await switchDecision.waitFor()
      check(mode+' exact checked result retained with no reader, exact or ordinary placement traffic before explicit switch',await panel.locator('.assist-final').textContent()==='2'&&traffic().length===oldTraffic&&host.requests.filter(r=>r.url.endsWith('/assistance/v1/interpret')).length===oldExact&&await graphs.count()===oldGraphs&&await equations.count()===oldEquations)
      await btn(switchDecision,'Switch and start new draft').click()
      const rejected=panel.getByRole('region',{name:'Word problem interpretation'})
      await rejected.getByLabel('Question text').fill(wrongText);await btn(rejected,'Check reading').click()
      const signed=rejected.getByRole('region',{name:'Private built-in reading comparison'});await signed.waitFor()
      check(mode+' original explicit positive sign is preserved locally, no model transfer',await signed.getByText('2*x+3=11',{exact:true}).count()===1&&traffic().length===oldTraffic)
      await rejected.getByLabel('Question text').fill(unresolvedWrong);await rejected.getByRole('checkbox',{name:/I approve sending/}).check()
      if(mode==='device')await sleep(2100)
      await btn(rejected,'Interpret question').click();const refusal=rejected.getByRole('region',{name:'Unconfirmed word-problem reading'});await refusal.waitFor()
      check(mode+' actual adapter refuses sign-changed proposal with same magnitudes, no exact or public action',traffic().length===oldTraffic+1&&await btn(refusal,'Edit in exact maths tools').count()===0&&host.requests.filter(r=>r.url.endsWith('/assistance/v1/interpret')).length===oldExact&&await graphs.count()===oldGraphs&&await equations.count()===oldEquations&&!(await refusal.innerText()).includes('2*x-3=11'))
    }
    const persisted=await p.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}))
    check(mode+' original prose not persisted and participant receives no private question',!persisted.includes(text)&&!(await peer.p.locator('body').innerText()).includes(text))
    await host.ctx.close()
  }
  if(enabled){
    // Independent mathematical acceptance scenarios use a separate explicitly
    // authenticated synthetic owner, never a reset or bypass of the same account.
    const scopeOwner=await post('/auth/register',undefined,{name:'Synthetic strict-domain teacher',email:'semantic-domain@example.com',password:'Synthetic-Semantic-Only-42!'})
    const another=await post('/rooms',scopeOwner.access_token,{name:'Disposable strict semantic constraint',subject:'Mathematics'})
    const a=await open(scopeOwner,1440,another.room_code),p=a.p;await btn(p,'AI tools').click()
    const panel=p.getByRole('dialog',{name:'Private math assistance'});await panel.waitFor()
    await p.getByRole('tab',{name:'AI settings'}).click();const settings=p.getByRole('region',{name:'AI settings'})
    await settings.getByLabel('Preferred provider mode').selectOption('hosted');await settings.getByLabel('Approved hosted profile').selectOption('fixture_reader')
    await settings.getByLabel('Word problem interpretation preference').selectOption('ask');await p.getByRole('tab',{name:'Tools',exact:true}).click();await btn(panel,'Interpret word problem').click()
    const section=panel.getByRole('region',{name:'Word problem interpretation'}),refused=section.getByRole('region',{name:'Unconfirmed word-problem reading'}),result=section.getByRole('region',{name:'Private built-in reading comparison'})
    const consent=section.getByRole('checkbox',{name:/I approve sending/})
    await section.getByLabel('Question text').fill(unresolvedWrong);await consent.check();await btn(section,'Interpret question').click();await refused.waitFor()
    check('actual hosted adapter refuses sign-changed proposal with same magnitudes and no exact/public action',await btn(refused,'Edit in exact maths tools').count()===0&&!(await refused.innerText()).includes('2*x-3=11')&&a.requests.every(r=>!r.url.endsWith('/assistance/v1/interpret')))
    await section.getByLabel('Question text').fill(boundText)
    check('changed determined source immediately clears refusal and consent',await refused.count()===0&&await consent.count()===0&&await btn(section,'Interpret question').count()===0)
    await btn(section,'Check reading').click();await result.waitFor()
    check('actual locally checked strict-domain proposal preserves 2*x=8 and x<3 without moving bound into equation or new transfer',await result.getByText('2*x=8',{exact:true}).count()>=1&&await result.getByText('Domain: < 3',{exact:true}).count()===1&&await btn(result,'Edit in exact maths tools').isDisabled()&&a.requests.filter(r=>r.url.endsWith('_word_problem')).length===1)
    await result.getByRole('checkbox',{name:/I reviewed the proposed/}).check();await btn(result,'Edit in exact maths tools').click()
    check('strict bound enters new explicitly reviewed math revision only, no calculation',await panel.getByLabel('Private formula').inputValue()==='2*x=8'&&await panel.getByLabel('Real domain').inputValue()==='halfline'&&await panel.getByRole('region',{name:'Final answer'}).count()===0)
    await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    await btn(panel,'Edit / back').click();await panel.getByLabel('Variables').fill('y')
    check('edited variable retires prior independent reading, cannot reuse confirmation',await panel.getByRole('region',{name:'Proposed interpretation'}).count()===0&&await panel.getByRole('region',{name:'Final answer'}).count()===0&&await panel.getByLabel('Private formula').inputValue()==='2*x=8'&&await panel.getByLabel('Variables').inputValue()==='y')
    await panel.getByLabel('Variables').fill('x');const correctedAt=a.requests.length;await btn(panel,'Review interpretation').click()
    try{await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()}catch(error){
      console.log('REVIEW_ACTUAL_REVISION_RED',JSON.stringify({panel:await panel.innerText(),formula:await panel.getByLabel('Private formula').inputValue(),variables:await panel.getByLabel('Variables').inputValue(),domain:await panel.getByLabel('Real domain').inputValue(),bound:await panel.getByLabel('Bound',{exact:true}).inputValue(),requests:a.requests.slice(correctedAt).filter(r=>r.url.includes('/assistance/v1/')).map(r=>({path:new URL(r.url).pathname.split('/').at(-1),kind:JSON.parse(r.body??'{}').kind,input_revision:JSON.parse(r.body??'{}').input_revision})),responses:a.responseMeta.slice(-16)}));await p.screenshot({path:join(evidence,'actual-revision-red.png')});throw error
    }
    check('restored original variable still proposes exact strict x<3',await panel.getByRole('region',{name:'Proposed interpretation'}).getByText('x < 3',{exact:true}).count()===1)
    await btn(panel,'Edit / back').click();await panel.getByLabel('Bound',{exact:true}).fill('5')
    check('edited domain bound retires current reading, no stale exact answer',await panel.getByRole('region',{name:'Proposed interpretation'}).count()===0&&await panel.getByRole('region',{name:'Final answer'}).count()===0&&await panel.getByLabel('Private formula').inputValue()==='2*x=8'&&await panel.getByLabel('Bound',{exact:true}).inputValue()==='5')
    const currentLineage=panel.locator('details[aria-label="Private question interpretation provenance"]');assert(await currentLineage.count()===1)
    await currentLineage.evaluate(e=>e.open=true)
    check('corrected bound is private historical extraction plus explicitly edited current input, not a certified context',await currentLineage.getByText(/Teacher edited the extraction or its constraints/).count()===1&&await currentLineage.getByText(boundText,{exact:true}).count()===1&&await currentLineage.getByText('Not independently checked yet',{exact:true}).count()===1)

    await panel.getByLabel('Bound',{exact:true}).fill('3');await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    check('restored original bound proposes exact x<3, not previously edited bound',await panel.getByRole('region',{name:'Proposed interpretation'}).getByText('x < 3',{exact:true}).count()===1)
    await btn(panel,'Solve').click();await panel.getByRole('region',{name:'Final answer'}).waitFor()
    const actualVerify=JSON.parse(a.requests.findLast(r=>r.url.endsWith('/assistance/v1/verify')).body)
    await until(()=>a.responses.some(r=>r.input_revision===actualVerify.input_revision&&r.outcome?.status==='exact_checked'),'actual matched final strict checked receipt')
    const actualChecked=a.responses.findLast(r=>r.input_revision===actualVerify.input_revision&&r.outcome?.status==='exact_checked')
    const strictDomain=d=>d?.kind==='halfline'&&d.variable==='x'&&d.side==='upper'&&d.bound==='3'&&d.closed===false
    const strictActual=await panel.locator('.assist-final').textContent()
    const strictTrace={visible:strictActual,requests:a.requests.filter(r=>r.url.includes('/assistance/v1/')&&['interpret','verify','recheck'].includes(new URL(r.url).pathname.split('/').at(-1))).map(r=>{const b=JSON.parse(r.body);return{kind:b.kind,variables:b.variables,domain:b.domain,text:b.source?.text,input_revision:b.input_revision}}),responses:a.responses.filter(b=>b.outcome?.status==='reading_ready'||b.outcome?.status==='exact_checked').map(b=>({input_revision:b.input_revision,outcome:b.outcome.status,reading:b.outcome.reading?.domain,claims:b.outcome.claims?.map(c=>({kind:c.kind,set_kind:c.set_kind,roots:c.roots,value:c.value}))}))}
    console.log('STRICT_DOMAIN_ACTUAL',JSON.stringify(strictTrace));if(strictActual!=='No real solutions')await p.screenshot({path:join(evidence,'actual-strict-result-red.png')})
    check('independent checked exact solver correctly refuses real root outside strict bound',strictActual==='No real solutions'&&actualVerify.source.text==='2*x=8'&&actualVerify.variables.join(',')==='x'&&strictDomain(actualVerify.domain)&&actualChecked.input_revision===actualVerify.input_revision&&strictDomain(actualChecked.outcome.reading.domain)&&actualChecked.outcome.claims.length===1&&actualChecked.outcome.claims[0].kind==='exact_set'&&actualChecked.outcome.claims[0].set_kind==='empty'&&actualChecked.outcome.claims[0].roots.length===0)
    await a.ctx.close()
    // Another independent synthetic teacher and explicit reader change: one
    // normal admission, no new request after retiring the approved reader.
    const retiringOwner=await post('/auth/register',undefined,{name:'Synthetic reader-retirement teacher',email:'semantic-retirement@example.com',password:'Synthetic-Semantic-Only-42!'})
    const readerRoom=await post('/rooms',retiringOwner.access_token,{name:'Disposable semantic reader retirement',subject:'Mathematics'})
    const r=await open(retiringOwner,1440,readerRoom.room_code),rp=r.p;await btn(rp,'AI tools').click();const rpanel=rp.getByRole('dialog',{name:'Private math assistance'});await rpanel.waitFor()
    await rp.getByRole('tab',{name:'AI settings'}).click();const rsettings=rp.getByRole('region',{name:'AI settings'})
    await rsettings.getByLabel('Preferred provider mode').selectOption('hosted');await rsettings.getByLabel('Approved hosted profile').selectOption('fixture_reader');await rsettings.getByLabel('Word problem interpretation preference').selectOption('ask')
    await rp.getByRole('tab',{name:'Tools',exact:true}).click();await btn(rpanel,'Interpret word problem').click()
    const rsection=rpanel.getByRole('region',{name:'Word problem interpretation'}),rresult=rsection.getByRole('region',{name:'Unconfirmed word-problem reading'})
    await rsection.getByLabel('Question text').fill(unresolvedText);await rsection.getByRole('checkbox',{name:/I approve sending/}).check();await btn(rsection,'Interpret question').click();await rresult.waitFor()
    assert(await btn(rresult,'Edit in exact maths tools').count()===0)
    await rp.getByRole('tab',{name:'AI settings'}).click();await rsettings.getByLabel('Preferred provider mode').selectOption('disabled');await rp.getByRole('tab',{name:'Tools',exact:true}).click()
    check('changing approved reader retires unresolved response, keeps original question locally, and sends nothing further',await rresult.count()===0&&await rsection.getByLabel('Question text').inputValue()===unresolvedText&&await btn(rsection,'Interpret question').count()===0&&r.requests.filter(x=>x.url.endsWith('_word_problem')).length===1&&r.requests.every(x=>!x.url.endsWith('/assistance/v1/interpret')))
    await rp.getByRole('tab',{name:'AI settings'}).click();await rsettings.getByLabel('Preferred provider mode').selectOption('hosted');await rsettings.getByLabel('Approved hosted profile').selectOption('fixture_reader');await rsettings.getByLabel('Word problem interpretation preference').selectOption('ask');await rp.getByRole('tab',{name:'Tools',exact:true}).click()
    let held=false,release
    const pause=new Promise(resolve=>release=resolve)
    await rp.route('**/assistance/v1/hosted_word_problem',async route=>{
      const response=await route.fetch();held=true;await pause
      try{await route.fulfill({response})}catch{/* The explicitly cancelled request is obsolete. */}
    },{times:1})
    await rsection.getByRole('checkbox',{name:/I approve sending/}).check();await btn(rsection,'Interpret question').click();await until(()=>held,'actual retiring reader response held')
    await btn(rsection,'Cancel interpretation').click();release();await sleep(150)
    check('explicit cancel retires admitted reader response and consent without extra transfer or exact action',await rresult.count()===0&&await btn(rsection,'Interpret question').isDisabled()&&r.requests.filter(x=>x.url.endsWith('_word_problem')).length===2&&r.requests.every(x=>!x.url.endsWith('/assistance/v1/interpret')))
    await rsection.getByLabel('Question text').fill(text);await btn(rsection,'Check reading').click()
    const builtIn=rsection.getByRole('region',{name:'Private built-in reading comparison'});await builtIn.waitFor()
    await builtIn.getByRole('checkbox',{name:/I reviewed the proposed/}).check();await btn(builtIn,'Edit in exact maths tools').click()
    const rlineage=rpanel.locator('details[aria-label="Private question interpretation provenance"]');assert(await rlineage.count()===1)
    await rp.getByRole('tab',{name:'AI settings'}).click();await rsettings.getByLabel('Preferred provider mode').selectOption('disabled');await rp.getByRole('tab',{name:'Tools',exact:true}).click()
    check('external reader switch cannot retire independent built-in lineage or editable typed copy, no extra transfer or exact request',await rlineage.count()===1&&await rpanel.getByLabel('Private formula').inputValue()==='2*x+3=7'&&r.requests.filter(x=>x.url.endsWith('_word_problem')).length===2&&r.requests.every(x=>!x.url.endsWith('/assistance/v1/interpret')))
    await r.ctx.close()
  }
  if(enabled&&nativeProtocol){
    const wire=(await readFile(join(stack.runDir,'native-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse)
    await writeFile(join(evidence,'native-wire.json'),JSON.stringify(wire,null,2))
    check('actual synthetic native wire: five admitted requests, one count and one completion each, no local or denied dispatch',wire.length===10&&wire.every((v,i)=>v.protocol===nativeProtocol&&v.phase===(i%2?'complete':'count')&&(i%2===0||wire[i-1].source===v.source))&&wire.filter(v=>v.phase==='complete'&&v.source==='unresolved').length===4&&wire.filter(v=>v.phase==='complete'&&v.source==='sign-uncertain').length===1)
  }
  check('no uncaught JavaScript page errors',errors.length===0)
  await writeFile(join(evidence,'results.json'),JSON.stringify({checks,errors},null,2));console.log(checks.length+' checks PASS')
}finally{clearTimeout(timeout);companion?.kill('SIGTERM');await browser?.close();await stack.stop()}
