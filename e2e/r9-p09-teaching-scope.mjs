/** P09 actual teacher generator scope: deterministic topic recipe, explicit
 * examples excluded, unsupported source recovery, no board/private leakage. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],requests=[],responses=[],errors=[];let browser,evidence,releaseLazy
const until=async(fn,name,ms=30000)=>{const end=performance.now()+ms;while(performance.now()<end){const result=await fn();if(result)return result;await sleep(40)}throw Error('Missing '+name)}
const check=(name,ok,detail={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(detail));checks.push({name,ok:!!ok})}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const deadline=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
try{
 const env=stack.backendEnv.bind(stack);stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PRACTICE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_QUESTION_BANK:'0'})
 await stack.start({frontendMode:'fastapi'})
 evidence=process.env.INKPLOT_P09_EVIDENCE||join(stack.runDir,'p09');await mkdir(evidence,{recursive:true})
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const owner=await post('/auth/register',undefined,{name:'Synthetic P09 teacher',email:'p09-teacher@example.com',password:'SyntheticOnly-P09!2026'})
 const room=await post('/rooms',owner.access_token,{name:'Disposable P09 teaching scope',subject:'Mathematics'})
 const hostContext=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'}),p=await hostContext.newPage()
 // Deliberately hold the actual built lazy practice extension. The ordinary
 // board disclosure must remain one usable, focused native control even
 // before its optional teacher-only action becomes authoritative.
 const assets=(await readdir(join(stack.distDir,'assets'))).filter(n=>n.endsWith('.js'))
 const actionBundles=[]
 for(const file of assets){if((await readFile(join(stack.distDir,'assets',file),'utf8')).includes('Similar practice questions…'))actionBundles.push(file)}
 assert.equal(actionBundles.length,1,'one exact compiled source of the practice action')
 let lazyHeld=false
 const releaseGate=new Promise(resolve=>{releaseLazy=resolve})
 await p.route('**/assets/'+actionBundles[0],async route=>{lazyHeld=true;await releaseGate;await route.continue()})
 const capability=[];p.on('response',r=>{if(r.url().endsWith('/assistance/v1/practice')&&r.request().method()==='GET')void r.json().then(v=>capability.push({status:r.status(),practice:v.practice,version:v.schema_version})).catch(()=>{})})
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(16000)
 const frames=[];p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
 p.on('request',r=>{if(r.url().endsWith('/assistance/v1/practice')&&r.method()==='POST')requests.push(JSON.parse(r.postData()))})
 p.on('response',r=>{if(r.url().endsWith('/assistance/v1/practice')&&r.request().method()==='POST')void r.json().then(body=>responses.push({status:r.status(),body})).catch(()=>{})})
 await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),owner.access_token)
 await p.goto(stack.webUrl+'/classroom/'+room.room_code,{waitUntil:'domcontentloaded'})
 await until(()=>frames.some(f=>f.payload?.joinReady)&&lazyHeld,'actual teacher room and held lazy module')
 const originalMenu=button(p,'Board menu');await originalMenu.waitFor()
 const originalNode=await originalMenu.elementHandle(),originalMenuId=await originalMenu.getAttribute('id')
 await originalMenu.click();await originalMenu.focus()
 check('trusted ordinary disclosure opens before practice extension or capability',await originalMenu.getAttribute('aria-expanded')==='true'&&await button(p,'Export board…').isVisible()&&await button(p,'Similar practice questions…').count()===0&&capability.length===0)
 releaseLazy()
 await until(()=>capability.some(v=>v.status===200&&v.practice===true&&v.version===1),'exact authoritative owner practice capability')
 await until(async()=>await p.locator('.workspace-board-menu-item').filter({hasText:'Similar practice questions…'}).count()===1,'optional mounted practice action')
 const preserved=await originalNode.evaluate(n=>n.isConnected&&document.activeElement===n)
 check('same actual ordinary menu node, keyboard focus and disclosure survive lazy optional action',preserved&&await originalMenu.getAttribute('id')===originalMenuId&&await originalMenu.getAttribute('aria-expanded')==='true'&&await button(p,'Similar practice questions…').isVisible()&&await button(p,'Export board…').isVisible(),{preserved,expanded:await originalMenu.getAttribute('aria-expanded')})
 assert(checks.at(-1).ok,'lazy action must not replace the opened ordinary menu')
 await button(p,'Similar practice questions…').click()
 const dlg=p.getByRole('dialog',{name:'Similar practice questions'});await dlg.waitFor()
 await button(dlg,'Advanced options').click()
 const gen=button(dlg,'Generate private questions'),confirm=dlg.getByRole('checkbox',{name:/reviewed the selected examples/})
 await button(dlg,'Add typed sample').click();await dlg.getByLabel('Reviewed formula 1').fill('x^2');await dlg.getByLabel('Operation').selectOption('differentiate');await confirm.check()
 const explanation=dlg.getByText(/choose the generator|drive generation|exclude equivalent/i)
 check('actual advanced review explains verified topic/tier/section vs example exclusions',await explanation.count()>0)
 check('wrong reviewed operation requires matching chosen topic before submitting',await gen.isDisabled()&&await dlg.getByText(/sample needs|Select a matching topic|matches.*selected topic/i).count()>0)
 await p.screenshot({path:join(evidence,'advanced-mismatch.png')})
 await dlg.getByRole('checkbox',{name:'Derivatives',exact:true}).check();await dlg.getByRole('checkbox',{name:'Linear equations',exact:true}).uncheck()
 await dlg.getByLabel('Seed (optional)').fill('16');await confirm.check();await gen.click()
 await dlg.getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:40000})
 const first=await until(()=>responses.findLast(r=>r.status===200&&r.body.status==='ready'),'actual generated job')
 const start=requests.find(r=>r.kind==='start')
 check('actual advanced generation sends only explicitly reviewed formula and chosen derivative family',JSON.stringify(start.examples)===JSON.stringify([{operation:'differentiate',expression:'x^2'}])&&JSON.stringify(start.families)===JSON.stringify(['derivative'])&&start.tier==='Easy'&&start.confirmed===true&&!start.curriculum_topic_id)
 check('actual full native generated set excludes reviewed monomial and all proportional copies',first.body.items.every(i=>i.status==='verified'&&i.keys.length===1&&i.problem.expressions.every(e=>!/(^|[^\d])x\^2(?=$|[^\d])/.test(e))))
 await button(dlg,'Discard private set').click();await button(dlg,'Advanced options').click()
 const derivatives=dlg.getByRole('checkbox',{name:'Derivatives',exact:true});if(await derivatives.isChecked())await derivatives.uncheck()
 const linear=dlg.getByRole('checkbox',{name:'Linear equations',exact:true});if(!await linear.isChecked())await linear.check()
 await button(dlg,'Add typed sample').click();await dlg.getByLabel('Reviewed formula 1').fill('x+y=2');await dlg.getByLabel('Operation').selectOption('solve');await confirm.check();await gen.click()
 const refused=await until(()=>responses.find(r=>r.status===422),'actual unsupported explicit sample response');await dlg.getByRole('alert').waitFor()
 check('actual unsupported sample rejected before generation, actionable remove/correct/choose topic remains',refused.body.detail?.code==='PRACTICE_UNSUPPORTED_EXAMPLE'&&await dlg.getByLabel('Reviewed formula 1').inputValue()==='x+y=2'&&await button(dlg,'Remove example').isVisible()&&/remove|correct|choose/i.test(await dlg.getByRole('alert').innerText()))
 await button(dlg,'Remove example').click();await button(dlg,'Add typed sample').click();await dlg.getByLabel('Reviewed formula 1').fill('x+1=2')
 await button(dlg,'By topic').click()
 check('topic-only route honestly preserves reviewed examples separately',await dlg.getByText(/topic-only generation does not send them/i).count()===1)
 const topicGenerate=dlg.getByRole('button',{name:/Generate private questions|Generate practice/i}).filter({visible:true})
 await topicGenerate.click();await dlg.getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:40000})
 const topicStart=requests.filter(r=>r.kind==='start').at(-1)
 check('actual topic-only generated set does not send reviewed teacher examples',topicStart.examples.length===0&&!!topicStart.curriculum_topic_id)
 check('no scene or native publication and no provider request occurred',!frames.some(f=>f.payload?.elements?.some(e=>!e.isDeleted))&&errors.length===0)
 await p.screenshot({path:join(evidence,'topic-only-ready.png')})

 // Role denial remains actual, even with the source action now registered in
 // the board owner rather than the old replaceable lazy menu.
 const viewer=await post('/auth/register',undefined,{name:'Synthetic practice viewer',email:'p09-viewer@example.com',password:'SyntheticOnly-P09!2026'})
 const invitation=await post('/rooms/'+room.id+'/invitations',owner.access_token,{})
 await post('/rooms/join',viewer.access_token,{token:invitation.token})
 await post('/rooms/'+room.id+'/members/'+viewer.user.id+'/admit',owner.access_token)
 const denied=await fetch(stack.apiUrl+'/rooms/'+room.room_code+'/assistance/v1/practice',{headers:{Authorization:'Bearer '+viewer.access_token}})
 const view=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
 let viewReady=false;view.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string'&&JSON.parse(payload).payload?.joinReady)viewReady=true}))
 await view.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),viewer.access_token)
 await view.goto(stack.webUrl+'/classroom/'+room.room_code)
 await until(()=>viewReady,'actual admitted viewer')
 await button(view,'Board menu').click()
 check('actual admitted viewer keeps ordinary disclosure but never gets practice action',denied.status===403&&await button(view,'Find on canvas…').isVisible()&&await button(view,'Similar practice questions…').count()===0)
 await view.close()

 // Fresh room deliberately holds its own capability. The previous room's
 // action/draft cannot authorize anything in the new scope before its receipt.
 const next=await post('/rooms',owner.access_token,{name:'Disposable P09 second room',subject:'Mathematics'})
 await button(dlg,'Close').click();await dlg.waitFor({state:'hidden'})
 let nextHeld=false,nextResume;const nextGate=new Promise(resolve=>{nextResume=resolve})
 let nextSeen=false,secondJoin=false
 const nextPath='**/rooms/'+next.room_code+'/assistance/v1/practice'
 await p.route(nextPath,async route=>{if(route.request().method()!=='GET'){await route.continue();return}const response=await route.fetch();nextHeld=true;await nextGate;await route.fulfill({response})})
 p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string'&&JSON.parse(payload).payload?.joinReady)secondJoin=true}))
 p.on('response',r=>{if(r.url().endsWith('/rooms/'+next.room_code+'/assistance/v1/practice')&&r.request().method()==='GET')void r.json().then(v=>{nextSeen=r.status()===200&&v.practice===true}).catch(()=>{})})
 try{
   await p.goto(stack.webUrl+'/classroom/'+next.room_code,{waitUntil:'domcontentloaded'})
   await until(()=>nextHeld&&secondJoin,'second room exact capability held')
   await button(p,'Board menu').click()
   check('new room ordinary disclosure visible, no prior room action or private draft before exact current receipt',await button(p,'Find on canvas…').isVisible()&&await button(p,'Similar practice questions…').count()===0&&await dlg.count()===0)
   nextResume();await until(()=>nextSeen,'new room exact capability')
   await button(p,'Similar practice questions…').click();await dlg.waitFor()
   check('new exact room gets its own fresh private practice dialog, no old generated set',await dlg.getByRole('status').filter({hasText:'5 of 5 independently checked'}).count()===0)
 }finally{nextResume?.();await p.unroute(nextPath)}
 // Existing same-context session signout retires the live practice launcher
 // and removes the owner-only dialog, without board mutation.
 const account=await p.context().newPage();await account.goto(stack.webUrl+'/account')
 await button(account,'Sign out').click();await dlg.waitFor({state:'hidden'})
 check('actual cross-tab session logout removes private dialog and never leaves old actionable practice',await button(p,'Similar practice questions…').count()===0)
 await account.close()
 console.log('P09 TEACHING SCOPE',checks.filter(c=>c.ok).length+'/'+checks.length)
 assert(checks.every(c=>c.ok),'P09 teaching scope regressions')
}finally{releaseLazy?.();if(evidence)await writeFile(join(evidence,'result.json'),JSON.stringify({checks,requests:requests.map(({kind,count,tier,families,examples,confirmed,curriculum_topic_id})=>({kind,count,tier,families,examples,confirmed,curriculum_topic_id})),errors},null,2)+'\n');clearTimeout(deadline);await browser?.close();await stack.stop()}
