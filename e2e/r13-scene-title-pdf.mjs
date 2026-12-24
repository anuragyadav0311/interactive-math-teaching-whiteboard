// Actual website title editor, room authority and integrated PDF output.
// All data and accounts are disposable; managed headless Chromium only.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {isDeepStrictEqual} from 'node:util'
import {execFileSync} from 'node:child_process'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {createDefaultScene3D} from '../frontend/src/graph3d/spec.ts'
import {fitToRange} from '../frontend/src/graph3d/camera.ts'
import {createCurve,createGraphSpec} from '../frontend/src/graph/spec.ts'

const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack()
const btn=(page,name)=>page.getByRole('button',{name,exact:true})
const card=page=>page.locator('[data-graph3d-card]').first()
const name=page=>card(page).locator('.graph3d-name')
const input=page=>card(page).getByRole('textbox',{name:'3D graph name',exact:true})
const until=async(f,ms=8000)=>{const deadline=Date.now()+ms;do{try{const result=await f();if(result)return result}catch{}await sleep(40)}while(Date.now()<deadline);return false}
const check=(label,value,details={})=>{console.log(value?'PASS':'FAIL',label,JSON.stringify(details));assert(value,label)}
let browser
const stopper=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},6*60_000).unref()

try{
 await stack.start({frontendMode:'fastapi'})
 const folder=process.env.INKPLOT_R13_EVIDENCE??join(stack.runDir,'r13');await mkdir(folder,{recursive:true})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-breakpad','--disable-crash-reporter']})
 const req=(method,path,token,body)=>apiRequest(stack.apiUrl,method,path,{token,body})
 const register=(n,e)=>req('POST','/auth/register',undefined,{name:n,email:e,password:'Disposable-Classroom-43!'})
 const owner=await register('Synthetic geometry teacher','r13-teacher@example.com')
 const student=await register('Synthetic geometry student','r13-student@example.com')
 const room=await req('POST','/rooms',owner.access_token,{name:'Three Dimensional Geometry',subject:'Mathematics'})
 const invite=await req('POST','/rooms/'+room.id+'/invitations',owner.access_token,{})
 await req('POST','/rooms/join',student.access_token,{token:invite.token})
 await req('POST','/rooms/'+room.id+'/members/'+student.user.id+'/admit',owner.access_token,{})
 // Place the fixture below the fixed drawing-properties/selection inspector
 // HUD, so every title edit exercises the genuine unobstructed hit target.
 const solid=createDefaultScene3D({x:75,y:210,width:520,height:420,zIndex:10})
 const flat=createGraphSpec({curves:[createCurve(0,'x^2-3')],placement:{x:690,y:210,width:470,height:420,zIndex:11}})
 const eq={id:'fixture-title-equation',type:'equation',latex:'y=mx+c',x:690,y:705,scale:1,rotation:0}
 const lessonPath='/rooms/'+room.id+'/lesson'
 await req('PUT',lessonPath,owner.access_token,{schema_version:3,base_revision:0,elements:[],equations:[eq],graphs:[solid,flat],graph_annotations:[]})
 async function open(actor){
  const p=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true,reducedMotion:'reduce'})
  p.setDefaultTimeout(12000)
  const received=[],sent=[],errors=[]
  p.on('pageerror',error=>errors.push(error.message))
  p.on('websocket',ws=>{
   const record=(target,{payload})=>{if(typeof payload==='string')try{const f=JSON.parse(payload);if(f.type==='GRAPH_UPDATED'||f.type==='BOARD_SNAPSHOT')target.push({type:f.type,graph:f.payload?.graph,joinReady:f.payload?.joinReady})}catch{}}
   ws.on('framereceived',f=>record(received,f));ws.on('framesent',f=>record(sent,f))
  })
  await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),actor.access_token)
  await p.goto(stack.webUrl+'/classroom/'+room.room_code)
  await card(p).locator('.graph3d-viewport[data-graph3d-status=ready]').waitFor()
  return {p,received,sent,errors}
 }
 const h=await open(owner),g=await open(student)
 const titleUpdates=(actor)=>actor.sent.filter(f=>f.type==='GRAPH_UPDATED'&&f.graph?.id===solid.id)
 const current=async()=>req('GET',lessonPath,owner.access_token).then(l=>l.graphs.find(x=>x.id===solid.id))
 const originalStored=await current()
 const assertTitle=async title=>until(async()=>((await name(h.p).textContent())?.trim()===title)&&((await name(g.p).textContent())?.trim()===title))
 const graphName='Paraboloid study'
 check('existing legacy title is derived in both real browser tabs',await assertTitle('3D: surface'))
 check('viewer has no title edit button or input',await card(g.p).getByRole('button',{name:/Edit 3D graph name/}).count()===0&&await input(g.p).count()===0)
 const viewBox=()=>card(h.p).locator('.graph3d-viewport').boundingBox()
 const before=await viewBox()
 await name(h.p).click();await input(h.p).fill(graphName)
 await card(h.p).locator('.graph-card-header').screenshot({path:join(folder,'title-editor.png')})
 check('inline editing leaves the actual plot dimensions unchanged',JSON.stringify(await viewBox())===JSON.stringify(before))
 await input(h.p).press('Enter')
 check('Enter commits the clicked default title and synchronizes to viewer',await assertTitle(graphName))
 check('title uses one actual graph write and no geometry mutation',await until(()=>titleUpdates(h).length===1),{count:titleUpdates(h).length})
 const first=titleUpdates(h)[0].graph
 const firstAccepted=await until(()=>g.received.find(f=>f.type==='GRAPH_UPDATED'&&f.graph?.id===solid.id&&f.graph.title===graphName)?.graph)
 check('first rename receives an authoritative shared canonical graph',Boolean(firstAccepted))
 check('rename sends existing graph definition and placement, not a duplicate',first.id===solid.id&&JSON.stringify(first.placement)===JSON.stringify(solid.placement)&&JSON.stringify(first.definition.objects)===JSON.stringify(solid.definition.objects),{id:first.id})
 const base=titleUpdates(h).length
 await name(h.p).click();await input(h.p).fill('Cancelled title');await input(h.p).press('Escape')
 check('Escape cancels the name and does not send a graph update',await assertTitle(graphName)&&titleUpdates(h).length===base)
 await name(h.p).click();await input(h.p).fill('x'.repeat(81));await input(h.p).press('Enter')
 check('invalid overlong title stays in editor and never writes',await input(h.p).getAttribute('aria-invalid')==='true'&&titleUpdates(h).length===base)
 await input(h.p).press('Escape')
 await name(h.p).click();await input(h.p).fill('  Bowl exercise  ');await input(h.p).press('Tab')
 check('blur commits a valid trimmed name to latest revision',await assertTitle('Bowl exercise')&&await until(()=>titleUpdates(h).length===base+1))
 async function history(label,expected){
  await btn(h.p,'Board menu').click()
  await h.p.locator('.workspace-board-menu[data-open="true"]').getByText(label,{exact:true}).click()
  check(label+' restores canonical title in both tabs',await assertTitle(expected))
 }
 await history('Undo graph: rename 3d graph',graphName)
 await history('Redo graph: rename 3d graph','Bowl exercise')
 const permission='/rooms/'+room.id+'/members/'+student.user.id+'/permissions'
 await req('PATCH',permission,owner.access_token,{can_write:true})
 check('admitted writer can now click the real title',await until(()=>card(g.p).getByRole('button',{name:/Edit 3D graph name/}).count()))
 // Keep the teacher's already-open geometry dialog on its previous title
 // while the admitted writer changes the name from the actual live card.
 await btn(card(h.p),'More 3D graph actions').click()
 await h.p.getByRole('menuitem',{name:'Edit 3D graph',exact:true}).click()
 const editor=h.p.locator('dialog.graph-editor-dialog[open]');await editor.waitFor()
 const beforeStaleGeometry=titleUpdates(h).length
 await name(g.p).click();await input(g.p).fill('Writer’s bowl');await input(g.p).press('Enter')
 check('authorized participant title uses existing shared revision path',await assertTitle('Writer’s bowl')&&await until(()=>titleUpdates(g).length===1))
 await btn(editor,'Save changes').click()
 const stayed=await assertTitle('Writer’s bowl');const additional=titleUpdates(h).slice(beforeStaleGeometry).map(f=>f.graph);const accepted=titleUpdates(g)[0].graph
 check('an already-open older geometry editor cannot overwrite a newer authorized name',
  stayed&&additional.length===0,{stayed,additional:additional.map(g=>({title:g.title,camera:g.definition.camera,nonCameraDefinitionEqual:isDeepStrictEqual({...g.definition,camera:null},{...accepted.definition,camera:null}),placementEqual:isDeepStrictEqual(g.placement,accepted.placement)})),priorCamera:accepted.definition.camera})

 const clearInspector=async page=>{
  // A selected graph can expose both the general and graph-specific panels.
  // Dismiss only genuinely visible/hittable Close inspector controls.
  for(let i=0;i<3;i++){
   const point=await page.evaluate(()=>[...document.querySelectorAll('button[aria-label="Close inspector"]')].flatMap(n=>{
    const r=n.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2
    return r.width>0&&r.height>0&&n.contains(document.elementFromPoint(x,y))?[{x,y}]:[]
   })[0])
   if(!point)return
   await page.mouse.click(point.x,point.y)
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  }
 }
 await clearInspector(h.p)
 // A real changed geometry draft is not discarded when the only newer
 // revision was the other writer's title. The newest title survives, and
 // the edited exact equation is accepted once rather than silently lost.
 await btn(card(h.p),'More 3D graph actions').click()
 await h.p.getByRole('menuitem',{name:'Edit 3D graph',exact:true}).click();await editor.waitFor()
 const expression=editor.getByRole('textbox',{name:/Expression for Surface 1/})
 await expression.fill('x^2 + y^2 + 1')
 const receivedBefore=h.received.length
 await name(g.p).click();await input(g.p).fill('Writer’s final bowl');await input(g.p).press('Enter')
 check('a newer authorized title arrives while the teacher has a changed geometry draft',await assertTitle('Writer’s final bowl'))
 const editAt=titleUpdates(h).length
 await btn(editor,'Save changes').click()
 const geometryEdit=await until(()=>titleUpdates(h).slice(editAt).find(f=>f.graph.title==='Writer’s final bowl'&&f.graph.definition.objects[0].expression==='x^2 + y^2 + 1'))
 check('real edited stale-title geometry sends current name and intended equation exactly once',
  geometryEdit&&titleUpdates(h).length===editAt+1&&await until(()=>g.received.some(f=>f.graph?.title==='Writer’s final bowl'&&f.graph.definition.objects[0].expression==='x^2 + y^2 + 1')),
  {name:geometryEdit?.graph.title,expression:geometryEdit?.graph.definition.objects[0].expression,received:h.received.length-receivedBefore})
 await clearInspector(h.p)
 await btn(card(h.p),'More 3D graph actions').click()
 await h.p.getByRole('menuitem',{name:'Edit 3D graph',exact:true}).click();await editor.waitFor()
 await expression.fill('x^2 + y^2');await btn(editor,'Save changes').click()
 check('restoring the intended original equation keeps the newest title',await until(()=>g.received.some(f=>f.graph?.title==='Writer’s final bowl'&&f.graph.definition.objects[0].expression==='x^2 + y^2')))
 await clearInspector(h.p);await clearInspector(g.p)
 await name(g.p).click();await input(g.p).fill('Revoked draft')
 const guestBefore=titleUpdates(g).length
 await req('PATCH',permission,owner.access_token,{can_write:false})
 check('write revocation retires open title editor and draft',await until(async()=>await input(g.p).count()===0&&await card(g.p).getByRole('button',{name:/Edit 3D graph name/}).count()===0))
 check('revoked draft creates no update and canonical title stays',titleUpdates(g).length===guestBefore&&await assertTitle('Writer’s final bowl'))
 await name(h.p).click();await input(h.p).fill('   ');await input(h.p).press('Enter')
 check('blank input restores old derived default without a fake title',await assertTitle('3D: surface'))
 await name(h.p).click();await input(h.p).fill('<em>Literal title</em>');await input(h.p).press('Enter')
 check('actual title is escaped plain text, never a rendered markup element',
   await assertTitle('<em>Literal title</em>')&&await name(h.p).locator('em').count()===0&&await name(g.p).locator('em').count()===0)
 await name(h.p).click();await input(h.p).fill(graphName);await input(h.p).press('Enter')
 check('final visible title synchronized',await assertTitle(graphName))
 check('saved authorized title appears in the official disposable lesson',await until(async()=>{
  const save=btn(h.p,'Save now');if(await save.isVisible())await save.click()
  return (await current())?.title===graphName
 },20000))
 const stored=await current()
 // Legacy lesson PUT stores absent optional defaults; the first authorized
 // graph update adds label:null and constructions:[] via existing server
 // canonicalization. Check that these and only these defaults differ from
 // the preceding raw lesson; then compare exact accepted server definitions.
 const legacy=structuredClone(originalStored.definition)
 if(!('constructions' in legacy))legacy.constructions=[]
 for(const object of legacy.objects)if(!('label' in object))object.label=null
 check('stored name preserves pre-rename mathematics and exact accepted authoritative definition and placement',
  stored.title===graphName&&isDeepStrictEqual(stored.placement,originalStored.placement)&&
  isDeepStrictEqual(firstAccepted.definition,legacy)&&isDeepStrictEqual(stored.definition,firstAccepted.definition),
  {revision:stored.meta.revision,acceptedCanonicalEquality:isDeepStrictEqual(stored.definition,firstAccepted.definition),legacyDefaultOnly:isDeepStrictEqual(firstAccepted.definition,legacy),placementEqual:isDeepStrictEqual(stored.placement,originalStored.placement)})
 await h.p.reload();await g.p.reload()
 check('real reload restores the same name in both browsers',await assertTitle(graphName))
 // Fit the actual teacher graph before this representative export, rather
 // than silently changing the user's chosen camera inside the PDF exporter.
 // Keep the real blue surface away from the viewport edges.
 await btn(card(h.p),'Fit the 3D scene to its range').click()
 const measuredFit=await until(()=>card(h.p).locator('.graph3d-canvas').evaluate(el=>{
  const c=document.createElement('canvas');c.width=el.width;c.height=el.height
  const ctx=c.getContext('2d');ctx.drawImage(el,0,0);const d=ctx.getImageData(0,0,c.width,c.height).data
  let x0=c.width,x1=0,y0=c.height,y1=0,n=0
  for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){let i=(y*c.width+x)*4
   if(d[i+2]>85&&d[i+2]>d[i+1]*1.35&&d[i+2]>d[i]*1.5){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);n++}}
  const r={n,left:x0/c.width,right:x1/c.width,top:y0/c.height,bottom:y1/c.height}
  return n>1000&&r.left>.02&&r.right<.98&&r.top>.02&&r.bottom<.98?r:false
 }))
 check('actual teacher-selected fitted camera shows the whole real surface',measuredFit,measuredFit)
 await h.p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 await until(async()=>{const graph=await current();return graph?.presentationCamera})
 const beforePdf=await current()
 // Capture the actual Canvas text calls while rendering the untouched PDF.
 // The original drawing operation remains in place; screenshots are rendered
 // from the downloaded PDF, not a generated design mock-up.
 await h.p.evaluate(()=>{
  window.__r13Text=[];window.__r13Positions=[];window.__r13Plots=[]
  const proto=CanvasRenderingContext2D.prototype,original=proto.fillText,draw=proto.drawImage
  const ids=new WeakMap();let nextId=0
  const canvasId=ctx=>{if(!ids.has(ctx.canvas))ids.set(ctx.canvas,++nextId);return ids.get(ctx.canvas)}
  proto.fillText=function(text,x,y,...args){
   const t=this.getTransform(),point=new DOMPoint(x,y).matrixTransform(t)
   window.__r13Text.push(String(text));window.__r13Positions.push({text:String(text),x:point.x,y:point.y,font:this.font,scale:t.a,canvas:canvasId(this)})
   return original.call(this,text,x,y,...args)
  }
  proto.drawImage=function(source,...args){
   if(source instanceof HTMLCanvasElement&&args.length===4){
    const [x,y,w,h]=args,t=this.getTransform(),p=new DOMPoint(x,y).matrixTransform(t)
    window.__r13Plots.push({x:p.x,y:p.y,w:w*t.a,h:h*t.d,sourceW:source.width,sourceH:source.height,canvas:canvasId(this)})
   }
   return draw.call(this,source,...args)
  }
 })
 for(const theme of ['dark','light']){
  if(await h.p.locator('html').getAttribute('data-theme')!==theme){
   const menu=h.p.locator('.classroom-header-menu > summary')
   if(!await h.p.locator('.classroom-header-menu[open]').count())await menu.click()
   await btn(h.p,'Switch to '+theme+' theme').click();await h.p.locator('html[data-theme="'+theme+'"]').waitFor()
   if(await h.p.locator('.classroom-header-menu[open]').count())await menu.click()
  }
  await card(h.p).locator('.graph-card-header').screenshot({path:join(folder,theme+'-saved-name.png')})
  await h.p.evaluate(()=>{window.__r13Text=[];window.__r13Positions=[];window.__r13Plots=[]})
  await btn(h.p,'Board menu').click();await h.p.getByText('Export board…',{exact:true}).click()
  const dialog=h.p.getByRole('dialog',{name:'Export board'}),download=h.p.waitForEvent('download',{timeout:45000})
  await dialog.getByRole('button',{name:/Export PDF/}).click()
  const file=await download,pdf=join(folder,theme+'-integrated-title.pdf');await file.saveAs(pdf);await h.p.keyboard.press('Escape')
  const text=execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8'}),drawn=await h.p.evaluate(()=>window.__r13Text)
  const {positions,plots}=await h.p.evaluate(()=>({positions:window.__r13Positions,plots:window.__r13Plots}))
  const title=positions.find(row=>row.text===graphName),equation=positions.find(row=>row.text==='Equation: z = x^2 + y^2'),range=positions.find(row=>row.text.startsWith('Range: x ∈ [-3, 3]'))
  const actualPlot=plots.find(p=>p.canvas===title?.canvas&&p.x<=title.x&&p.x+p.w>title.x&&p.y>title.y&&p.y+p.h<equation.y&&p.w>300&&Math.abs(p.y-title.y-6*title.scale)<.05)
  const gap=actualPlot&&{titleBaselineToPlot:(actualPlot.y-title.y)/title.scale,plotToTextTop:(equation.y-actualPlot.y-actualPlot.h)/equation.scale-13}
  check(theme+' actual exported card has readable 14/13px title/math with tight 6/3px plot gaps and only two footer rows',
    title&&equation&&range&&actualPlot&&gap&&Math.abs(gap.titleBaselineToPlot-6)<.05&&Math.abs(gap.plotToTextTop-3)<.05&&
    /^bold 14px/.test(title.font)&&/^13px/.test(equation.font)&&title.y<equation.y&&equation.y<range.y&&range.y-equation.y<40&&
    drawn.filter(line=>/^Equation:|^Range:/.test(line)).length===2&&
    drawn.every(line=>!/^Figure |custom (?:preview|view)|^(?:Perspective|Orthographic)$/i.test(line))&&/InkPlot.*Three Dimensional Geometry/.test(text),{title,equation,range,actualPlot,gap})
  execFileSync('pdftoppm',['-png','-scale-to','1400','-singlefile',pdf,join(folder,theme+'-integrated-title')],{timeout:20000})
 }
 const exactAfter=await current()
 check('both PDF exports leave the exact stored scene unchanged',isDeepStrictEqual(exactAfter,beforePdf))
 const archived=await req('POST',lessonPath+'/archive',owner.access_token,{archived:true})
 check('lesson archive retains name without altering graph',archived.archived===true)
 await h.p.reload();await g.p.reload()
 check('archived lesson real reload still renders saved name on both devices',await assertTitle(graphName))
 check('no browser exceptions during title and PDF workflow',h.errors.length===0&&g.errors.length===0,{host:h.errors,guest:g.errors})
 // Render two differently colored mathematical objects in the actual PDF.
 // Real left legend strokes and the actual neighboring 2D SVG use the
 // same printed visual style, with each source color attached to its math.
 await h.p.close();await g.p.close()
 const multiRoom=await req('POST','/rooms',owner.access_token,{name:'Surface and Curve Classroom',subject:'Mathematics'})
 const multi={...createDefaultScene3D({x:75,y:70,width:620,height:460,zIndex:10}),title:'Surface & curve study'}
 multi.definition.objects[0].style.color='#2563eb'
 multi.definition.objects.push({id:'obj_curve',kind:'curve',x:'2*cos(t)',y:'2*sin(t)',z:'t/3',
  tRange:{min:0,max:6.28},samples:200,visible:true,style:{color:'#dc2626',opacity:1,wireframe:false}})
 multi.presentationCamera=fitToRange(multi.definition.range,multi.definition.camera,multi.placement.width/multi.placement.height)
 multi.presentationRevision=1
 const curves=[createCurve(0,'x^2-3'),createCurve(1,'sin(x)')];curves[0].style.color='#2563eb';curves[1].style.color='#dc2626'
 const multiFlat=createGraphSpec({curves,placement:{x:770,y:70,width:500,height:460,zIndex:11}})
 await req('PUT','/rooms/'+multiRoom.id+'/lesson',owner.access_token,{schema_version:3,base_revision:0,elements:[],equations:[],graphs:[multi,multiFlat],graph_annotations:[]})
 const mp=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true,reducedMotion:'reduce'})
 mp.setDefaultTimeout(15000);const multiErrors=[];mp.on('pageerror',error=>multiErrors.push(error.message))
 await mp.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),owner.access_token)
 await mp.goto(stack.webUrl+'/classroom/'+multiRoom.room_code);await card(mp).locator('.graph3d-viewport[data-graph3d-status=ready]').waitFor()
 await mp.evaluate(()=>{
  window.__pdfChips=[];window.__pdfRows=[];window.__printed2D=[]
  const proto=CanvasRenderingContext2D.prototype,text=proto.fillText,begin=proto.beginPath,move=proto.moveTo,line=proto.lineTo,stroke=proto.stroke,draw=proto.drawImage
  const paths=new WeakMap()
  proto.fillText=function(value,x,y,maxWidth){
   const t=this.getTransform(),p=new DOMPoint(x,y).matrixTransform(t)
   window.__pdfRows.push({text:String(value),x:p.x,y:p.y,scale:t.a,font:this.font,maxWidth:this.measureText(String(value)).width*t.a,boundedWidth:maxWidth*t.a})
   return maxWidth===undefined?text.call(this,value,x,y):text.call(this,value,x,y,maxWidth)
  }
  proto.beginPath=function(){paths.set(this,[]);return begin.call(this)}
  proto.moveTo=function(x,y){const points=paths.get(this);if(points?.length<3)points.push({kind:'M',x,y});return move.call(this,x,y)}
  proto.lineTo=function(x,y){const points=paths.get(this);if(points?.length<3)points.push({kind:'L',x,y});return line.call(this,x,y)}
  proto.stroke=function(...args){
   const points=paths.get(this)
   if(points?.length===2&&points[0].kind==='M'&&points[1].kind==='L'&&points[1].x-points[0].x===12&&points[1].y===points[0].y&&this.lineWidth===2.5){
    const t=this.getTransform(),from=new DOMPoint(points[0].x,points[0].y).matrixTransform(t),to=new DOMPoint(points[1].x,points[1].y).matrixTransform(t)
    window.__pdfChips.push({color:this.strokeStyle,x:from.x,y:from.y,endX:to.x,endY:to.y,scale:t.a,lineWidth:this.lineWidth})
   }
   return stroke.apply(this,args)
  }
  proto.drawImage=function(image,...args){
   if(image instanceof HTMLImageElement&&image.src.startsWith('data:image/svg+xml;charset=utf-8,')){
    const markup=decodeURIComponent(image.src.split(',').slice(1).join(','))
    if(markup.includes('export-plot-clip')){
     const doc=new DOMParser().parseFromString(markup,'image/svg+xml'),card=doc.querySelector('svg > rect')
     const legends=[...doc.querySelectorAll('line[stroke-width="2.5"]')].map(n=>({color:n.getAttribute('stroke'),x1:Number(n.getAttribute('x1')),x2:Number(n.getAttribute('x2')),value:n.nextElementSibling?.textContent,font:n.nextElementSibling?.getAttribute('font-family'),fontSize:Number(n.nextElementSibling?.getAttribute('font-size')),textX:Number(n.nextElementSibling?.getAttribute('x'))}))
     window.__printed2D.push({card:{fill:card?.getAttribute('fill'),border:card?.getAttribute('stroke'),radius:card?.getAttribute('rx')},legends})
    }
   }
   return draw.call(this,image,...args)
  }
 })
 for(const theme of ['dark','light']){
  if(await mp.locator('html').getAttribute('data-theme')!==theme){
   const menu=mp.locator('.classroom-header-menu > summary');await menu.click()
   await btn(mp,'Switch to '+theme+' theme').click();await mp.locator('html[data-theme="'+theme+'"]').waitFor()
   if(await mp.locator('.classroom-header-menu[open]').count())await menu.click()
  }
  await mp.evaluate(()=>{window.__pdfChips=[];window.__pdfRows=[];window.__printed2D=[]})
  await btn(mp,'Board menu').click();await mp.getByText('Export board…',{exact:true}).click()
  const dlg=mp.getByRole('dialog',{name:'Export board'}),download=mp.waitForEvent('download',{timeout:45000})
  await dlg.getByRole('button',{name:/Export PDF/}).click()
  const pdf=join(folder,theme+'-multiple-source-colors.pdf');await (await download).saveAs(pdf);await mp.keyboard.press('Escape')
  const {chips,rows,printed2D}=await mp.evaluate(()=>({chips:window.__pdfChips,rows:window.__pdfRows,printed2D:window.__printed2D}))
  const title=rows.find(r=>r.text===multi.title),surface=rows.find(r=>r.text==='Equations: z = x^2 + y^2'),curve=rows.find(r=>r.text==='(2*cos(t), 2*sin(t), t/3)'),range=rows.find(r=>r.text.startsWith('Range: '))
  const matching=(r,color)=>chips.filter(c=>c.color===color&&Math.abs(c.y+3*c.scale-r.y)<.01&&Math.abs(c.endX+4*c.scale-r.x)<.01&&c.endX<r.x&&c.lineWidth===2.5)
  const flatPrint=printed2D[0],flatLegends=flatPrint?.legends??[]
  check(theme+' actual side-by-side 3D and 2D PDF uses the same left legend lines for exact source colors, ordered title/equations/range and matching print style',
    title&&surface&&curve&&range&&title.y<surface.y&&surface.y<curve.y&&curve.y<range.y&&
    matching(surface,'#2563eb').length===1&&matching(curve,'#dc2626').length===1&&
    chips.filter(c=>['#2563eb','#dc2626'].includes(c.color)).length===2&&
    printed2D.length===1&&flatLegends.length===2&&flatLegends.every((l,i)=>l.color===['#2563eb','#dc2626'][i]&&Math.abs(l.x2-l.x1-12)<.01&&Math.abs(l.textX-l.x2-4)<.01&&l.font==='Helvetica, Arial, sans-serif'&&l.fontSize===12)&&
    flatPrint.card.fill===(theme==='dark'?'#20232a':'#ffffff')&&flatPrint.card.border===(theme==='dark'?'#626a79':'#cbd5e1')&&flatPrint.card.radius==='10'&&
    /Helvetica, Arial, sans-serif/i.test(surface.font)&&rows.every(r=>!/^(?:Perspective|Orthographic)$|custom (?:view|preview)/i.test(r.text)),
    {title,surface,curve,range,chips,printed2D})
  assert.match(execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8'}),/InkPlot.*Surface and Curve Classroom/)
  execFileSync('pdftoppm',['-png','-scale-to','1400','-singlefile',pdf,join(folder,theme+'-multiple-source-colors')],{timeout:20000})
 }
 check('multi-object browser export leaves no errors and source object styles and placements unchanged',
  multiErrors.length===0&&isDeepStrictEqual((await req('GET','/rooms/'+multiRoom.id+'/lesson',owner.access_token)).graphs.map(g=>g.placement),[multi.placement,multiFlat.placement])&&
  isDeepStrictEqual((await req('GET','/rooms/'+multiRoom.id+'/lesson',owner.access_token)).graphs[0].definition.objects.map(o=>o.style),multi.definition.objects.map(o=>o.style)),{multiErrors})
 await mp.close()

}finally{clearTimeout(stopper);await browser?.close();await stack.stop()}
