import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {createCurve,createGraphSpec} from '../frontend/src/graph/spec.ts'
import {createDefaultScene3D} from '../frontend/src/graph3d/spec.ts'
import {fitToRange} from '../frontend/src/graph3d/camera.ts'
import {buildSceneCaption} from '../frontend/src/services/scene3dRaster.ts'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack();let browser
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
try{
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 // Verify the actual standalone narrow SVG, not just a string match. The
 // equation/range labels remain readable even within a legacy 100px
 // caption width, with no camera filler or glyphs escaping its panel.
 const narrow=createDefaultScene3D(),narrowCamera={...narrow.definition.camera,projection:'orthographic'}
 const svgPage=await browser.newPage({viewport:{width:320,height:480}})
 await svgPage.setContent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="500">'+buildSceneCaption(narrow,{x:0,y:0,width:100,height:0},narrowCamera)+'</svg>')
 const narrowResult=await svgPage.evaluate(()=>[...document.querySelectorAll('svg text')].map(el=>{const box=el.getBBox();return {text:el.textContent,x:box.x,right:box.x+box.width,font:parseFloat(getComputedStyle(el).fontSize)}}))
 assert(narrowResult.some(row=>row.text.startsWith('Equation:')&&row.font>=12&&row.x>=9&&row.right<=91)&&narrowResult.some(row=>row.text.startsWith('Range:'))&&!narrowResult.some(row=>/Orthographic|Perspective/.test(row.text)),'narrow SVG must preserve readable math labels without camera filler: '+JSON.stringify(narrowResult))
 assert(narrowResult.every(row=>row.x>=9&&row.right<=91),'narrow generated SVG text must remain within the caption: '+JSON.stringify(narrowResult))
 console.log('actual 100px SVG caption retains readable math labels and bounded text',narrowResult.filter(row=>/^(Equation|Range):/.test(row.text)))
 await svgPage.close()
 const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'Fixture teacher',email:'r11pdfsynthetic@example.com',password:'Disposable-Export-42!'}})
 const req=(m,p,body)=>apiRequest(stack.apiUrl,m,p,{token:owner.access_token,body})
 const room=await req('POST','/rooms',{name:'3D Geometry Classroom',subject:'Mathematics'})
 const solid={...createDefaultScene3D({x:60,y:60,zIndex:10}),title:'Quadratic bowl'}
 const bottom=solid.placement.y+solid.placement.height
 const two=createGraphSpec({curves:[createCurve(0,'x^2-3')],placement:{x:60,y:bottom+12,width:solid.placement.width,height:300,zIndex:11}})
 const right=createGraphSpec({curves:[createCurve(0,'sin(x)')],placement:{x:solid.placement.x+solid.placement.width+12,y:60,width:330,height:solid.placement.height+300+12,zIndex:12}})
 const equation={id:'r11-eq',type:'equation',latex:'y=mx+c',x:60,y:bottom+330,scale:1,rotation:0}
 await req('PUT','/rooms/'+room.id+'/lesson',{schema_version:3,base_revision:0,elements:[],equations:[equation],graphs:[solid,two,right],graph_annotations:[]})
 const p=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true})
 p.setDefaultTimeout(12000)
 const errors=[];p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),owner.access_token)
 await p.goto(stack.webUrl+'/classroom/'+room.room_code)
 await p.locator('.equation-card-toolbar').waitFor()
 await p.locator('.graph3d-viewport[data-graph3d-status=ready]').waitFor()
 const folder=process.env.INKPLOT_R11_PDF_EVIDENCE??join(stack.runDir,'r11-pdf');await mkdir(folder,{recursive:true})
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
 console.log('R11 crowded PDF and equation toolbar: dark and light actual output; graph/equation data unchanged')
 await p.close()
 // Four touching 2D obstacles enclose this 3D scene. Its continuation must
 // be a visually distinct matching scene thumbnail and details below the
 // board, not an ambiguous text box beside an unrelated plot.
 const enclosed={...createDefaultScene3D({x:500,y:500,zIndex:10}),title:'Enclosed bowl'},eb=enclosed.placement
 const surrounding=[{x:0,y:0,width:1500,height:488},{x:0,y:eb.y+eb.height+12,width:1500,height:500},
  {x:0,y:488,width:488,height:eb.height+24},{x:eb.x+eb.width+12,y:488,width:500,height:eb.height+24}]
  .map((placement,index)=>createGraphSpec({curves:[createCurve(0,['sin(x)','x^2-3','x','cos(x)'][index])],placement:{...placement,zIndex:11+index}}))
 const reversed={...createDefaultScene3D({x:-80,y:-120,zIndex:10}),title:'Near paraboloid'},far={...createDefaultScene3D({x:1450,y:920,zIndex:20}),title:'Far paraboloid'}
 const far2d=createGraphSpec({curves:[createCurve(0,'sin(x)')],placement:{x:3550,y:-80,width:330,height:300,zIndex:11}})
 // The synthetic saved views are fitted on purpose. Export still consumes
 // the actual chosen camera; this fixture avoids showing a deliberately
 // clipped initial viewpoint in representative continuation screenshots.
 for (const spec of [enclosed,reversed,far]) {
  spec.presentationCamera=fitToRange(spec.definition.range,spec.definition.camera,spec.placement.width/spec.placement.height)
  spec.presentationRevision=1
 }
 async function exportFixture(name,specs,theme,range){
  const r=await req('POST','/rooms',{name,subject:'Mathematics'})
  await req('PUT','/rooms/'+r.id+'/lesson',{schema_version:3,base_revision:0,elements:[],equations:[],graphs:specs,graph_annotations:[]})
  const page=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true});page.setDefaultTimeout(15000)
  const err=[];page.on('pageerror',e=>err.push(e.message));await page.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),owner.access_token)
  await page.goto(stack.webUrl+'/classroom/'+r.room_code);await page.locator('[data-graph3d-card]').first().waitFor()
  if(await page.locator('html').getAttribute('data-theme')!==theme){const menu=page.locator('.classroom-header-menu > summary');await menu.click();await btn(page,'Switch to '+theme+' theme').click();await page.locator('html[data-theme="'+theme+'"]').waitFor();if(await page.locator('.classroom-header-menu[open]').count())await menu.click()}
  // Observe real PDF raster text without replacing rendering. Each named
  // continuation must keep the same title and associated geometry text.
  await page.evaluate(()=>{window.__scenePDFText=[];const draw=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(text,...args){window.__scenePDFText.push(String(text));return draw.call(this,text,...args)}})
  const output=async(stem,subset)=>{
   await page.evaluate(()=>window.__scenePDFText=[])
   await btn(page,'Board menu').click();await page.getByText('Export board…',{exact:true}).click()
   const dlg=page.getByRole('dialog',{name:'Export board'}),done=page.waitForEvent('download',{timeout:60000})
   if(subset){await dlg.getByRole('radio',{name:/Page range/}).check();await dlg.getByLabel('From page').fill(String(subset));await dlg.getByLabel('To page').fill(String(subset))}
   await dlg.getByRole('button',{name:/Export PDF/}).click();const path=join(folder,stem+'.pdf');await (await done).saveAs(path);await page.keyboard.press('Escape')
   const info=execFileSync('pdfinfo',[path],{encoding:'utf8'}),text=execFileSync('pdftotext',['-layout',path,'-'],{encoding:'utf8'}),count=Number(/^Pages:\s+(\d+)/m.exec(info)?.[1])
   assert.match(text,new RegExp('InkPlot.*'+name));assert(count>=1&&count<=12)
   const printed=await page.evaluate(()=>window.__scenePDFText)
   if(!subset)for(const spec of specs.filter(g=>g.kind==='scene-3d')){
    assert(printed.includes(spec.title),'PDF must draw exact saved figure title '+spec.title)
    assert(printed.some(line=>line.includes('z = x^2 + y^2')),'complete mathematical definition')
   }
   assert(printed.every(line=>!/^Figure |custom (?:view|preview)|^(?:Perspective|Orthographic)$/i.test(line)),'no generic primary figure labels')
   console.log(stem,'actual named figure text and bounded pages',{titles:printed.filter(t=>specs.some(g=>g.title===t)),continuations:printed.filter(t=>t.startsWith('Continuation')),count})
   execFileSync('pdftoppm',['-png','-scale-to','1100',path,join(folder,stem)],{timeout:30000})
   return {text,count}
  }
  const result=await output(theme+'-'+(specs.length===5?'enclosed':'tiled'))
  if(range){
   const matches=result.text.split('\f').map((text,index)=>({text,index:index+1})).filter(({text})=>/F2 plot [\d,–-]+; details [\d,–-]+/.test(text))
   assert(result.count>1&&matches.length>1,'3D Figure 2 spans more than one real PDF page')
   const link=/F2 plot [\d,–-]+; details [\d,–-]+/.exec(matches[0].text)[0]
   assert.match(link,/details \d+$/,'generated details must be wholly in one actual physical tile')
   assert(matches.every(({text})=>text.includes(link)))
   const subset=await output(theme+'-tiled-selected',matches.at(-1).index)
   assert.equal(subset.count,1);assert(subset.text.includes(link));assert.match(subset.text,/board page/)
   console.log(theme,'actual multi-page matching plot/detail cross-references, selected board page retains reference',{pages:result.count,link,matchingPages:matches.map(m=>m.index),selected:matches.at(-1).index})
  }else console.log(theme,'actual enclosed figure PDF, inspected matching-scene continuation raster',result.count)
  const persisted=await req('GET','/rooms/'+r.id+'/lesson');assert.equal(persisted.graphs.length,specs.length)
  assert.deepEqual(persisted.graphs.map(g=>g.placement),specs.map(g=>g.placement))
  assert.deepEqual(persisted.graphs.filter(g=>g.kind==='scene-3d').map(g=>g.title),specs.filter(g=>g.kind==='scene-3d').map(g=>g.title))
  assert.deepEqual(err,[]);await page.close()
 }
 for(const theme of ['dark','light']){
  await exportFixture('Enclosed Geometry Classroom',[enclosed,...surrounding],theme,false)
  await exportFixture('Tiled Geometry Classroom',[far,reversed,far2d],theme,true)
 }
}finally{await browser?.close();await stack.stop()}
