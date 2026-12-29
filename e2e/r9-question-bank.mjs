/** Actual compiled question bank on an isolated synthetic classroom.
 * --off verifies no new requests or mode in the old saved-board workflow. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),checks=[],errors=[],on=!process.argv.includes('--off'),indexed=process.argv.includes('--indexed');let browser
const bankRequest=path=>path.endsWith(indexed?'/question-bank/v2':'/question-bank')
const watchdog=setTimeout(async()=>{console.error('Question bank watchdog');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=30000)=>{const end=performance.now()+ms;while(performance.now()<end){const x=await fn();if(x)return x;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
// Owned, real deflated PPTX fixture. No external content, no disk input.
// Embedded note/relationship canaries must never be read or contacted.
const localPptx=()=>execFileSync('python3',['-c',`from zipfile import ZipFile,ZIP_DEFLATED
from io import BytesIO
import sys
b=BytesIO()
with ZipFile(b,"w",ZIP_DEFLATED) as z:
 z.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>')
 z.writestr("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>')
 z.writestr("ppt/presentation.xml", '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>')
 z.writestr("ppt/_rels/presentation.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>')
 z.writestr("ppt/slides/slide1.xml", '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>PRIVATE PPTX CANARY</a:t></a:r></a:p><a:p><a:r><a:t>Quadratic equation</a:t></a:r></a:p><a:p><a:r><a:t>Solve: x^2 - </a:t></a:r><a:r><a:t>12*x + 27 = 0</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>')
 z.writestr("ppt/notesSlides/notesSlide1.xml", '<notes>PRIVATE NOTES CANARY</notes>')
 z.writestr("ppt/slides/_rels/slide1.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Target="https://never-contact.example.invalid/pptx" TargetMode="External"/></Relationships>')
sys.stdout.buffer.write(b.getvalue())
`])
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
try{
  const env=stack.backendEnv.bind(stack);stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'1',ASSISTANCE_PRACTICE:'1',ASSISTANCE_QUESTION_BANK:on?'1':'0',ASSISTANCE_QUESTION_BANK_INDEXED:indexed?'1':'0'})
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_BANK_EVIDENCE??join(stack.runDir,'question-bank');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const register=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticQuestionBank-42!Only'})
  const owner=await register('Synthetic bank teacher','bank-owner@example.com'),guest=await register('Synthetic bank participant','bank-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable bank classroom',subject:'Mathematics'})
  const invitation=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invitation.token})
  await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  const open=async(actor)=>{
    const ctx=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true}),p=await ctx.newPage(),frames=[],requests=[],receipts=[]
    p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push({path:new URL(r.url()).pathname,search:new URL(r.url()).search,origin:new URL(r.url()).origin,method:r.method(),body:r.postData()}))
    p.on('response',r=>{if(r.request().method()==='POST'&&bankRequest(new URL(r.url()).pathname))void r.json().then(v=>receipts.push(v)).catch(()=>{})})
    await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(s=>JSON.parse(s).payload?.joinReady),'room ready')
    await p.locator('canvas.excalidraw__canvas.interactive').waitFor()
    return {p,frames,requests,receipts}
  }
  const teacher=await open(owner),student=await open(guest),p=teacher.p
  check('student has no AI tools or private bank requests',await btn(student.p,'AI tools').count()===0&&student.requests.every(r=>!r.path.includes('/question-bank')))
  await p.bringToFront()
  await btn(p,'AI tools').click()
  await btn(p,'Practice questions').click()
  const dialog=p.getByRole('dialog',{name:on?'Practice questions':'Similar practice questions'})
  await dialog.waitFor()
  if(!on){
    await btn(dialog,'By topic').waitFor()
    check('default off preserves original practice mode with no bank discovery',await btn(dialog,'Question bank').count()===0&&teacher.requests.every(r=>!r.path.includes('/question-bank'))&&await btn(dialog,'By topic').getAttribute('aria-pressed')==='true')
  }else{
    const bank=dialog.getByRole('region',{name:'Source question bank'})
    await bank.getByLabel('Question bank topic').waitFor()
    check('actual AI tools entry opens the source library first',await btn(dialog,'Question bank').getAttribute('aria-pressed')==='true'&&await bank.getByText(indexed?'608 stored':'544 stored',{exact:true}).count()===1)
    if(indexed)check('indexed opening fetches compact metadata and topic pages only, not matching/source pages or legacy catalogue',teacher.requests.some(r=>r.path.endsWith('/question-bank/v2/topics'))&&teacher.requests.every(r=>!r.path.endsWith('/question-bank/v2/matching')&&!r.path.endsWith('/question-bank/v2/sources')&&!r.path.endsWith('/question-bank')))
    check('all six branches have actual authentic exercise coverage', (await bank.getByLabel('Question bank maths branch').locator('option').allTextContents()).filter(t=>/\([1-9][0-9]*\)$/.test(t)).length===6)
    const seeded=JSON.parse(readFileSync(new URL('../backend/app/assistance/question_bank_catalogue.json',import.meta.url),'utf8'))
    if(indexed){const extra=JSON.parse(readFileSync(new URL('../backend/app/assistance/question_bank_packs/reviewed-author-64.json',import.meta.url),'utf8'));seeded.questions.push(...extra.questions);seeded.topics.push(...extra.topics)}
    const tiers=['Easy','Standard','Challenge']
    const branchLabels={'calculus':'Calculus','algebra':'Algebra & functions','linear-algebra':'Linear algebra & geometry','statistics':'Probability & statistics','proofs':'Proofs & discrete maths','engineering':'Engineering mathematics'}
    const options=await bank.getByLabel('Question bank maths branch').locator('option').allTextContents()
    check('actual six branch labels and counts match the pinned catalogue',JSON.stringify(options)===JSON.stringify(Object.entries(branchLabels).map(([id,label])=>label+' ('+seeded.questions.filter(q=>q.branch===id).length+')')))
    let topicCount=0,tierCount=0
    for(const branch of Object.keys(branchLabels)){
      await bank.getByLabel('Question bank maths branch').selectOption(branch)
      const topics=seeded.topics.filter(t=>t.branch===branch)
      if(indexed)topics.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
      const actual=await bank.getByLabel('Question bank topic').locator('option').allTextContents()
      assert.deepEqual(actual,topics.map(t=>t.title+' ('+seeded.questions.filter(q=>q.topic===t.id).length+')'))
      for(const t of topics){
        await bank.getByLabel('Question bank topic').selectOption(t.id);topicCount++
        for(const tier of tiers){
          await bank.getByLabel('Question bank difficulty').selectOption(tier);tierCount++
          const count=seeded.questions.filter(q=>q.topic===t.id&&q.tier===tier).length
          assert.equal(await bank.getByText(count+' stored exercise'+(count===1?'':'s')+' at this difficulty',{exact:true}).count(),1)
          assert.equal(await btn(bank,'Retrieve stored questions').isDisabled(),count===0)
        }
      }
    }
    check('every exact seeded topic and difficulty is visible; every zero tier is disabled',topicCount===seeded.topics.length&&tierCount===seeded.topics.length*3,{topicCount,tierCount})
    await bank.getByLabel('Question bank maths branch').selectOption('statistics')
    await bank.getByLabel('Question bank topic').selectOption('statistics-centers')
    await bank.getByLabel('Question bank difficulty').selectOption('Easy')
    await btn(bank,'Retrieve stored questions').click()
    const stats=await until(()=>teacher.receipts[0],'statistics receipt')
    check('actual modern public-domain textbook questions decode and retain separate teacher answer',stats.questions.length===3&&stats.questions.every(q=>q.source.title.startsWith('Online Statistics Education')&&q.answer.length===2))
    await bank.getByText(/3 of .* stored exercises retrieved/).waitFor()
    await btn(bank,'Preview student worksheet').click()
    const statsDownload=p.waitForEvent('download');await btn(p,'Download student worksheet PDF').click()
    const statsPdf=join(evidence,'statistics-student.pdf');await (await statsDownload).saveAs(statsPdf)
    const statsText=execFileSync('pdftotext',[statsPdf,'-'],{encoding:'utf8'})
    check('actual modern-source student PDF preserves readable attribution and no private key',statsText.includes('Online Statistics Education')&&!statsText.includes('PRIVATE TEACHER KEY')&&!statsText.includes('Mean:'))
    await btn(p,'Back to teacher review').click()
    await btn(bank,'Allow previously retrieved exercises').click()
    await bank.getByLabel('Question bank maths branch').selectOption('statistics')
    await bank.getByLabel('Question bank topic').selectOption('letter-probability')
    await bank.getByLabel('Question bank difficulty').selectOption('Easy')
    await btn(bank,'Retrieve stored questions').click()
    const finite=await until(()=>teacher.receipts[1],'finite source receipt')
    check('actual probability retrieval decodes approved historical source and honest count',finite.questions.length===1&&finite.questions[0].source.title==='Choice and Chance'&&finite.questions[0].answer[0].endsWith('1/2'))
    await bank.getByText(/1 of .* stored exercises retrieved/).waitFor()
    await btn(bank,'Allow previously retrieved exercises').click()
    await bank.getByLabel('Question bank maths branch').selectOption('engineering')
    await bank.getByText('Browse source library',{exact:true}).click()
    const imported=bank.getByRole('region',{name:'Imported source books'})
    await imported.locator('article').first().waitFor()
    if(indexed)check('source library is loaded only on explicit expansion via bounded indexed source page',teacher.requests.some(r=>r.path.endsWith('/question-bank/v2/sources')&&r.method==='GET'&&!r.body))
    const johnsonArticle=imported.locator('article').filter({hasText:'Fundamentals of Electrical Engineering I'});check('engineering source library exposes seven actual author titles and separate per-title counts',await imported.locator('article').count()===7&&await imported.getByText('19 stored',{exact:true}).count()===1&&await imported.getByText('16 stored',{exact:true}).count()===2&&await johnsonArticle.getByText('16 stored',{exact:true}).count()===1&&await johnsonArticle.getByText(/Don H. Johnson/).count()===1&&await imported.getByText('8 stored',{exact:true}).count()===2&&await imported.getByText('10 stored',{exact:true}).count()===1&&await imported.getByText('51 stored',{exact:true}).count()===1)
    await bank.getByText('Reference books (metadata only)',{exact:true}).click()
    const references=bank.getByRole('region',{name:'Engineering reference books'})
    check('metadata-only standard references are clearly excluded from imported count',await references.locator('article').count()===10&&await references.getByText('Reference only — permission required',{exact:true}).count()===10)
    await bank.getByText('Browse source library',{exact:true}).click()
    await bank.getByLabel('Question bank topic').selectOption('eng-first-order');await bank.getByLabel('Question bank difficulty').selectOption('Easy')
    const engReceiptIndex=teacher.receipts.length;await btn(bank,'Retrieve stored questions').click()
    const engineering=await until(()=>teacher.receipts[engReceiptIndex],'engineering source receipt')
    check('actual engineering ODE retrieval returns the original author source and checked independent solution',engineering.questions.length===1&&engineering.questions[0].id==='chasnov-ode-l6-1a'&&engineering.questions[0].answer[0]==='Solution: x-1'&&engineering.questions[0].source.author==='Jeffrey Robert Chasnov')
    await bank.getByText(/1 of .* stored exercises retrieved/).waitFor();await btn(bank,'Preview student worksheet').click()
    const engDownload=p.waitForEvent('download');await btn(p,'Download student worksheet PDF').click()
    const engPdf=join(evidence,'engineering-student.pdf');await (await engDownload).saveAs(engPdf)
    const engPdfText=execFileSync('pdftotext',[engPdf,'-'],{encoding:'utf8'}).replace(/\s+/g,' ')
    check('actual licensed engineering student PDF includes author, CC BY, original link and adaptation notice but no private solution',engPdfText.includes('Jeffrey Robert Chasnov')&&engPdfText.includes('CC BY 3.0 HK')&&engPdfText.includes('creativecommons.org/licenses/by/3.0/hk/')&&engPdfText.replace(/\s+/g,'').includes('https://www.math.hkust.edu.hk/~machas/differential-equations-for-engineers.pdf')&&engPdfText.includes('Adapted exercise')&&!engPdfText.includes('Solution:')&&!engPdfText.includes('PRIVATE TEACHER KEY'),{hasLicense:engPdfText.includes('creativecommons.org/licenses/by/3.0/hk/'),hasOriginal:engPdfText.replace(/\s+/g,'').includes('https://www.math.hkust.edu.hk/~machas/differential-equations-for-engineers.pdf')})
    await btn(p,'Back to teacher review').click();await btn(bank,'Allow previously retrieved exercises').click()
    await bank.getByLabel('Question bank maths branch').selectOption('engineering');await bank.getByLabel('Question bank topic').selectOption('eng-complex-cr');await bank.getByLabel('Question bank difficulty').selectOption('Easy');const saIndex=teacher.receipts.length
    await btn(bank,'Retrieve stored questions').click();const shareAlike=await until(()=>teacher.receipts[saIndex],'ShareAlike source receipt')
    check('actual complex analysis retrieval is authentic Lebl source with checked Cauchy-Riemann answer',shareAlike.questions.length===1&&shareAlike.questions[0].id==='lebl-ca-2-1-2'&&shareAlike.questions[0].answer[0].includes('Cauchy-Riemann differences'))
    await bank.getByText(/1 of .* stored exercises retrieved/).waitFor();await btn(bank,'Preview student worksheet').click();const saDownload=p.waitForEvent('download');await btn(p,'Download student worksheet PDF').click();const saPdf=join(evidence,'complex-share-alike-student.pdf');await (await saDownload).saveAs(saPdf)
    const saPdfText=execFileSync('pdftotext',[saPdf,'-'],{encoding:'utf8'}).replace(/\s+/g,' ')
    check('actual ShareAlike worksheet carries full license and original attribution without the solution',saPdfText.includes('Jiri Lebl')&&saPdfText.includes('CC BY-SA 4.0 International')&&saPdfText.replace(/\s+/g,'').includes('https://creativecommons.org/licenses/by-sa/4.0/')&&saPdfText.replace(/\s+/g,'').includes('https://www.jirka.org/ca/ca.pdf')&&saPdfText.includes('Adapted exercise')&&!saPdfText.includes('Cauchy-Riemann differences'))
    await btn(p,'Back to teacher review').click();await btn(bank,'Allow previously retrieved exercises').click()
    await bank.getByLabel('Question bank count').selectOption('5')
    for(const [topic,tier,kind,content] of [
      ['eng-numerical-ode','Challenge','lebl-diffyqs-1-7-6','Euler amplification'],
      ['eng-boundary-eigen','Challenge','lebl-diffyqs-4-1-4','Positive-mode completeness'],
      ['eng-optimization','Challenge','chasnov-vector-l28-1','Maximum occurs at r=0']]){
      await bank.getByLabel('Question bank maths branch').selectOption('engineering')
      await bank.getByLabel('Question bank topic').selectOption(topic);await bank.getByLabel('Question bank difficulty').selectOption(tier)
      const i=teacher.receipts.length;await btn(bank,'Retrieve stored questions').click()
      const candidate=await until(()=>teacher.receipts[i],'third engineering tranche receipt')
      const selected=candidate.questions.find(q=>q.id===kind)
      check('actual stored exercise and independently verified answer for '+topic,candidate.questions.length===Math.min(5,candidate.available)&&!!selected&&selected.answer.join(' ').includes(content),{ids:candidate.questions.map(q=>q.id)})
      await bank.getByText(/\d+ of .* stored exercises retrieved/).waitFor();await btn(bank,'Allow previously retrieved exercises').click()
    }
    // New author-original, numbered signal-maths subparts, direct retrieval;
    // equivalent z representation is explicit, not invented Z-transform exercises.
    await bank.getByLabel('Question bank maths branch').selectOption('engineering')
    await bank.getByLabel('Question bank topic').selectOption('eng-dtft');await bank.getByLabel('Question bank difficulty').selectOption('Easy')
    const jIndex=teacher.receipts.length;await btn(bank,'Retrieve stored questions').click()
    const johnson=await until(()=>teacher.receipts[jIndex],'Johnson source DTFT')
    check('actual finite spectrum authentic exercise, exact key and direct source licence',johnson.questions.length===1&&johnson.questions[0].id==='johnson-ee-2016-5-9a'&&johnson.questions[0].answer[0]==='Spectrum: 1+(z+1/z)/2'&&johnson.questions[0].source.author==='Don H. Johnson'&&johnson.questions[0].locator.includes('Problem 5.9(a)'))
    await bank.getByText(/1 of .* stored exercises retrieved/).waitFor()
    check('new source private teacher answer hidden initially',await bank.getByLabel('Private checked answer').count()===0)
    await btn(bank,'Show private answer key').click()
    check('explicit teacher answer review renders exact stored key',await bank.getByText('Spectrum: 1+(z+1/z)/2',{exact:true}).isVisible())
    const jTeacherDownload=p.waitForEvent('download');await btn(bank,'Export private teacher review PDF').click()
    const jTeacherPdf=join(evidence,'johnson-author-private-teacher.pdf');await (await jTeacherDownload).saveAs(jTeacherPdf)
    const jKey=execFileSync('pdftotext',[jTeacherPdf,'-'],{encoding:'utf8'}).replace(/\s+/g,' ')
    check('actual new teacher PDF includes private checked answer and exact Johnson attribution',jKey.includes('PRIVATE TEACHER KEY')&&jKey.replace(/\s+/g,'').includes('Spectrum:1+(z+1/z)/2')&&jKey.includes('Don H. Johnson')&&jKey.includes('CC BY 1.0 Generic')&&jKey.replace(/\s+/g,'').includes('https://creativecommons.org/licenses/by/1.0/')&&jKey.replace(/\s+/g,'').includes('https://www.ece.rice.edu/~dhj/courses/elec241/col10040.pdf'))
    await btn(bank,'Preview student worksheet').click();const jDownload=p.waitForEvent('download')
    await btn(p,'Download student worksheet PDF').click();const jPdf=join(evidence,'johnson-author-source-student.pdf')
    await (await jDownload).saveAs(jPdf);const jText=execFileSync('pdftotext',[jPdf,'-'],{encoding:'utf8'}).replace(/\s+/g,' ')
    check('actual Johnson student PDF preserves author, exact CC BY1 source link, locator and no answer',jText.includes('Don H. Johnson')&&jText.includes('CC BY 1.0 Generic')&&jText.replace(/\s+/g,'').includes('https://creativecommons.org/licenses/by/1.0/')&&jText.replace(/\s+/g,'').includes('https://www.ece.rice.edu/~dhj/courses/elec241/col10040.pdf')&&jText.includes('Problem 5.9(a)')&&!jText.includes('Spectrum:')&&!jText.includes('PRIVATE TEACHER KEY'))
    await btn(p,'Back to teacher review').click();await btn(bank,'Allow previously retrieved exercises').click()
    for(const [topic,tier,id,answer] of [
      ['eng-dft','Challenge','johnson-ee-2016-5-16b','Inverse DFT samples: [2, 2, 3, 2]'],
      ['eng-discrete-transfer','Challenge','johnson-ee-2016-5-23a','H(z) = (1+1/z)/(2*(1-1/z))'],
      ['eng-discrete-impulse','Standard','johnson-ee-2016-5-20a','Samples n=0,...,3: [1, 1, 1, 1]'],
      ['eng-discrete-filter-output','Easy','johnson-ee-2016-5-15b','Samples n=0,...,5: [1, 1, 1, -1, -1, -1]']]){
      await bank.getByLabel('Question bank maths branch').selectOption('engineering')
      await bank.getByLabel('Question bank topic').selectOption(topic);await bank.getByLabel('Question bank difficulty').selectOption(tier)
      const i=teacher.receipts.length;await btn(bank,'Retrieve stored questions').click()
      const candidate=await until(()=>teacher.receipts[i],'Johnson exact source receipt')
      const selected=candidate.questions.find(q=>q.id===id)
      check('actual checked direct authored source for '+topic,candidate.questions.length===Math.min(5,candidate.available)&&!!selected&&selected.answer.join(' ').includes(answer)&&selected.source.author==='Don H. Johnson')
      await bank.getByText(/\d+ of .* stored exercises retrieved/).waitFor();await btn(bank,'Allow previously retrieved exercises').click()
    }
    // Old author 11-line matrix prompts were valid stored data but rejected by
    // the previous 10-line client bound. Retrieve the entire original pool.
    await bank.getByLabel('Question bank maths branch').selectOption('engineering')
    await bank.getByLabel('Question bank topic').selectOption('eng-matrix-operations');await bank.getByLabel('Question bank difficulty').selectOption('Standard');await bank.getByLabel('Question bank count').selectOption('10')
    const matrixIdx=teacher.receipts.length;await btn(bank,'Retrieve stored questions').click()
    const originalMatrix=await until(()=>teacher.receipts[matrixIdx],'existing matrix receipt')
    check('actual original eleven-line Chasnov matrix records both retrieve and are decoded',originalMatrix.questions.length===5&&['chasnov-matrix-l2-3-ad','chasnov-matrix-l2-3-da'].every(id=>originalMatrix.questions.some(q=>q.id===id&&q.question.length===11)))
    await bank.getByText(/5 of 10 stored exercises retrieved/).waitFor();await btn(bank,'Show private answer key').click()
    check('previously rejected original matrix questions retain exact teacher keys',await bank.getByLabel('Private checked answer').count()===5)
    await btn(bank,'Preview student worksheet').click();const md=p.waitForEvent('download');await btn(p,'Download student worksheet PDF').click();const mp=join(evidence,'original-matrix-student.pdf');await (await md).saveAs(mp);const mt=execFileSync('pdftotext',[mp,'-'],{encoding:'utf8'})
    check('actual original matrix student export includes both operations without answers',mt.includes('Compute A*B')&&mt.includes('Compute B*A')&&!mt.includes('PRIVATE TEACHER KEY'));await btn(p,'Back to teacher review').click();await btn(bank,'Allow previously retrieved exercises').click()
    await bank.getByLabel('Question bank maths branch').selectOption('linear-algebra');await bank.getByLabel('Question bank topic').selectOption('bulk-linear-mapping');await bank.getByLabel('Question bank difficulty').selectOption('Standard')
    const bulkIdx=teacher.receipts.length;await btn(bank,'Retrieve stored questions').click();const directBulk=await until(()=>teacher.receipts[bulkIdx],'bulk exact source receipt')
    check('all seven direct authored standard-basis task keys retrieved without a generator',directBulk.questions.length===7&&directBulk.questions.every(q=>q.id.startsWith('lebl-diffyqs-a-1-')&&q.source.author==='Jiří Lebl'&&q.source.rights.startsWith('CC BY-SA 4.0')&&q.answer.length>0))
    await bank.getByText(/7 of 10 stored exercises retrieved/).waitFor();await btn(bank,'Show private answer key').click();check('all bulk answer keys require explicit teacher reveal',await bank.getByLabel('Private checked answer').count()===7)
    const bd=p.waitForEvent('download');await btn(bank,'Export private teacher review PDF').click();const bp=join(evidence,'bulk-lebl-private-teacher.pdf');await (await bd).saveAs(bp);const bt=execFileSync('pdftotext',[bp,'-'],{encoding:'utf8'})
    check('actual bulk teacher PDF preserves source license and private key',bt.includes('PRIVATE TEACHER KEY')&&bt.includes('Jiri Lebl')&&bt.includes('CC BY-SA 4.0')&&bt.includes('Exercise A.1.'))
    await btn(bank,'Preview student worksheet').click();const bsd=p.waitForEvent('download');await btn(p,'Download student worksheet PDF').click();const bsp=join(evidence,'bulk-lebl-student.pdf');await (await bsd).saveAs(bsp);const bst=execFileSync('pdftotext',[bsp,'-'],{encoding:'utf8'})
    check('actual bulk student export preserves source and omits private matrix result',bst.includes('Jiri Lebl')&&bst.includes('CC BY-SA 4.0')&&bst.includes('Exercise A.1.')&&!bst.includes('PRIVATE TEACHER KEY')&&!bst.includes('Result:'));await btn(p,'Back to teacher review').click();await btn(bank,'Allow previously retrieved exercises').click()
    if(indexed){
      // This content belongs only to the separately reviewed 608 v2 corpus.
      await bank.getByLabel('Question bank maths branch').selectOption('linear-algebra')
      await bank.getByLabel('Question bank topic').selectOption('bulk-linear-system-solutions')
      await bank.getByLabel('Question bank difficulty').selectOption('Challenge')
      const li=teacher.receipts.length;await btn(bank,'Retrieve stored questions').click()
      const lin=await until(()=>teacher.receipts[li],'complete independently checked system solutions')
      check('v2 independently certified complete affine/inconsistent source systems retrieve without generation',lin.questions.length===4&&lin.questions.every(q=>q.source.author==='Jiří Lebl'&&q.topic==='bulk-linear-system-solutions'&&q.tier==='Challenge')&&lin.questions.some(q=>q.answer.join(' ').includes('All solutions:'))&&lin.questions.some(q=>q.answer.join(' ').includes('No solution:')))
      await bank.getByText(/4 of 10 stored exercises retrieved/).waitFor()
      await btn(bank,'Show private answer key').click();check('new complete system answer keys are privately rendered',await bank.getByLabel('Private checked answer').count()===4)
      let dl=p.waitForEvent('download');await btn(bank,'Export private teacher review PDF').click();let fp=join(evidence,'indexed-systems-teacher.pdf');await (await dl).saveAs(fp)
      let pdf=execFileSync('pdftotext',[fp,'-'],{encoding:'utf8'});check('new system teacher PDF contains complete checked solution and original attribution',pdf.includes('PRIVATE TEACHER KEY')&&pdf.includes('All solutions')&&pdf.includes('No solution')&&pdf.includes('Jiri Lebl'))
      await btn(bank,'Preview student worksheet').click();dl=p.waitForEvent('download');await btn(p,'Download student worksheet PDF').click();fp=join(evidence,'indexed-systems-student.pdf');await (await dl).saveAs(fp);pdf=execFileSync('pdftotext',[fp,'-'],{encoding:'utf8'})
      check('new system student PDF retains original author but neither private complete solution nor answer key',pdf.includes('Jiri Lebl')&&!pdf.includes('PRIVATE TEACHER KEY')&&!pdf.includes('All solutions:')&&!pdf.includes('No solution:'))
      await btn(p,'Back to teacher review').click();await btn(bank,'Allow previously retrieved exercises').click()
      await bank.getByLabel('Question bank maths branch').selectOption('calculus')
      await bank.getByText('Browse source library',{exact:true}).click()
      const boelkins=bank.getByRole('region',{name:'Imported source books'}).locator('article').filter({hasText:'Active Calculus Single Variable'})
      await boelkins.waitFor()
      check('Boelkins actual authored source is separately attributed with 21 checked stored exercises',await boelkins.getByText('21 stored',{exact:true}).count()===1&&await boelkins.getByText(/Matthew Boelkins/).count()===1)
      await bank.getByText('Browse source library',{exact:true}).click()
      await bank.getByLabel('Question bank topic').selectOption('bulk-calculus-rational-integrals')
      await bank.getByLabel('Question bank difficulty').selectOption('Challenge')
      const ci=teacher.receipts.length;await btn(bank,'Retrieve stored questions').click()
      const calc=await until(()=>teacher.receipts[ci],'new checked real-domain antiderivatives')
      check('three exact Boelkins rational-integral questions retain real poles and separate integration constants',calc.questions.length===3&&calc.questions.every(q=>q.source.author==='Matthew Boelkins'&&q.question.some(t=>t.includes('Exclude x ='))&&q.answer.some(t=>t.includes('connected open interval'))))
      await bank.getByText(/3 of 10 stored exercises retrieved/).waitFor()
      await btn(bank,'Show private answer key').click()
      check('actual Boelkins checked antiderivatives appear only on teacher review',await bank.getByLabel('Private checked answer').count()===3)
      dl=p.waitForEvent('download');await btn(bank,'Export private teacher review PDF').click();fp=join(evidence,'indexed-calculus-teacher.pdf');await (await dl).saveAs(fp);pdf=execFileSync('pdftotext',[fp,'-'],{encoding:'utf8'})
      check('Boelkins teacher PDF includes the checked antiderivative and source license',pdf.includes('PRIVATE TEACHER KEY')&&pdf.includes('Antiderivative:')&&pdf.includes('Matthew Boelkins')&&pdf.includes('CC BY-SA 4.0'))
      await btn(bank,'Preview student worksheet').click();dl=p.waitForEvent('download');await btn(p,'Download student worksheet PDF').click();fp=join(evidence,'indexed-calculus-student.pdf');await (await dl).saveAs(fp);pdf=execFileSync('pdftotext',[fp,'-'],{encoding:'utf8'})
      check('Boelkins student PDF preserves real domain and author without revealing answer',pdf.includes('Exclude x =')&&pdf.includes('Matthew Boelkins')&&pdf.includes('CC BY-SA 4.0')&&!pdf.includes('PRIVATE TEACHER KEY')&&!pdf.includes('Antiderivative:'))
      await btn(p,'Back to teacher review').click();await btn(bank,'Allow previously retrieved exercises').click()
    }
    const baselinePosts=teacher.requests.filter(r=>r.method==='POST'&&bankRequest(r.path)).length
    const baselineReceipts=teacher.receipts.length
    await bank.getByLabel('Question bank maths branch').selectOption('calculus')
    await bank.getByLabel('Question bank topic').selectOption('polynomial-derivatives')
    await bank.getByLabel('Question bank difficulty').selectOption('Challenge')
    check('unsupported difficulty cannot return invented questions',await btn(bank,'Retrieve stored questions').isDisabled())
    await bank.getByLabel('Question bank maths branch').selectOption('algebra')
    await bank.getByLabel('Question bank topic').selectOption('quadratic-equations')
    await bank.getByLabel('Question bank difficulty').selectOption('Easy')
    await bank.getByLabel('Question bank count').selectOption('5')
    await bank.getByText('Exclude examples you already taught (optional)',{exact:true}).click()
    await bank.getByLabel('Choose PowerPoint locally').setInputFiles({name:'Not-a-presentation.pptx',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation',buffer:Buffer.from('not a real presentation')})
    await btn(bank,'Read slide text on this device').click()
    await bank.getByText(/Unable to read this file locally/).waitFor()
    check('malformed PPTX fails locally without replacing the excerpt',await bank.getByLabel('Local slide text').inputValue()==='')
    await bank.getByLabel('Choose PowerPoint locally').setInputFiles({name:'Synthetic-class.pptx',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation',buffer:localPptx()})
    check('selecting a file does not read or apply content before explicit action',await bank.getByLabel('Local slide text').inputValue()==='')
    await btn(bank,'Read slide text on this device').click()
    await bank.getByText(/Read 1 slide part locally/).waitFor()
    const excerpt=await bank.getByLabel('Local slide text').inputValue()
    check('real deflated PPTX reassembles split text runs and ignores notes/relationship URLs',excerpt==='PRIVATE PPTX CANARY\nQuadratic equation\nSolve: x^2 - 12*x + 27 = 0'&&!excerpt.includes('PRIVATE NOTES')&&!excerpt.includes('never-contact'))
    check('reader presents editable excerpt first and does not silently exclude',await bank.getByText(/exact exercise match excluded locally/).count()===0)
    await btn(bank,'Review and exclude literal matches').click()
    await bank.getByText(/1 exact exercise match excluded locally/).waitFor()
    if(indexed)check('actual local PPT matching streams all five bounded answer-free pages with no excerpt query or body',teacher.requests.filter(r=>r.path.endsWith('/question-bank/v2/matching')).length===Math.ceil(seeded.questions.length/128)&&teacher.requests.filter(r=>r.path.endsWith('/question-bank/v2/matching')).every(r=>r.method==='GET'&&!r.body&&!r.search.includes('PRIVATE')))
    check('local PowerPoint exact exercise matching excludes one reviewed source ID',await bank.getByText(/1 exact exercise match excluded locally/).count()===1)
    check('local topic suggestions can be reviewed without any request',await btn(bank,'Use Quadratic equations').count()===1)
    await btn(bank,'Use Quadratic equations').click()
    check('reviewed matching topic updates teacher filter',await bank.getByLabel('Question bank topic').inputValue()==='quadratic-equations')
    check('filtering and slide text have not posted any bank request',teacher.requests.filter(r=>r.method==='POST'&&bankRequest(r.path)).length===baselinePosts)
    await p.setViewportSize({width:390,height:844})
    check('narrow bank view fits and controls remain reachable',await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+2)&&await bank.getByRole('combobox').evaluateAll(e=>e.every(el=>el.getBoundingClientRect().height>=44)))
    await dialog.screenshot({path:join(evidence,'question-bank-mobile.png')})
    await btn(bank,'Retrieve stored questions').click()
    const first=await until(()=>teacher.receipts[baselineReceipts],'first bank receipt')
    check('five actual stored questions are returned with original citation and no generated practice job',first.questions.length===5&&first.available===8&&first.questions.every(q=>q.id.startsWith('wentworth-1904-72-')&&q.id!=='wentworth-1904-72-01')&&teacher.requests.every(r=>!(r.method==='POST'&&r.path.endsWith('/assistance/v1/practice'))))
    const sent=JSON.parse(teacher.requests.filter(r=>r.method==='POST'&&bankRequest(r.path))[baselinePosts].body)
    check('teacher excerpt is never transmitted: only exact excluded source id and filters',JSON.stringify(sent.exclude_ids)==='["wentworth-1904-72-01"]'&&!JSON.stringify(teacher.requests).includes('PRIVATE PPTX CANARY')&&!JSON.stringify(teacher.requests).includes('PRIVATE NOTES CANARY')&&!JSON.stringify(teacher.requests).includes('never-contact.example.invalid'))
    await btn(bank,'Show private answer key').click()
    check('teacher explicitly reveals five independently stored keys',await bank.getByLabel('Private checked answer').count()===5)
    await btn(bank,'Preview student worksheet').click()
    check('student preview has original source attribution and no teacher answer DOM',await p.getByText(/Wentworth/).count()>=5&&await p.getByLabel('Private checked answer').count()===0&&await p.getByText(/Real solution\(s\):/).count()===0)
    const download=p.waitForEvent('download');await btn(p,'Download student worksheet PDF').click()
    const f=join(evidence,'synthetic-student.pdf');await (await download).saveAs(f)
    const pdf=execFileSync('pdftotext',[f,'-'],{encoding:'utf8'})
    check('actual downloaded PDF includes citations, not solutions',pdf.includes('Wentworth')&&!pdf.includes('Real solution')&&!pdf.includes('PRIVATE TEACHER KEY'))
    await btn(p,'Back to teacher review').click()
    await btn(bank,'Retrieve stored questions').click()
    const second=await until(()=>teacher.receipts[baselineReceipts+1],'second bank receipt')
    check('next set returns honest partial count and no repeated or excluded item',second.available===3&&second.questions.length===3&&second.questions.every(q=>!first.questions.some(f=>f.id===q.id)&&q.id!=='wentworth-1904-72-01'))
    await until(()=>bank.getByText(/3 of 5 stored exercises retrieved/).count(),'partial display')
    const teacherPdf=p.waitForEvent('download');await btn(bank,'Export private teacher review PDF').click()
    const keyFile=join(evidence,'synthetic-private-teacher.pdf');await (await teacherPdf).saveAs(keyFile)
    const key=execFileSync('pdftotext',[keyFile,'-'],{encoding:'utf8'})
    check('teacher PDF includes separate private answer key plus source',key.includes('PRIVATE TEACHER KEY')&&key.includes('Real solution')&&key.includes('Wentworth'))
    await btn(bank,'Generate original variants instead').click()
    check('fallback is explicitly chosen and leaves existing generator topic available',await btn(dialog,'Original variants').getAttribute('aria-pressed')==='true'&&await dialog.getByLabel('2. Topic').inputValue()==='quadratic-equations')
    check('clicking fallback alone generates nothing',teacher.requests.every(r=>!(r.method==='POST'&&r.path.endsWith('/assistance/v1/practice'))))
    check('no external requests or participant bank exposure during review',teacher.requests.every(r=>!r.origin.includes('gutenberg')&&!r.origin.includes('wikimedia')&&!r.origin.includes('math.hkust.edu.hk')&&!r.origin.includes('jirka.org')&&!r.origin.includes('activecalculus.org')&&!r.origin.includes('creativecommons.org')&&!r.origin.includes('never-contact.example.invalid'))&&student.requests.every(r=>!r.path.includes('/question-bank'))&&student.frames.every(f=>!f.includes('wentworth-1904')&&!f.includes('PRIVATE PPTX CANARY')&&!f.includes('PRIVATE NOTES CANARY')))
  }
  check('no browser JavaScript errors',errors.length===0,{errors})
  console.log(`Question bank browser: ${checks.length}/${checks.length} passed mode=${on?(indexed?'indexed':'on'):'off'}`)
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
