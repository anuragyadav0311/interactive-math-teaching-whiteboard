import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {createCurve,createGraphSpec} from '../frontend/src/graph/spec.ts'
import {createDefaultScene3D} from '../frontend/src/graph3d/spec.ts'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack();let browser
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
try{
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'Fixture teacher',email:'r10pdfsynthetic@example.com',password:'Disposable-Export-42!'}})
 const req=(m,p,body)=>apiRequest(stack.apiUrl,m,p,{token:owner.access_token,body})
 const room=await req('POST','/rooms',{name:'3D Geometry Classroom',subject:'Mathematics'})
 const solid=createDefaultScene3D({x:60,y:60,zIndex:10})
 const bottom=solid.placement.y+solid.placement.height
 const two=createGraphSpec({curves:[createCurve(0,'x^2-3')],placement:{x:60,y:bottom+12,width:solid.placement.width,height:300,zIndex:11}})
 const right=createGraphSpec({curves:[createCurve(0,'sin(x)')],placement:{x:solid.placement.x+solid.placement.width+340,y:bottom+80,width:330,height:280,zIndex:12}})
 const equation={id:'r10-eq',type:'equation',latex:'y=mx+c',x:solid.placement.x+solid.placement.width+70,y:200,scale:1,rotation:0}
 await req('PUT','/rooms/'+room.id+'/lesson',{schema_version:3,base_revision:0,elements:[],equations:[equation],graphs:[solid,two,right],graph_annotations:[]})
 const p=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true})
 p.setDefaultTimeout(12000)
 const errors=[];p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),owner.access_token)
 await p.goto(stack.webUrl+'/classroom/'+room.room_code)
 await p.locator('.equation-card-toolbar').waitFor()
 await p.locator('.graph3d-viewport[data-graph3d-status=ready]').waitFor()
 const folder=process.env.INKPLOT_R10_PDF_EVIDENCE??join(stack.runDir,'r10-pdf');await mkdir(folder,{recursive:true})
 const scene=p.locator('[data-graph3d-card]').first(),canvas=scene.locator('.graph3d-canvas')
 const blueBounds=()=>canvas.evaluate(el=>{
  const c=document.createElement('canvas');c.width=el.width;c.height=el.height
  const ctx=c.getContext('2d');ctx.drawImage(el,0,0)
  const d=ctx.getImageData(0,0,c.width,c.height).data
  let x0=c.width,x1=0,y0=c.height,y1=0,n=0
  for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
   const i=(y*c.width+x)*4
   if(d[i+2]>85 && d[i+2]>d[i+1]*1.35 && d[i+2]>d[i]*1.5){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);n++}
  }
  return {n,x0:x0/c.width,x1:x1/c.width,y0:y0/c.height,y1:y1/c.height}
 })
 const initial=await blueBounds()
 await btn(scene,'Fit the 3D scene to its range').click();await sleep(450)
 const fitted=await blueBounds()
 assert(fitted.n>1000&&fitted.x0>.02&&fitted.y0>.02&&fitted.x1<.98&&fitted.y1<.98,'whole surface fitted: '+JSON.stringify(fitted))
 await btn(scene,'Zoom in').click();await sleep(450)
 const zoomed=await blueBounds()
 assert(zoomed.n>fitted.n && zoomed.x0>.005&&zoomed.y0>.005&&zoomed.x1<.995&&zoomed.y1<.995,'first zoom should grow without cropping: '+JSON.stringify(zoomed))
 await btn(scene,'Fit the 3D scene to its range').click();await sleep(450)
 console.log('actual surface pixels: initial, fitted, first zoom',initial,fitted,zoomed)

 for(const theme of ['dark','light']){
  if(await p.locator('html').getAttribute('data-theme')!==theme){
   const menu=p.locator('.classroom-header-menu > summary')
   if(!await p.locator('.classroom-header-menu[open]').count())await menu.click()
   await btn(p,'Switch to '+theme+' theme').click()
   await p.locator('html[data-theme="'+theme+'"]').waitFor()
   if(await p.locator('.classroom-header-menu[open]').count())await menu.click()
  }
  const toolbar=p.locator('.equation-card-toolbar'),grip=toolbar.locator('.equation-drag-handle')
  assert.equal((await grip.textContent()).trim(),'Move')
  await sleep(350)
  const hit=await grip.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})
  assert(hit,'actual Move grip is unobstructed, not merely present in the DOM')
  const actionStyle=await toolbar.locator('.equation-card-actions').evaluate(el=>({
   divider:getComputedStyle(el).borderInlineStartWidth,padding:getComputedStyle(el).paddingInlineStart,
   gap:getComputedStyle(el).gap}))
  assert.deepEqual(actionStyle,{divider:'0px',padding:'0px',gap:'2px'})
  // The visual divider was redundant, not the keyboard focus indicator.
  await grip.focus();await p.keyboard.press('Tab');await p.keyboard.press('Shift+Tab')
  const focus=await grip.evaluate(el=>({focused:document.activeElement===el,visible:el.matches(':focus-visible'),
   width:getComputedStyle(el).outlineWidth,style:getComputedStyle(el).outlineStyle}))
  assert.deepEqual(focus,{focused:true,visible:true,width:'2px',style:'solid'})
  await grip.evaluate(el=>el.blur())
  console.log(theme,'no divider; actual keyboard focus remains',actionStyle,focus)
  const colors=await toolbar.evaluate(el=>({bg:getComputedStyle(el).backgroundColor,fg:getComputedStyle(el).color}))
  const screenshot=join(folder,theme+'-equation-toolbar.png')
  const bounds=await toolbar.evaluate(el=>({bar:el.getBoundingClientRect().toJSON(),card:el.closest('.equation-card').getBoundingClientRect().toJSON()}))
  const {bar:a,card:b}=bounds,x=Math.max(0,Math.min(a.x,b.x)-6),y=Math.max(0,Math.min(a.y,b.y)-6)
  await p.screenshot({path:screenshot,clip:{x,y,width:Math.max(a.right,b.right)-x+6,height:Math.max(a.bottom,b.bottom)-y+6}})
  console.log(theme,'real unobstructed equation toolbar + card',colors)
  await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click()
  const dlg=p.getByRole('dialog',{name:'Export board'}),done=p.waitForEvent('download',{timeout:45000})
  await dlg.getByRole('button',{name:/Export PDF/}).click()
  const file=await done,path=join(folder,theme+'-collision.pdf');await file.saveAs(path);await p.keyboard.press('Escape')
  const title=execFileSync('pdftotext',[path,'-'],{encoding:'utf8'});assert.match(title,/InkPlot.*3D Geometry Classroom/)
  execFileSync('pdftoppm',['-png','-scale-to','1200','-singlefile',path,join(folder,theme+'-collision')],{timeout:20000})
  console.log(theme,'actual PDF exported with classroom header and raster')
 }
 assert.deepEqual(errors,[])
 const lesson=await req('GET','/rooms/'+room.id+'/lesson')
 assert.equal(lesson.graphs.length,3)
 assert.equal(lesson.equations.length,1)
 console.log('R10 PDF and equation toolbar: dark and light actual output; graph/equation data unchanged')
}finally{await browser?.close();await stack.stop()}
