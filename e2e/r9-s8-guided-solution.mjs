/** Guided exact solution: teacher-approved graph, then fresh answer below it.
 * Disposable isolated room; typed and synthetic private local image, no OCR/API. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const deadline=setTimeout(async()=>{console.error('Guided solution deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},240000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=16000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
try{
  const ordinaryEnv=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...ordinaryEnv(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'1',ASSISTANCE_INK:'1',ASSISTANCE_TIDY:'1',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticGuided42!'})
  const owner=await user('Synthetic solution owner','solution-owner@example.com'),guest=await user('Synthetic solution participant','solution-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable solution review',subject:'Mathematics'})
  const invitation=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invitation.token})
  await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true}})
  const open=async(actor)=>{
    const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'}),frames=[],responses=[],requests=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push({url:new URL(r.url()).pathname,method:r.method(),body:r.postData()}))
    p.on('response',r=>{if(r.url().includes('/assistance/v1/')&&r.request().method()==='POST')void r.json().then(v=>responses.push(v)).catch(()=>{})})
    await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'joined classroom')
    return {p,frames,responses,requests}
  }
  const host=await open(owner),peer=await open(guest),p=host.p
  const panel=p.getByRole('dialog',{name:'Private math assistance'}),share=panel.getByRole('region',{name:'Share checked content'}),review=share.getByRole('region',{name:'Exact public preview'}),progress=share.getByRole('status',{name:'Guided solution progress'})
  const graphs=peer.p.locator('article[data-graph-view]'),equations=peer.p.locator('.equation-card')
  const before=()=>({graphs:graphs.count(),equations:equations.count()})
  const openTools=async()=>{await btn(p,'AI tools').click();await panel.waitFor()}
  const checked=async(formula,expected,image=false)=>{
    if(!image)await panel.getByLabel('Private formula').fill(formula)
    else assert.equal(await panel.getByLabel('Private formula').inputValue(),formula)
    await panel.getByLabel('Operation',{exact:true}).selectOption('solve_and_graph')
    await panel.getByLabel('Real domain').selectOption('reals')
    await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    check((image?'Reviewed image':'Typed')+' still requires explicit interpretation confirmation',await panel.getByRole('region',{name:'Final answer'}).count()===0)
    await btn(panel,'Solve & graph').click()
    await panel.getByRole('region',{name:'Final answer'}).waitFor();await panel.locator('[data-private-preview]').waitFor();await share.waitFor()
    check((image?'Reviewed image':'Typed')+' has the exact expected independently checked roots and validated private plot',await panel.locator('.assist-final').textContent()===expected&&await btn(share,'Review graph + checked answer').isEnabled())
  }
  const latestReview=async(projection,from)=>until(()=>host.responses.slice(from).findLast(r=>r.projection===projection&&Array.isArray(r.items)),'exact '+projection+' ticket')
  const pair=async(count,{lost=false,discard=false}={})=>{
    const mark=host.responses.length
    await btn(share,'Review graph + checked answer').click();await review.waitFor()
    const gr=await latestReview('graph',mark),g=JSON.parse(gr.items[0].payload)
    await progress.getByText(/1 of 2/).waitFor()
    check('graph and answer stay private until graph confirmation',await graphs.count()===count&&await equations.count()===count&&gr.items.length===1&&gr.items[0].kind==='graph')
    if(lost){
      let accepted=false
      await p.route('**/assistance/v1/place',async route=>{await route.fetch();accepted=true;await route.abort('failed')},{times:1})
      await btn(review,'Confirm Add graph').click()
      await until(()=>accepted&&graphs.count().then(n=>n===count+1),'accepted graph with lost response')
      await btn(review,'Retry same confirmation').waitFor()
      check('lost graph response never auto-shares or advances to answer',await equations.count()===count&&host.responses.slice(mark).filter(r=>r.projection==='answer'&&r.items).length===0)
      await btn(review,'Retry same confirmation').click()
    }else await btn(review,'Confirm Add graph').click()
    await progress.getByText(/2 of 2/).waitFor();await btn(review,'Confirm Add answer').waitFor()
    const ar=await latestReview('answer',mark),a=JSON.parse(ar.items[0].payload)
    await until(async()=>await graphs.count()===count+1,'ordinary graph reaches participant')
    check('answer preview is anchored below the exact ordinary graph, not shared yet',ar.items[0].kind==='equation'&&a.x===g.placement.x&&a.y>=g.placement.y+g.placement.height+32&&await equations.count()===count,{graph:g.placement,answer:{x:a.x,y:a.y}})
    if(discard){
      await btn(review,'Discard private preview').click();await review.waitFor({state:'hidden'})
      check('discard answer leaves the acknowledged graph intact; answer still private',await graphs.count()===count+1&&await equations.count()===count&&await btn(share,'Review checked answer below graph').isEnabled())
      await btn(share,'Review checked answer below graph').click();await btn(review,'Confirm Add answer').waitFor()
      const again=await until(()=>host.responses.slice(mark).findLast(r=>r.projection==='answer'&&r.ticket_id!==ar.ticket_id&&r.items),'fresh exact answer ticket')
      const b=JSON.parse(again.items[0].payload)
      check('retry creates a fresh answer review at the retained graph anchor',b.x===a.x&&b.y>=g.placement.y+g.placement.height+32)
    }
    await btn(review,'Confirm Add answer').click();await progress.getByText('Graph and answer both acknowledged live').waitFor()
    await until(async()=>await equations.count()===count+1,'ordinary answer reaches participant')
    check('one ordinary graph and one ordinary answer accepted; no duplicate or mixed-layer claim',await graphs.count()===count+1&&await equations.count()===count+1&&peer.frames.map(JSON.parse).filter(f=>f.type==='GRAPH_CREATED'&&f.payload?.graph?.id===g.id).length===1)
    await btn(review,'Done').click()
    await btn(p,'AI tools').click();await panel.waitFor({state:'hidden'})
  }
  const diagnosticOnly=process.env.INKPLOT_S8_CALCULUS_DIAGNOSTIC_ONLY==='1',baseline=diagnosticOnly?0:2
  if(!diagnosticOnly){
  await openTools();await checked('x^2-5*x+6=0','2, 3');await pair(0,{lost:true})
  await openTools()
  await btn(panel,'Use a private local image').click()
  const visual=p.getByRole('region',{name:'Private visual source editor'});await visual.waitFor()
  // A real synthetic image of a single equation, with no personal data. No
  // automatic reading provider is configured; the teacher transcribes it.
  const encoded=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=360;c.height=96;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,360,96);ctx.fillStyle='#111';ctx.font='32px sans-serif';ctx.fillText('x² − 9 = 0',24,60);return c.toDataURL('image/png').split(',')[1]})
  const beforeImage=host.requests.length
  await visual.getByLabel('Choose private image').setInputFiles({name:'synthetic-equation.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')})
  await visual.locator('[data-private-crop-canvas]').waitFor()
  await visual.getByRole('checkbox',{name:/Keep this crop/}).check()
  await btn(visual,'Confirm crop and review reading').click()
  await visual.getByLabel('Editable visual reading').waitFor()
  check('image reading is honestly manual; no crop upload or connected OCR',await visual.getByText(/Automatic image reading is not configured/).count()===1&&await btn(visual,'Use reviewed formula').isDisabled())
  await visual.getByLabel('Editable visual reading').fill('x^2-9=0')
  await visual.getByRole('checkbox',{name:/compared the crop/}).check()
  await btn(visual,'Use reviewed formula').click();await visual.waitFor({state:'detached'})
  check('private crop bytes released before typed mathematical checker',await p.locator('[data-private-crop-canvas]').count()===0&&host.requests.slice(beforeImage).every(r=>!r.body?.includes('data:image')&&!r.body?.includes(encoded)))
  await checked('x^2-9=0','-3, 3',true);await pair(1,{discard:true})
  await until(async()=>{const response=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});if(!response.ok)return false;const saved=await response.json();return saved.graphs?.length===2&&saved.equations?.length===2},'ordinary autosave of both guided pairs',70000)
  check('both exact pairs durable through normal classroom autosave; participant never receives a private workspace',await btn(peer.p,'AI tools').count()===0&&peer.requests.every(r=>!r.url.includes('/assistance/v1/'))&&errors.length===0)
  }
  // Calculus graphs follow the same explicit two-object guide. Unlike an
  // equation solution set, derivative/stationary answer is ordinary editable
  // text; private point overlays never enter a public graph spec.
  const evidence=process.env.INKPLOT_S8_CALCULUS_EVIDENCE??join(stack.runDir,'calculus-guided');await mkdir(evidence,{recursive:true})
  const lesson=async()=>{const r=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});return r.ok?r.json():null}
  const calculusPair=async(formula,operation,count,expectedExpressions,expectedText,previous=null)=>{
    await openTools();const mark=host.responses.length
    await panel.getByLabel('Private formula').fill(formula);await panel.getByLabel('Operation',{exact:true}).selectOption(operation);await panel.getByLabel('Real domain').selectOption('reals')
    await btn(panel,'Review interpretation').click();await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    await btn(panel,operation==='differentiate'?'Differentiate':'Find critical points').click();await panel.getByRole('region',{name:'Final answer'}).waitFor()
    assert.equal(await graphs.count(),count);assert.equal(await panel.getByRole('region',{name:'Private graph preview'}).count(),0)
    await btn(panel,operation==='differentiate'?'Preview original and derivative':'Preview function and critical points').click();await panel.getByRole('region',{name:'Private graph preview'}).waitFor()
    const acquire=async()=>{const reply=p.waitForResponse(r=>r.url().includes('/assistance/v1/placement_preview')&&r.request().method()==='POST');await btn(share,'Review graph + checked answer').click();const response=await reply,body=await response.json();console.log('CALCULUS_GRAPH_PREVIEW_RECEIPT',JSON.stringify({operation,status:response.status(),code:body.detail?.code??null,ordinaryGraphs:(await lesson())?.graphs?.length,ordinaryText:(await lesson())?.elements?.filter(e=>!e.isDeleted&&e.type==='text').length}));return {status:response.status(),body}}
    let received=await acquire()
    if(received.status===409&&received.body.detail?.code==='ASSISTANCE_BOARD_UNSETTLED'&&previous){
      check('ordinary live/durable uncertainty refuses the next graph without sharing it',await graphs.count()===count&&await review.count()===0)
      await until(async()=>{const l=await lesson();return l&&l.graphs?.some(g=>g.id===previous.g.id)&&previous.ids.every(id=>l.elements?.some(e=>e.id===id&&!e.isDeleted))},'previous exact calculus native objects durable before new review',70000)
      // Fresh independently admitted viewer gets the actual authoritative live
      // snapshot, not the teacher's local rendered objects. Compare it with
      // actual persisted receipt to identify the exact uncertain layer/fields.
      const observer=await open(guest),frame=observer.frames.map(JSON.parse).findLast(x=>x.type==='BOARD_SNAPSHOT'),disk=await lesson(),live=frame?.payload
      const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v)??'null'
      const diff=(a,b)=>{const aa=Object.fromEntries((a??[]).map(x=>[x.id,x])),bb=Object.fromEntries((b??[]).map(x=>[x.id,x]));return [...new Set([...Object.keys(aa),...Object.keys(bb)])].flatMap(id=>{if(!aa[id]||!bb[id])return [{id,missingLive:!aa[id],missingDisk:!bb[id]}];const fields=[...new Set([...Object.keys(aa[id]),...Object.keys(bb[id])])].filter(k=>canonical(aa[id][k])!==canonical(bb[id][k]));return fields.length?[{id,fields:fields.map(k=>({key:k,live:aa[id][k],durable:bb[id][k]}))}]:[]})}
      console.log('CALCULUS_RECOVERY_EXACT',JSON.stringify({recovery:live?.recovery,lessonRevision:disk.revision,elementDiff:diff(live?.elements,disk.elements),equationDiff:diff(live?.equations,disk.equations),graphDiff:diff(live?.graphs,disk.graphs),markDiff:diff(live?.graphAnnotations,disk.graph_annotations)}));await observer.p.close()
      received=await acquire()
    }
    assert.equal(received.status,200,`Exact calculus graph acquisition ${received.body.detail?.code??'unknown'}`);await review.waitFor()
    const gr=await latestReview('graph',mark),g=JSON.parse(gr.items[0].payload)
    check('calculus '+operation+' exact public review is private until separate graph approval and contains only native curves',await graphs.count()===count&&g.definition.curves.map(c=>c.expression).join('|')===expectedExpressions.join('|')&&!(g.definition.constructions??[]).length&&!gr.items[0].payload.includes('markers'))
    await btn(review,'Confirm Add graph').click();await progress.getByText(/2 of 2/).waitFor();await btn(review,'Confirm Add answer').waitFor()
    const ar=await latestReview('answer',mark),items=ar.items.map(i=>JSON.parse(i.payload)),ids=items.map(x=>x.id)
    await until(()=>graphs.count().then(n=>n===count+1),'calculus ordinary graph ACK')
    const beforeAnswer=peer.frames.map(JSON.parse).filter(f=>f.type==='BOARD_UPDATE')
    check('calculus checked native text is still private after graph ACK, until second approval',ar.items.every(i=>i.kind==='text')&&items[0].x===g.placement.x&&items[0].y>=g.placement.y+g.placement.height+32&&expectedText.every(t=>items.some(x=>x.text.includes(t)))&&beforeAnswer.every(f=>!(f.payload.elements??[]).some(e=>ids.includes(e.id))))
    await btn(review,'Confirm Add answer').click();await progress.getByText('Graph and answer both acknowledged live').waitFor()
    await until(()=>peer.frames.map(JSON.parse).find(f=>f.type==='BOARD_UPDATE'&&ids.every(id=>(f.payload.elements??[]).some(x=>x.id===id&&!x.isDeleted))),'separately confirmed calculus native text ACK')
    await btn(review,'Done').click();await btn(p,'AI tools').click();await panel.waitFor({state:'hidden'})
    return {g,ids,items,privateIds:host.responses.slice(mark).flatMap(v=>[v.job_id,v.ticket_id,v.request_id]).filter(Boolean)}
  }
  const derivative=await calculusPair('x^2','differentiate',baseline,['x^2','2*x'],['2*x'])
  // The independent cold reader proves the source of the previously observed
  // false recovery state is resolved, not merely hidden by retrying a ticket.
  const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v)??'null'
  const prior=await until(async()=>{const disk=await lesson();return disk?.graphs?.some(g=>canonical(g)===canonical(derivative.g))&&derivative.items.every(item=>disk.elements?.some(row=>canonical(row)===canonical(item)))&&disk},'exact committed derivative graph and indexed text durable',70000)
  const observer=await open(guest),snapshot=observer.frames.map(JSON.parse).findLast(x=>x.type==='BOARD_SNAPSHOT')?.payload
  try{
    check('cold independently joined participant has exact durable native text metadata and coherent authoritative ordering before next calculus review',snapshot?.recovery?.uncertainLayers?.length===0&&canonical(snapshot.elements)===canonical(prior.elements)&&canonical(snapshot.equations)===canonical(prior.equations)&&canonical(snapshot.graphs)===canonical(prior.graphs)&&canonical(snapshot.graphAnnotations)===canonical(prior.graph_annotations),{uncertainLayers:snapshot?.recovery?.uncertainLayers,revision:prior.revision,indices:derivative.items.map(item=>item.index)})
  }finally{await observer.p.close()}
  const critical=await calculusPair('x^3-3*x','critical_points',baseline+1,['x^3-3*x'],['Stationary points','maximum','minimum'],derivative)
  const criticalCard=p.locator(`article[data-graph-id="${critical.g.id}"]`)
  const editMark=peer.frames.length;await btn(criticalCard,'Edit graph').click();const editor=p.locator('dialog.graph-editor-dialog[open]');await editor.locator('input.graph-label-input').first().fill('Checked critical function');await btn(editor,'Save changes').click()
  await until(()=>peer.frames.slice(editMark).map(JSON.parse).some(f=>f.type==='GRAPH_UPDATED'&&f.payload?.graph?.id===critical.g.id&&JSON.stringify(f.payload.graph).includes('Checked critical function')),'ordinary accepted calculus graph edit')
  const undoMark=peer.frames.length;await btn(p,'Board menu').click();await p.getByText('Undo graph: edit graph',{exact:true}).click()
  await until(()=>peer.frames.slice(undoMark).map(JSON.parse).some(f=>f.type==='GRAPH_UPDATED'&&f.payload?.graph?.id===critical.g.id&&!JSON.stringify(f.payload.graph).includes('Checked critical function')),'ordinary calculus graph edit undo')
  const redoMark=peer.frames.length;await btn(p,'Board menu').click();await p.getByText('Redo graph: edit graph',{exact:true}).click();await until(()=>peer.frames.slice(redoMark).map(JSON.parse).some(f=>f.type==='GRAPH_UPDATED'&&f.payload?.graph?.id===critical.g.id&&JSON.stringify(f.payload.graph).includes('Checked critical function')),'ordinary calculus graph edit redo')
  const saved=await until(async()=>{const l=await lesson();return l&&l.graphs?.length===baseline+2&&l.graphs.some(g=>g.id===critical.g.id&&JSON.stringify(g).includes('Checked critical function'))&&[...derivative.ids,...critical.ids].every(id=>l.elements?.some(e=>e.id===id&&!e.isDeleted))&&l},'exact edited calculus graphs and separately approved native answers durable',70000)
  check('ordinary edit/undo/redo and autosave preserve both calculus graphs, prior two graphs and all separately approved answers',saved.equations.length===baseline&&saved.graphs.some(g=>g.id===derivative.g.id&&g.definition.curves.length===2))
  await peer.p.reload();await peer.p.locator(`article[data-graph-id="${critical.g.id}"]`).waitFor();await peer.p.locator(`article[data-graph-id="${derivative.g.id}"]`).waitFor();assert.equal(await graphs.count(),baseline+2)
  await p.reload();await p.locator(`article[data-graph-id="${critical.g.id}"]`).waitFor();await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click();const exportDlg=p.getByRole('dialog',{name:'Export board'}),download=p.waitForEvent('download');await exportDlg.getByRole('button',{name:/Export PDF/}).click();const pdf=join(evidence,'public-calculus-board.pdf');await (await download).saveAs(pdf);await p.keyboard.press('Escape')
  const text=execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8',timeout:15000});execFileSync('pdftoppm',['-f','1','-l','1','-png','-scale-to','1300',pdf,join(evidence,'public-calculus-board')],{timeout:20000})
  check('actual reloaded calculus classroom exports ordinary saved board PDF without private job/ticket IDs',text.includes('Disposable solution review')&&[...derivative.privateIds,...critical.privateIds].every(id=>!text.includes(id))&&errors.length===0)
  console.log('Guided solution '+checks.length+'/'+checks.length)
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
