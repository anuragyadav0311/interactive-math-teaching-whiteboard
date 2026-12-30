/** P02: compiled real first preview, explicit checked placement, native
 * graph undo/redo, cold lesson and actual export paths. All synthetic. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,stat,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {privatePlotToSpec} from '../frontend/src/assistance/plotPreview.ts'
import {parseExpression,evaluateIn} from '../frontend/src/graph/expr.ts'
import {buildGraphOverlaySvg} from '../frontend/src/services/graphRaster.ts'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[],external=[];let browser
const watchdog=setTimeout(async()=>{console.error('precision browser deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},330000).unref()
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
const check=(name,yes)=>{console.log(yes?'PASS':'FAIL',name);assert(yes,name);checks.push(name)}
const until=async(fn,name,ms=24000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+name)}
const approx=(a,b)=>Math.abs(a-b)<1e-8
const residual='(x^2+10^17)-10^17=1'
const surface='z=(10^20+x+2*y)-10^20'
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_TIDY:'0',ASSISTANCE_PRACTICE:'0',ASSISTANCE_PROVIDER_CONFIG_JSON:''})
  await stack.start({frontendMode:'fastapi'})
  const evidence=process.env.INKPLOT_PRECISION_EVIDENCE??join(stack.runDir,'precision');await mkdir(evidence,{recursive:true})
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-background-networking','--disable-breakpad','--disable-crash-reporter','--enable-unsafe-swiftshader','--use-angle=swiftshader']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'Fixture-Precision-2026!'})
  const owner=await user('Synthetic precision teacher','precision-teacher@example.com'),guest=await user('Synthetic precision student','precision-student@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable P02 precision classroom',subject:'Mathematics'})
  const invitation=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invitation.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  const open=async(actor)=>{
    const context=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true})
    const p=await context.newPage(),frames=[],responses=[],requests=[]
    p.setDefaultTimeout(22000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin===stack.webUrl||u.protocol==='blob:'||u.protocol==='data:')return r.continue();external.push(u.origin);return r.abort()})
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
    p.on('request',r=>{if(r.url().includes('/assistance/v1/'))requests.push(new URL(r.url()).pathname)})
    p.on('response',r=>{if(r.url().includes('/assistance/v1/')&&r.request().method()==='POST')void r.json().then(v=>responses.push(v)).catch(()=>{})})
    await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(f=>f.payload?.joinReady),'actual joined classroom')
    return {p,frames,responses,requests}
  }
  const host=await open(owner),peer=await open(guest),p=host.p
  const panel=p.getByRole('dialog',{name:'Private math assistance'}),answer=panel.getByRole('region',{name:'Final answer'}),share=panel.getByRole('region',{name:'Share checked content'}),review=share.getByRole('region',{name:'Exact public preview'})
  const card=(page,g)=>page.locator(g.kind==='scene-3d'?`article[data-graph3d-card="${g.id}"]`:`article[data-graph-id="${g.id}"]`)
  const latest=(mark,status,revision)=>host.responses.slice(mark).findLast(r=>r.outcome?.status===status&&(!revision||r.revision?.reason===revision))
  const lesson=async()=>{const response=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});if(response.status===404)return null;assert(response.ok);return response.json()}
  const openDraft=async(text,op,vars='x',domain='reals')=>{
    await btn(p,'AI tools').click();await panel.waitFor()
    await panel.getByLabel('Private formula').fill(text);await panel.getByLabel('Variables',{exact:true}).fill(vars);await panel.getByLabel('Operation',{exact:true}).selectOption(op);await panel.getByLabel('Real domain').selectOption(domain)
    if(domain==='rectangle')for(const [name,value] of [['Lower bound','-2'],['Upper bound','2'],['Second lower bound','-2'],['Second upper bound','2']])await panel.getByLabel(name,{exact:true}).fill(value)
    const mark=host.responses.length
    await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    await btn(panel,op==='create_graph'?'Create graph':'Solve & graph').click()
    return mark
  }
  const values=(spec,points)=>points.map(bindings=>{
    const source=spec.kind==='scene-3d'?spec.definition.objects[0].expression:spec.definition.curves[0].expression
    const variables=spec.kind==='scene-3d'?['x','y']:[spec.definition.curves[0].independentVariable??'x']
    return evaluateIn(parseExpression(source,[],{variables}).ast,bindings)
  })
  const add=async()=>{const mark=host.responses.length;await btn(share,'Add graph').click();await review.waitFor()
    const ticket=await until(()=>host.responses.slice(mark).findLast(r=>r.projection==='graph'&&r.items),'fresh public graph ticket')
    const graph=JSON.parse(ticket.items[0].payload);check('graph ticket strips private markers and preserves native expression',!ticket.items[0].payload.includes('"markers"')&&await card(peer.p,graph).count()===0)
    await btn(review,'Confirm Add graph').click();await card(peer.p,graph).waitFor()
    await until(()=>peer.frames.slice().reverse().find(f=>f.type==='GRAPH_CREATED'&&f.payload.graph.id===graph.id),'actual public graph acknowledgement')
    await until(async()=>(await lesson())?.graphs.some(g=>g.id===graph.id),'actual durable graph',65000)
    return graph
  }
  let mark=await openDraft(residual,'solve_and_graph')
  await answer.waitFor();await panel.locator('[data-private-preview]').waitFor()
  const checked=await until(()=>latest(mark,'exact_checked'),'checked roots'),first=await until(()=>latest(mark,'plot_only'),'first preview receipt')
  const at=[{x:-2.5},{x:-1},{x:1},{x:2.5}]
  check('first actual preview agrees with independently checked roots before optional recheck',checked.outcome.claims[0].roots.map(r=>r.value).join(',')==='-1,1'&&values(privatePlotToSpec(first.outcome.plot).spec,at).every((v,i)=>approx(v,[5.25,0,0,5.25][i]))&&await peer.p.locator('article[data-graph-id]').count()===0)
  await panel.locator('[data-private-preview]').scrollIntoViewIfNeeded()
  await panel.locator('[data-private-preview]').screenshot({path:join(evidence,'first-checked-root-preview.png')})
  await btn(panel,'Check graph').click()
  const recheck=await until(()=>latest(mark,'plot_only','graph'),'independent graph receipt')
  check('optional actual graph recheck is separately unchanged',recheck.revision.disposition==='unchanged'&&recheck.revision.provider_attempts===0&&values(privatePlotToSpec(recheck.outcome.plot).spec,at).every((v,i)=>approx(v,[5.25,0,0,5.25][i])))
  const graph=await add();await btn(p,'Close inspector').click()
  check('native peer and saved graph preserve the verified stable residual',values(graph,at).every((v,i)=>approx(v,[5.25,0,0,5.25][i]))&&values((await lesson()).graphs.find(g=>g.id===graph.id),at).every((v,i)=>approx(v,[5.25,0,0,5.25][i])))
  await btn(p,'Board menu').click();await p.getByText('Undo graph: add graph',{exact:true}).click()
  await until(async()=>await card(peer.p,graph).count()===0,'peer graph undo');await until(async()=>{const state=await lesson();return state&&!state.graphs.some(g=>g.id===graph.id)},'durable graph undo',65000)
  await btn(p,'Board menu').click();await p.getByText('Redo graph: add graph',{exact:true}).click();await card(peer.p,graph).waitFor()
  await until(async()=>(await lesson())?.graphs.some(g=>g.id===graph.id),'durable redo',65000)
  check('undo and redo retain exact restored native graph identity and math',values((await lesson()).graphs.find(g=>g.id===graph.id),at).every((v,i)=>approx(v,[5.25,0,0,5.25][i])))
  mark=await openDraft('((x+10^17)-10^17)/x=1','solve_and_graph')
  await answer.waitFor();const refusal=await until(()=>latest(mark,'no_suitable_graph'),'honest precision refusal')
  await panel.getByText('The graph loses precision. You can still share the checked answer.',{exact:true}).first().waitFor()
  check('unverifiable guarded graph withheld while answer remains shareable',refusal.outcome.reason==='precision_loss'&&await btn(share,'Add graph').count()===0&&await btn(share,'Add answer').isEnabled()&&await panel.locator('[data-private-preview]').count()===0)
  await btn(p,'Close inspector').click()
  mark=await openDraft(surface,'create_graph','x,y','rectangle')
  await panel.locator('[data-private-preview]').waitFor()
  const sceneFirst=await until(()=>latest(mark,'plot_only'),'actual first height surface')
  const coords=[{x:-2,y:2},{x:2,y:-2},{x:0,y:1},{x:1,y:0}]
  check('actual first asymmetric 3D preview correct before optional recheck',values(privatePlotToSpec(sceneFirst.outcome.plot).spec,coords).every((v,i)=>approx(v,[2,-2,2,1][i])))
  await btn(panel,'Check graph').click();const sceneRecheck=await until(()=>latest(mark,'plot_only','graph'),'actual independent 3D recheck')
  check('actual 3D recheck independently unchanged',sceneRecheck.revision.disposition==='unchanged'&&values(privatePlotToSpec(sceneRecheck.outcome.plot).spec,coords).every((v,i)=>approx(v,[2,-2,2,1][i])))
  const scene=await add();await btn(p,'Close inspector').click()
  check('public native 3D surface is the same verified rectangle and asymmetric plane',values(scene,coords).every((v,i)=>approx(v,[2,-2,2,1][i])))
  await stack.restartBackend();await p.reload();await peer.p.reload()
  await card(p,graph).waitFor();await card(p,scene).waitFor();await card(peer.p,graph).waitFor();await card(peer.p,scene).waitFor()
  const saved=await lesson(),savedGraph=saved.graphs.find(g=>g.id===graph.id),savedScene=saved.graphs.find(g=>g.id===scene.id)
  check('actual cold restart reconstructs both native objects with proven values',values(savedGraph,at).every((v,i)=>approx(v,[5.25,0,0,5.25][i]))&&values(savedScene,coords).every((v,i)=>approx(v,[2,-2,2,1][i])))
  await card(p,graph).screenshot({path:join(evidence,'native-cold-residual.png')});await card(p,scene).screenshot({path:join(evidence,'native-cold-scene.png')})
  // Board export currently exposes PDF only. Exercise its production graph
  // SVG overlay from the actual durable native object, and browser rasterize
  // that exact SVG into a PNG (no new public export button).
  const svg=buildGraphOverlaySvg({width:960,height:720,placements:[{spec:savedGraph,x:0,y:0,scale:2}]})
  assert(svg.startsWith('<svg')&&svg.includes('<path'))
  await writeFile(join(evidence,'native-export-overlay.svg'),svg)
  const raster=await p.evaluate(async svg=>{const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);await img.decode();const c=document.createElement('canvas');c.width=960;c.height=720;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);let ink=0;const d=ctx.getImageData(0,0,c.width,c.height).data;for(let i=0;i<d.length;i+=4)if(d[i+3]>0&&d[i+2]>d[i]+30&&d[i+2]>d[i+1]+10)ink++;return {png:c.toDataURL('image/png').split(',')[1],ink}},svg)
  await writeFile(join(evidence,'native-export-overlay.png'),Buffer.from(raster.png,'base64'))
  check('ordinary production SVG overlay and real browser PNG raster contain curve ink',svg.includes('<path')&&raster.ink>30)
  await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click()
  const dl=p.waitForEvent('download',{timeout:60000});await p.getByRole('dialog',{name:'Export board'}).getByRole('button',{name:/Export PDF/}).click()
  const pdf=join(evidence,'native-cold-board.pdf');await(await dl).saveAs(pdf)
  const text=execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8',timeout:20000})
  execFileSync('pdftoppm',['-f','1','-l','1','-png','-scale-to','1400',pdf,join(evidence,'native-cold-board')],{timeout:30000})
  check('actual cold native board PDF contains classroom identity, no runtime or external/provider calls',(await stat(pdf)).size>1000&&text.includes('Disposable P02 precision classroom')&&errors.length===0&&external.length===0&&peer.requests.length===0)
  console.log('PRECISION_FIRST_PREVIEW_BROWSER_PASS',checks.length)
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
