/** S11 actual owner/private practice, read-only finished lesson and teacher PDF.
 * Synthetic local room only, no external model or provider. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.INKPLOT_S11_ENGINE??'chromium',mode=process.env.INKPLOT_S11_FRONTEND??'dev',enabled=process.env.INKPLOT_S11_DISABLED!=='1'
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const watchdog=setTimeout(async()=>{console.error('S11 watchdog');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
const check=(label,ok,details={})=>{console.log(ok?'PASS':'FAIL',label,JSON.stringify(details));assert(ok,label);checks.push(label)}
const until=async(fn,label,ms=20000)=>{const end=performance.now()+ms;while(performance.now()<end){const value=await fn();if(value)return value;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true}),dlg=p=>p.getByRole('dialog',{name:'Similar practice questions'}),card=(p,i)=>dlg(p).getByRole('article',{name:`Practice question ${i}`})
const title='Disposable S11 practice classroom',source='x+4=0',privateSource='x+101=0'
try{
 const env=stack.backendEnv.bind(stack)
 stack.backendEnv=()=>({...env(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'1',ASSISTANCE_PRACTICE:enabled?'1':'0'})
 await stack.start({frontendMode:mode})
 browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const evidence=process.env.INKPLOT_S11_EVIDENCE??join(stack.runDir,'s11');await mkdir(evidence,{recursive:true})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticS11-42!Only'})
 const owner=await user('Synthetic practice teacher','s11owner@example.com'),guest=await user('Synthetic practice writer','s11writer@example.com')
 const room=await post('/rooms',owner.access_token,{name:title,subject:'Mathematics'})
 const inv=await post('/rooms/'+room.id+'/invitations',owner.access_token);await post('/rooms/join',guest.access_token,{token:inv.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
 await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true,can_highlight:true}})
 const hc=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true}),pc=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'})
 const open=async(ctx,actor)=>{
  const p=await ctx.newPage(),frames=[],sent=[],requests=[],responses=[],endResponses=[];p.setDefaultTimeout(15000)
  p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>{ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)});ws.on('framesent',({payload})=>{if(typeof payload==='string')sent.push(payload)})})
  p.on('request',r=>requests.push({url:new URL(r.url()).pathname,method:r.method(),body:r.postData()}));p.on('response',r=>{if(r.request().method()==='POST'&&r.url().endsWith('/assistance/v1/practice'))void r.json().then(x=>responses.push(x)).catch(()=>{});if(r.url().includes('/end/')||r.url().endsWith('/lesson')&&r.request().method()==='PUT')void r.json().then(x=>endResponses.push({path:new URL(r.url()).pathname,status:r.status(),detail:x.detail??null,revision:x.revision??null,roomStatus:x.status??null})).catch(()=>{})})
  await p.addInitScript(t=>{localStorage.setItem('math-classroom-auth-token-v1',t);localStorage.setItem('math-classroom-theme-v1','light')},actor.access_token)
  await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(s=>JSON.parse(s).payload?.joinReady),'actual room joined');await p.locator('canvas.excalidraw__canvas.interactive').waitFor();return {p,frames,sent,requests,responses,endResponses}
 }
 const host=await open(hc,owner),peer=await open(pc,guest),second=await open(hc,owner),p=host.p
 const openPractice=async(page)=>{await btn(page,'Board menu').click();await btn(page,'Similar practice questions…').click();await dlg(page).waitFor();await until(()=>dlg(page).getByText('Opening private practice…',{exact:true}).count().then(n=>n===0),'practice ready')}
 await btn(peer.p,'Board menu').click();check('admitted writer has no private practice action or discovery',await btn(peer.p,'Similar practice questions…').count()===0&&peer.requests.every(r=>!r.url.includes('practice')));await peer.p.keyboard.press('Escape')
 if(!enabled){
  await until(()=>host.requests.some(r=>r.url.endsWith('/assistance/v1/practice')),'actual disabled discovery');await btn(p,'Board menu').click();check('server-disabled practice does not render a dead action',await btn(p,'Similar practice questions…').count()===0)
 }else{
  await btn(p,'Insert equation').click();const ed=p.locator('dialog.equation-editor-dialog[open]');await ed.locator('#equation-raw-latex').fill(source);await btn(ed,'Add to Board').click();await peer.p.locator('.equation-card').first().waitFor();await p.locator('.equation-card').first().waitFor()
  const lesson=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token})
  const baseline=await until(async()=>{try{const l=await lesson();return l.equations?.some(e=>e.latex===source)&&l}catch{return false}},'ordinary selected equation durably saved',70000)
  await p.bringToFront();await p.locator('.equation-card').first().click();await openPractice(p)
  check('selected ordinary equation reaches explicit private editable source review',await dlg(p).getByLabel('Reviewed formula 1').inputValue()===source&&await dlg(p).getByText('Selected live object',{exact:true}).count()===1)
  const library=dlg(p).locator('.practice-library'),savedRequests=host.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/assistance/v1/practice')).length
  await library.locator('summary').click()
  await library.getByLabel('Search maths topics').fill('integrals')
  check('reference-only integration topic has bibliography but no generate mapping',await library.getByText(/Reference only — generation not implemented/).count()>0&&await library.getByRole('button',{name:/Choose Integrals/}).count()===0&&await library.getByRole('region',{name:'Reference bibliography'}).count()===1)
  await library.getByLabel('Search maths topics').fill('chain rule')
  await btn(library,'Choose Derivatives: supported chain rule').click()
  check('supported chain-rule topic selects real derivative family and Challenge difficulty',await dlg(p).getByLabel('Difficulty').inputValue()==='Challenge'&&await dlg(p).getByRole('checkbox',{name:'Derivatives',exact:true}).isChecked()&&!await dlg(p).getByRole('checkbox',{name:'Linear equations',exact:true}).isChecked())
  await library.getByLabel('Search maths topics').fill('one-step linear')
  await btn(library,'Choose One-step linear equations').click()
  check('topic selection configures original generator, retains selected example, and makes no private generation or content request',await dlg(p).getByLabel('Difficulty').inputValue()==='Easy'&&await dlg(p).getByRole('checkbox',{name:'Linear equations',exact:true}).isChecked()&&!await dlg(p).getByRole('checkbox',{name:'Derivatives',exact:true}).isChecked()&&await dlg(p).getByLabel('Reviewed formula 1').inputValue()===source&&host.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/assistance/v1/practice')).length===savedRequests)
  await library.locator('summary').click()
  await btn(dlg(p),'Add typed sample').click();await dlg(p).getByLabel('Reviewed formula 2').fill(privateSource);await dlg(p).getByLabel('Operation').nth(1).selectOption('solve')
  check('explicit source review required before generation',await btn(dlg(p),'Generate private questions').isDisabled());await dlg(p).getByRole('checkbox',{name:/reviewed the selected examples/}).check();await dlg(p).getByLabel('Seed (optional)').fill('71');await dlg(p).getByRole('checkbox',{name:/reviewed the selected examples/}).check()
  await btn(dlg(p),'Generate private questions').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
  const first=await until(()=>host.responses.findLast(r=>r.status==='ready'&&r.verified_count===5),'verified private receipt');assert(first.items.length===5)
  const starts=host.requests.filter(r=>r.url.endsWith('/assistance/v1/practice')&&r.method==='POST').map(r=>JSON.parse(r.body)).filter(r=>r.kind==='start')
  check('only explicit reviewed formulas and topic sent, no board/blob/model; all five exact keys',starts.length===1&&JSON.stringify(starts[0].examples)===JSON.stringify([{operation:'solve',expression:source},{operation:'solve',expression:privateSource}])&&first.items.every(i=>i.status==='verified'&&i.keys.length===1&&i.keys[0].checked.status==='exact_checked')&&!Object.hasOwn(starts[0],'source')&&JSON.stringify(starts[0].families)===JSON.stringify(['linear'])&&starts[0].tier==='Easy'&&!Object.hasOwn(starts[0],'book')&&!Object.hasOwn(starts[0],'topic_id'))
  await second.p.bringToFront();await openPractice(second.p);check('same-account second real tab cannot see first-tab set or private answer',await dlg(second.p).getByText('5 of 5 independently checked',{exact:true}).count()===0&&await dlg(second.p).getByText(privateSource,{exact:true}).count()===0);await btn(dlg(second.p),'Close').click()
  await p.bringToFront();await btn(card(p,1),'Lock question').click();await card(p,1).getByText(/Independently checked · Locked/).waitFor()
  await btn(card(p,2),'Regenerate one').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000});const regen=await until(()=>host.responses.findLast(r=>r.status==='ready'&&r.items?.[1].revision>first.items[1].revision),'regenerate exact response')
  check('one regeneration preserves stable order/IDs and locked item exact proof',JSON.stringify(regen.items.map(i=>i.item_id))===JSON.stringify(first.items.map(i=>i.item_id))&&JSON.stringify(regen.items[0].keys)===JSON.stringify(first.items[0].keys)&&regen.items[0].locked)
  await btn(card(p,2),'Edit').click();await card(p,2).getByLabel('Exact mathematical expression').fill('x^2=4');check('editing hides prior key and disables private export',await card(p,2).getByText('Private answer and checked steps',{exact:true}).count()===0&&await btn(dlg(p),'Export private teacher review PDF').isDisabled())
  await btn(card(p,2),'Verify edited question').click();await dlg(p).getByRole('status').filter({hasText:'4 of 5 independently checked'}).waitFor({timeout:35000});const partial=await until(()=>host.responses.findLast(r=>r.status==='partial'&&r.verified_count===4&&r.items?.[1].status==='unverified'),'terminal independently refused edit');assert.equal(partial.items[1].keys.length,0);await card(p,2).getByText('Not verified',{exact:true}).waitFor();check('unsupported edited expression invalidates key, honest partial count',await card(p,2).getByText('Not verified',{exact:true}).count()===1&&await card(p,2).getByText('Private answer and checked steps',{exact:true}).count()===0)
  await btn(card(p,2),'Retry this question').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
  await card(p,1).getByText('Private answer and checked steps',{exact:true}).click();await dlg(p).screenshot({path:join(evidence,'teacher-review.png')})
  const down=p.waitForEvent('download');await btn(dlg(p),'Export private teacher review PDF').click();const file=await down;assert.equal(file.suggestedFilename(),'InkPlot-private-practice-review.pdf');const filename=join(evidence,'private-teacher-review.pdf');await file.saveAs(filename)
  const bytes=await readFile(filename);const info=execFileSync('pdfinfo',[filename],{encoding:'utf8',timeout:15000});check('actual private teacher review PDF downloaded with non-empty pages',bytes.subarray(0,4).toString()==='%PDF'&&bytes.length>10000&&/Pages:\s+[1-9]/.test(info),{bytes:bytes.length,pages:info.match(/Pages:\s+(\d+)/)?.[1]})
  await p.setViewportSize({width:390,height:844});const dimensions=await dlg(p).evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,v:innerWidth}));check('compact mobile private modal fits screen',dimensions.width<=390&&dimensions.scroll<=dimensions.width+2,dimensions);await dlg(p).screenshot({path:join(evidence,'teacher-review-mobile.png')});await p.setViewportSize({width:1440,height:960})
  const privateIds=[first.job_id,first.start_id,starts[0].tab_scope,privateSource,...first.items.flatMap(i=>i.keys.flatMap(k=>k.checked.claims.map(c=>c.claim_id)))]
  const publicData=JSON.stringify(await lesson())+JSON.stringify(peer.frames)+JSON.stringify(peer.sent)+JSON.stringify(second.frames)+JSON.stringify(host.sent)
  check('no private source/keys/IDs in actual peer frames, ordinary durable lesson, or public board writes',privateIds.every(id=>!publicData.includes(id))&&JSON.stringify((await lesson()).equations)===JSON.stringify(baseline.equations)&&JSON.stringify((await lesson()).elements)===JSON.stringify(baseline.elements))
  await btn(dlg(p),'Close').click()
  const roomState=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:owner.access_token})
  const clickEnd=async(actor)=>{await actor.p.bringToFront();if(!await btn(actor.p,'End session').isVisible())await actor.p.getByRole('button',{name:/^People \(/}).click();await btn(actor.p,'End session').click();await btn(actor.p.getByRole('dialog',{name:'End this session?'}),'End Session').click()}
  // Two owner tabs may legitimately race for the ordinary lesson save. Select
  // the actual current saver using observed successful PUT revision, never
  // manufacture a revision, reload private state, or discard/overwrite edits.
  const currentSaved=await lesson(),actors=[host,second]
  const saver=await until(()=>actors.find(a=>a.endResponses.some(r=>r.path.endsWith('/lesson')&&r.status===200&&r.revision===currentSaved.revision)),'actual accepted ordinary saver')
  const stale=actors.find(a=>a!==saver&&a.endResponses.some(r=>r.path.endsWith('/lesson')&&r.status===409&&r.detail?.code==='STALE_LESSON'))
  if(stale){
    await clickEnd(stale)
    await stale.p.locator('.end-session-error:visible').waitFor({timeout:20000})
    const error=await stale.p.locator('.end-session-error:visible').textContent(),state=await roomState(),savedAtConflict=await lesson()
    check('ordinary stale-tab End fails closed with no confirm/save overwrite; private practice is not the cause',state.status==='ENDING'&&state.active&&error.includes('saved lesson changed')&&!stale.endResponses.some(r=>r.path.endsWith('/end/confirm')&&r.status===200)&&JSON.stringify(savedAtConflict)===JSON.stringify(currentSaved)&&!peer.frames.some(f=>JSON.parse(f).type==='MEETING_ENDED'),{staleResponses:stale.endResponses,saverResponses:saver.endResponses})
    await btn(stale.p.getByRole('dialog',{name:'End this session?'}),'Keep Open').click()
    await until(async()=>{const value=await roomState();return value.status==='ACTIVE'&&value.active},'normal Keep Open cancelled prepare')
    await until(()=>peer.frames.some(f=>JSON.parse(f).type==='MEETING_END_CANCELLED'),'peer received ordinary End cancellation')
  }else console.log('END_NO_STALE_TAB_OBSERVED',JSON.stringify(actors.map(a=>a.endResponses)))
  await clickEnd(saver)
  const terminal=await until(async()=>{const state=await roomState();const error=await saver.p.locator('.end-session-error:visible').allTextContents();if(error.length){console.log('END_VISIBLE_ERROR',JSON.stringify({state:state.status,error,responses:saver.endResponses,url:new URL(saver.p.url()).pathname}));await saver.p.screenshot({path:join(evidence,'end-error.png')});throw Error('Current ordinary saver End displayed a real error.')}return state.status==='ENDED'&&!state.active&&state},'actual terminal room state',30000).catch(async error=>{const state=await roomState();console.log('END_DIAGNOSTIC',JSON.stringify({roomStatus:state.status,active:state.active,url:new URL(saver.p.url()).pathname,dialogs:await saver.p.getByRole('dialog').allTextContents(),responses:saver.endResponses}));throw error})
  await until(()=>peer.frames.some(f=>JSON.parse(f).type==='MEETING_ENDED'),'ordinary participant End')
  await p.bringToFront();const destination=await until(async()=>new URL(p.url()).pathname==='/dashboard'?'dashboard':await p.getByRole('link',{name:'Back to Classrooms'}).isVisible()?'ended_screen':false,'normal End navigation or terminal screen')
  if(destination==='ended_screen'){await p.getByRole('link',{name:'Back to Classrooms'}).click();await p.waitForURL('**/dashboard')}
  check('ordinary End reached actual terminal room and participant event',terminal.status==='ENDED'&&!terminal.active,{destination,actualSaver:saver===host?'original':'second',responses:saver.endResponses})
  const ended=await apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:owner.access_token}),saved=await lesson();assert.equal(ended.status,'ENDED')
  await btn(p,'Saved boards').click();const savedRow=p.locator('.saved-board-row').filter({hasText:title});await btn(savedRow,'Practice questions').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:20000})
  check('same-tab live practice resumes from actual saved lesson after End without reactivation',await card(p,1).getByText(/Locked/).count()===1&&JSON.stringify(await lesson())===JSON.stringify(saved))
  await btn(dlg(p),'Discard private set').click();await btn(dlg(p),'Choose from saved board').click();await dlg(p).getByRole('region',{name:'Choose saved examples'}).waitFor();await btn(dlg(p).getByRole('region',{name:'Choose saved examples'}),source).click()
  check('explicit read-only saved source selection with exact reviewed formula',await dlg(p).getByLabel('Reviewed formula 1').inputValue()===source)
  await dlg(p).getByLabel('Difficulty').selectOption('Challenge');await dlg(p).getByRole('checkbox',{name:'Derivatives',exact:true}).check();await dlg(p).getByRole('checkbox',{name:'Quadratic equations',exact:true}).check();await dlg(p).getByLabel('Seed (optional)').fill('137');await dlg(p).getByRole('checkbox',{name:/reviewed the selected examples/}).check();await btn(dlg(p),'Generate private questions').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:40000})
  const latest=await until(()=>host.responses.findLast(r=>r.status==='ready'&&r.tier==='Challenge'),'saved exact practice response');const param=latest.items.find(i=>i.problem?.mode==='parameter')
  check('actual mixed saved practice includes exact finite parameter cases and checked discriminants, no general parameter claim',param?.keys.length===3&&param.keys.every(k=>k.discriminant!==null&&k.checked.status==='exact_checked'))
  const finalRoom=await apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:owner.access_token});check('saved generation is read-only; room stays ended and lesson identical',finalRoom.status==='ENDED'&&!finalRoom.active&&JSON.stringify(await lesson())===JSON.stringify(saved))
  const log=stack.children.findLast(x=>x.name==='backend').child.tail();check('audit logs do not contain private IDs, reviewed source, or keys',privateIds.every(id=>!log.includes(id)))
  await btn(dlg(p),'Discard private set').click();await dlg(p).getByText('Review examples (optional)',{exact:true}).waitFor()
  const corpusBrowse=dlg(p).locator('.practice-library');await corpusBrowse.locator('summary').click()
  await corpusBrowse.getByLabel('Search maths topics').fill('quadratic')
  const section=corpusBrowse.getByRole('region',{name:'Reviewed source sections'})
  await section.getByText('Quadratic roots and discriminants',{exact:true}).waitFor()
  check('reviewed textbook corpus has exact historical edition, short rule and rights evidence visible before selection',await section.getByText(/Original 1922 edition/).count()===1&&await section.getByText(/Public domain in the USA/).count()===1&&await section.getByRole('link',{name:'Rights evidence'}).getAttribute('href')==='https://www.gutenberg.org/ebooks/29785')
  await btn(section,'Use Quadratic roots and discriminants — Challenge').click()
  const selected=dlg(p).getByRole('region',{name:'Selected textbook section'});await selected.waitFor()
  check('source selection is explicit and still requires confirmation',await btn(dlg(p),'Generate private questions').isDisabled()&&await dlg(p).getByLabel('Difficulty').inputValue()==='Challenge'&&await dlg(p).getByRole('checkbox',{name:'Quadratic equations',exact:true}).isChecked())
  await dlg(p).getByLabel('Difficulty').selectOption('Standard')
  check('compatible difficulty retains explicit source selection',await selected.count()===1)
  await dlg(p).getByRole('checkbox',{name:'Linear equations',exact:true}).check()
  check('changing to an incompatible family mix clears source rather than misattributing questions',await selected.count()===0)
  await btn(section,'Use Quadratic roots and discriminants — Challenge').click();await corpusBrowse.locator('summary').click()
  await dlg(p).getByLabel('Seed (optional)').fill('137');await dlg(p).getByRole('checkbox',{name:/reviewed the selected examples/}).check()
  await btn(dlg(p),'Generate private questions').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
  const sourceJob=await until(()=>host.responses.findLast(r=>r.status==='ready'&&r.source_section_id==='dickson-1922-quadratic'),'source-guided independently checked receipt')
  const sourceStart=host.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/assistance/v1/practice')).map(r=>JSON.parse(r.body)).find(body=>body.kind==='start'&&body.source_section_id)
  const signs=sourceJob.items.map(i=>Math.sign(Number(i.keys[0].discriminant)))
  check('real source-guided generation obeys section, independently verifies all root classes and sends only source selection ID',JSON.stringify(signs)===JSON.stringify([1,0,-1,1,0])&&sourceJob.items.every(i=>i.keys[0].checked.status==='exact_checked')&&sourceStart.source_section_id==='dickson-1922-quadratic'&&Object.keys(sourceStart).every(k=>['schema_version','request_id','tab_scope','kind','count','tier','families','seed','examples','confirmed','source_section_id'].includes(k)))
  const provenance=dlg(p).getByRole('region',{name:'Practice source provenance'});await provenance.waitFor();await dlg(p).screenshot({path:join(evidence,'source-guided-review.png')})
  check('private source provenance preserved during review',await provenance.getByText(/Leonard E. Dickson/).count()===1&&await provenance.getByRole('link',{name:'Read source'}).count()===1)
  await p.setViewportSize({width:390,height:844});const sourceDimensions=await dlg(p).evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,v:innerWidth}))
  check('source provenance and teacher review fit a narrow mobile window',sourceDimensions.width<=390&&sourceDimensions.scroll<=sourceDimensions.width+2,sourceDimensions)
  await dlg(p).screenshot({path:join(evidence,'source-guided-review-mobile.png')});await p.setViewportSize({width:1440,height:960})
  const tdown=p.waitForEvent('download');await btn(dlg(p),'Export private teacher review PDF').click();const tfile=await tdown,tpath=join(evidence,'source-teacher.pdf');await tfile.saveAs(tpath)
  const ttext=execFileSync('pdftotext',[tpath,'-'],{encoding:'utf8',timeout:15000}).replace(/\s+/g,' ')
  check('actual teacher PDF attributes reviewed exact edition',ttext.includes('First Course in the Theory')&&ttext.includes('Dickson')&&ttext.includes('Original 1922 edition'),{title:ttext.includes('First Course in the Theory'),author:ttext.includes('Dickson'),edition:ttext.includes('Original 1922 edition')})
  await btn(dlg(p),'Preview student worksheet').click();const student=p.getByRole('dialog',{name:'Student worksheet preview'});await student.waitFor()
  check('student preview contains five new questions but no source metadata or answer keys',await student.locator('.student-worksheet-question').count()===5&&!(await student.innerText()).match(/Dickson|Original 1922 edition|Independently checked|Private answer/))
  await student.getByRole('button',{name:'Close',exact:true}).click()
  check('source-guided practice never writes to room, ordinary lesson or peer frames',JSON.stringify(await lesson())===JSON.stringify(saved)&&!JSON.stringify(peer.frames).includes(sourceJob.job_id)&&!JSON.stringify(peer.frames).includes(sourceJob.source_section_id))
  await btn(savedRow,'Practice questions').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor()
  await btn(dlg(p),'Discard private set').click()
  const browseMore=dlg(p).locator('.practice-library'),more=browseMore.getByRole('region',{name:'Reviewed source sections'})
  await browseMore.locator('summary').click();await browseMore.getByLabel('Search maths topics').fill('chain rule')
  await btn(more,'Use Chain rule for composite functions — Challenge').click();await browseMore.locator('summary').click()
  await dlg(p).getByLabel('Seed (optional)').fill('137');await dlg(p).getByRole('checkbox',{name:/reviewed the selected examples/}).check();await btn(dlg(p),'Generate private questions').click()
  await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
  const chainJob=await until(()=>host.responses.findLast(r=>r.status==='ready'&&r.source_section_id==='thompson-1914-chain'),'verified chain-rule source receipt')
  check('reviewed chain-rule section generates genuinely composite sin/cos/exp with exact derivative keys',chainJob.items.every((i,n)=>i.problem.expressions[0].startsWith(['sin(','cos(','exp('][n%3])&&i.keys[0].checked.reading.operation==='differentiate'&&i.keys[0].checked.status==='exact_checked'))
  await btn(dlg(p),'Discard private set').click()
  await browseMore.locator('summary').click();await browseMore.getByLabel('Search maths topics').fill('linear fractions')
  await btn(more,'Use Linear equations with fractional coefficients — Challenge').click();await browseMore.locator('summary').click()
  await dlg(p).getByLabel('Seed (optional)').fill('137');await dlg(p).getByRole('checkbox',{name:/reviewed the selected examples/}).check();await btn(dlg(p),'Generate private questions').click()
  await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
  const fractionJob=await until(()=>host.responses.findLast(r=>r.status==='ready'&&r.source_section_id==='wentworth-1904-fractions'),'verified fractional linear source receipt')
  check('reviewed fractional equation source generates actual rational coefficients and exact roots',fractionJob.items.every(i=>i.problem.expressions[0].split('=').every(side=>side.includes('/'))&&i.keys[0].checked.claims[0].roots[0].value.includes('/')&&i.keys[0].checked.status==='exact_checked'))
  check('additional source generation leaves saved board and classroom terminal state unchanged',JSON.stringify(await lesson())===JSON.stringify(saved)&&(await roomState()).status==='ENDED')
  await btn(dlg(p),'Discard private set').click()
 }
 check('no browser runtime exceptions',errors.length===0,{errors});await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors,engine,mode,enabled},null,2)+'\n');console.log(`S11 real ${checks.length}/${checks.length}`)
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
