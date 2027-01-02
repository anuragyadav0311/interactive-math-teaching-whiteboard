/** Compiled local-only legacy lessons and explicit notation controls. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,stat} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {Stack,apiRequest,FRONTEND_DIR,BACKEND_DIR,sleep} from './lib/stack.mjs'
import {createGraphSpec} from '../frontend/src/graph/spec.ts'
import {createDefaultScene3D} from '../frontend/src/graph3d/spec.ts'
import {parseExpression,evaluate} from '../frontend/src/graph/expr.ts'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[],external=[];let browser
const watchdog=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},260000).unref()
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
const check=(name,yes)=>{console.log(yes?'PASS':'FAIL',name);assert(yes,name);checks.push(name)}
const until=async(fn,name,ms=22000)=>{const deadline=performance.now()+ms;while(performance.now()<deadline){const v=await fn();if(v)return v;await sleep(45)}throw Error('Missing '+name)}
try{
  const backend=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...backend(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0',ASSISTANCE_PROVIDER_CONFIG_JSON:''})
  await stack.start({frontendMode:'fastapi'})
  const evidence=process.env.INKPLOT_NOTATION_EVIDENCE??join(stack.runDir,'notation')
  await mkdir(evidence,{recursive:true})
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-background-networking','--disable-crash-reporter','--disable-breakpad','--enable-unsafe-swiftshader','--use-angle=swiftshader']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'Fixture-Notation-2026!'})
  const owner=await user('Synthetic notation teacher','notation-teacher@example.com'),peer=await user('Synthetic notation peer','notation-peer@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable Legacy Notation',subject:'Math'})
  const inv=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',peer.access_token,{token:inv.token});await post('/rooms/'+room.id+'/members/'+peer.user.id+'/admit',owner.access_token)
  // Reuse native factories and preserve the exact old *raw* syntax in a
  // disposable pre-upgrade DB fixture, before either client ever joins.
  const v1=createGraphSpec({placement:{x:240,y:100,width:480,height:340},domain:{min:-2,max:2},view:{xMin:-2,xMax:2,yMin:-2,yMax:260}})
  v1.definition.curves[0].expression='x²³';v1.definition.curves[0].label='Legacy 2D formula'
  const v3=createDefaultScene3D({x:745,y:100,zIndex:11})
  v3.definition.objects[0].expression='x²³+y^2';v3.definition.objects[0].label='Legacy surface'
  v3.definition.objects[0].domain={x:{min:-1,max:1},y:{min:-1,max:1}}
  const meta={createdBy:owner.user.id,createdAt:new Date().toISOString(),updatedBy:null,updatedAt:null,revision:1}
  const fixture=[{...v1,meta},{...v3,meta}]
  const seedCode=`import json,sys,sqlite3,pathlib,datetime
data=json.load(sys.stdin)
root=pathlib.Path(sys.argv[1]).resolve();db=root/'e2e.db'
assert root.name.startswith("whiteboard-e2e-") and db.is_file() and not db.is_symlink()
with sqlite3.connect(db) as connection:
 assert connection.execute("SELECT count(*) FROM lessons WHERE room_id=?",(data["room"],)).fetchone()[0]==0
 now=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None).isoformat()
 connection.execute("INSERT INTO lessons(id,room_id,title,created_by,schema_version,revision,board_state_json,equations_json,graphs_json,graph_annotations_json,notes,archived,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",(data["id"],data["room"],"Legacy notation fixture",data["owner"],3,1,"[]","[]",json.dumps(data["graphs"]),"[]","",0,now,now))
`
  execFileSync(process.env.INKPLOT_TEST_PYTHON??join(BACKEND_DIR,'.venv','bin','python'),['-B','-c',seedCode,stack.runDir],{input:JSON.stringify({id:randomUUID(),room:room.id,owner:owner.user.id,graphs:fixture}),timeout:10000})
  const open=async(actor)=>{
    const context=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true})
    const p=await context.newPage(),frames=[],requests=[]
    p.setDefaultTimeout(16000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin===stack.webUrl||u.protocol==='data:'||u.protocol==='blob:')return r.continue();external.push(u.origin);return r.abort()})
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
    p.on('request',r=>{if(r.url().includes('/assistance/v1/'))requests.push(new URL(r.url()).pathname)})
    await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>f.payload?.joinReady),'joined classroom')
    return {p,frames,requests}
  }
  const host=await open(owner),student=await open(peer),p=host.p
  const card=(page,g)=>page.locator(g.kind==='scene-3d'?`article[data-graph3d-card="${g.id}"]`:`article[data-graph-id="${g.id}"]`)
  const editor=p.locator('dialog.graph-editor-dialog[open]')
  const panel=p.getByRole('dialog',{name:'Private math assistance'})
  const lesson=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token})
  const storedExpression=(l,graph)=>l.graphs.find(g=>g.id===graph.id)?.definition[graph.kind==='scene-3d'?'objects':'curves'][0].expression
  const peerExpression=(graph,expression)=>student.frames.some(f=>f.type==='GRAPH_UPDATED'&&f.payload.graph.id===graph.id&&f.payload.graph.definition[graph.kind==='scene-3d'?'objects':'curves'][0].expression===expression)
  await card(p,v1).waitFor();await card(p,v3).waitFor();await card(student.p,v1).waitFor();await card(student.p,v3).waitFor()
  check('cold native v1 and surface read retain the exact historical raw strings',storedExpression(await lesson(),v1)==='x²³'&&storedExpression(await lesson(),v3)==='x²³+y^2'&&evaluate(parseExpression('x²³').ast,2)===256)
  await card(p,v1).screenshot({path:join(evidence,'legacy-v1-before.png')})
  await card(p,v3).screenshot({path:join(evidence,'legacy-3d-before.png')})
  await btn(p,'AI tools').click();await panel.waitFor();const formula=panel.getByLabel('Private formula')
  const visionRequests=host.requests.length
  await btn(panel,'Use a private local image').click()
  const visual=panel.getByRole('region',{name:'Private visual source editor'})
  const png=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=160;c.height=100;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,160,100);ctx.fillStyle='#111';ctx.font='24px sans-serif';ctx.fillText('x²³',10,42);return c.toDataURL('image/png').split(',')[1]})
  await visual.getByLabel('Choose private image').setInputFiles({name:'synthetic-script.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await visual.locator('canvas[data-private-crop-canvas]').waitFor()
  await visual.getByRole('checkbox',{name:/Keep this crop in this private tab/}).check()
  await btn(visual,'Confirm crop and review reading').click()
  const transcription=visual.getByLabel('Editable visual reading'),compared=visual.getByRole('checkbox',{name:/compared the crop/})
  await transcription.fill('x²³')
  check('private visual transcription retains raw Unicode and blocks all approval before exact checking',await transcription.inputValue()==='x²³'&&await visual.locator('mark').textContent()==='²³'&&await compared.isDisabled()&&await btn(visual,'Use reviewed formula').isDisabled()&&host.requests.length===visionRequests)
  await transcription.fill('x^23')
  check('explicit visual correction allows comparison without any reader call',await compared.isEnabled()&&await btn(visual,'Use reviewed formula').isDisabled()&&host.requests.length===visionRequests)
  await btn(visual,'Discard private image and return').click();await visual.waitFor({state:'hidden'})
  const initialRequests=host.requests.length
  await formula.fill('2²³')
  check('actual private raw script highlighted and interpretation disabled',await formula.inputValue()==='2²³'&&await panel.locator('mark').textContent()==='²³'&&await btn(panel,'Review interpretation').isDisabled()&&host.requests.length===initialRequests)
  await panel.screenshot({path:join(evidence,'ambiguous-private-input.png')})
  const keypadToggle=panel.getByText('Scientific keypad',{exact:true})
  const keys=panel.getByRole('group',{name:'Formula keys'})
  check('scientific keypad stays collapsed until opened',!await keys.isVisible())
  await formula.fill('9')
  await formula.selectText()
  await keypadToggle.click()
  await btn(keys,'Square root').click()
  check('a function key wraps the selected formula text',await formula.inputValue()==='sqrt(9)')
  await formula.fill('')
  await btn(keys,'Square root').focus();await p.keyboard.press('Enter')
  await btn(keys,'9').click()
  check('keyboard activation places the caret inside the function',await formula.inputValue()==='sqrt(9)')
  await formula.fill('24')
  await btn(keys,'Backspace').click()
  for(const key of ['Power','2','3'])await btn(keys,key).click()
  check('tap entry produces an explicit exponent without making a request',await formula.inputValue()==='2^23'&&host.requests.length===initialRequests)
  await keypadToggle.click()
  await panel.getByLabel('Operation',{exact:true}).selectOption('evaluate')
  await panel.getByLabel('Evaluation point (if one variable)').fill('2²3')
  await panel.getByLabel('Real domain').selectOption('interval')
  await panel.getByLabel('Lower bound',{exact:true}).fill('2²³');await panel.getByLabel('Upper bound',{exact:true}).fill('10')
  check('unresolved active bound and point visibly mark raw script and disable review',await panel.getByLabel('Lower bound',{exact:true}).getAttribute('aria-invalid')==='true'&&await panel.getByLabel('Evaluation point (if one variable)').getAttribute('aria-invalid')==='true'&&await panel.locator('mark').count()===2&&await btn(panel,'Review interpretation').isDisabled()&&host.requests.length===initialRequests)
  await panel.getByLabel('Evaluation point (if one variable)').fill('')
  await panel.getByLabel('Real domain').selectOption('reals')
  await panel.getByLabel('Variables',{exact:true}).fill('')
  await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
  await btn(panel,'Evaluate').click();const answer=panel.getByRole('region',{name:'Final answer'})
  await answer.waitFor()
  check('explicit caret is interpreted then checked by the real worker',/8388608/.test((await answer.locator('.assist-final').textContent()).replaceAll(',','').replaceAll(' ','')))
  await btn(p,'Close inspector').click()
  await btn(card(p,v1),'Edit graph').click();await editor.waitFor()
  const input=editor.locator('input[id^="graph-expression-"]').first()
  check('existing 2D graph warns without rewriting old expression',await input.inputValue()==='x²³'&&await editor.getByText(/saved expression uses the older notation/).isVisible())
  await input.fill('x²3')
  check('modified ambiguous 2D entry cannot save',await btn(editor,'Save changes').isDisabled()&&await editor.getByText(/full exponent/).isVisible())
  await input.fill('x^23');await btn(editor,'Save changes').click();await editor.waitFor({state:'hidden'})
  await until(()=>peerExpression(v1,'x^23'),'peer explicit conversion')
  await until(async()=>storedExpression(await lesson(),v1)==='x^23','saved explicit conversion',60000)
  check('explicitly converted mathematics reaches peer and durable lesson',evaluate(parseExpression('x^23').ast,2)===8388608)
  await card(p,v1).screenshot({path:join(evidence,'explicit-v1-conversion.png')})
  const undo=card(p,v1).getByRole('button',{name:/^Undo /}).first()
  await undo.click();await until(()=>peerExpression(v1,'x²³'),'peer exact legacy undo')
  await until(async()=>storedExpression(await lesson(),v1)==='x²³','saved exact legacy undo',60000)
  check('undo restores exact accepted legacy syntax and meaning',evaluate(parseExpression('x²³').ast,2)===256)
  await btn(card(p,v3),'More 3D graph actions').click();await p.getByRole('menuitem',{name:'Edit 3D graph',exact:true}).click()
  await editor.waitFor()
  const surface=editor.getByRole('textbox',{name:/Expression for Legacy surface/})
  check('existing 3D surface retains legacy expression and its edit warning',await surface.inputValue()==='x²³+y^2'&&await editor.getByText(/saved expression uses the older notation/).isVisible())
  check('3D surface field displays the height equation prefix',await surface.locator('..').getByText('z =',{exact:true}).isVisible())
  await surface.fill('x²e3+y^2')
  check('modified ambiguous 3D expression cannot save',await btn(editor,'Save changes').isDisabled()&&await surface.getAttribute('aria-invalid')==='true'&&/full exponent/.test(await surface.locator('..').getByRole('alert').textContent()))
  await surface.fill('z = x^23+y^2')
  check('pasted height equation keeps only the expression in the field',await surface.inputValue()==='x^23+y^2')
  await btn(editor,'Save changes').click();await editor.waitFor({state:'hidden'})
  await until(()=>peerExpression(v3,'x^23+y^2'),'peer explicit surface conversion')
  await until(async()=>storedExpression(await lesson(),v3)==='x^23+y^2','durable converted 3D expression',60000)
  check('explicit 3D editor conversion reaches peer and durable lesson',true)
  await stack.restartBackend()
  await p.reload();await student.p.reload()
  await card(p,v1).waitFor();await card(p,v3).waitFor();await card(student.p,v1).waitFor();await card(student.p,v3).waitFor()
  check('cold restart reconstructs the legacy 2D and explicit 3D without reinterpretation',storedExpression(await lesson(),v1)==='x²³'&&storedExpression(await lesson(),v3)==='x^23+y^2')
  await card(p,v1).screenshot({path:join(evidence,'legacy-v1-cold.png')})
  await card(p,v3).screenshot({path:join(evidence,'explicit-3d-cold.png')})
  await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click()
  const dl=p.waitForEvent('download');await p.getByRole('dialog',{name:'Export board'}).getByRole('button',{name:/Export PDF/}).click()
  const pdf=join(evidence,'cold-legacy-board.pdf');await(await dl).saveAs(pdf);await p.keyboard.press('Escape')
  const pdftext=execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8',timeout:15000})
  execFileSync('pdftoppm',['-f','1','-l','1','-png','-scale-to','1200',pdf,join(evidence,'cold-legacy-board')],{timeout:20000})
  check('ordinary PDF produced from the cold room and no external model or browser error',(await stat(pdf)).size>1000&&pdftext.includes('Disposable Legacy Notation')&&external.length===0&&errors.length===0&&student.requests.length===0)
  console.log('NOTATION_AUTHORING_BROWSER_PASS',checks.length)
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
