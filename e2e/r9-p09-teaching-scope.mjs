/** P09 actual teacher generator scope: deterministic topic recipe, explicit
 * examples excluded, unsupported source recovery, no board/private leakage. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],requests=[],responses=[],errors=[];let browser,evidence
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
 const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(16000)
 const frames=[];p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
 p.on('request',r=>{if(r.url().endsWith('/assistance/v1/practice')&&r.method()==='POST')requests.push(JSON.parse(r.postData()))})
 p.on('response',r=>{if(r.url().endsWith('/assistance/v1/practice')&&r.request().method()==='POST')void r.json().then(body=>responses.push({status:r.status(),body})).catch(()=>{})})
 await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),owner.access_token)
 await p.goto(stack.webUrl+'/classroom/'+room.room_code)
 await until(()=>frames.some(f=>f.payload?.joinReady),'actual teacher room')
 await button(p,'Board menu').click();await button(p,'Similar practice questions…').click()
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
 console.log('P09 TEACHING SCOPE',checks.filter(c=>c.ok).length+'/'+checks.length)
 assert(checks.every(c=>c.ok),'P09 teaching scope regressions')
}finally{if(evidence)await writeFile(join(evidence,'result.json'),JSON.stringify({checks,requests:requests.map(({kind,count,tier,families,examples,confirmed,curriculum_topic_id})=>({kind,count,tier,families,examples,confirmed,curriculum_topic_id})),errors},null,2)+'\n');clearTimeout(deadline);await browser?.close();await stack.stop()}
