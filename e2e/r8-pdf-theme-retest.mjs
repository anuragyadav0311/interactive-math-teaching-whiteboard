/** Actual built product and PDF raster, with neutral/color ink, opaque graph,
 * live approved logo, image, equation and explicit white-paper export. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createGraphSpec, createCurve } from '../frontend/src/graph/spec.ts'
import { createDefaultScene3D } from '../frontend/src/graph3d/spec.ts'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
import { eulerEquation, equationGreen, readPpm } from './lib/pdfRaster.mjs'
const { chromium,webkit }=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack();let browser
const engine=process.env.R8_PDF_ENGINE??'chromium'
const btn=(scope,name)=>scope.getByRole('button',{name,exact:true})
const base={angle:0,backgroundColor:'transparent',fillStyle:'solid',strokeStyle:'solid',roughness:0,opacity:100,groupIds:[],frameId:null,roundness:null,seed:81,version:1,versionNonce:2,isDeleted:false,boundElements:null,updated:1700000000000,link:null,locked:false}
const pen=(id,x,y,width,strokeColor,index,customData={})=>({...base,id,x,y,width,height:20,strokeColor,index,strokeWidth:8,type:'freedraw',points:[[0,0],[width*.25,7],[width*.5,14],[width*.75,20],[width,15]],pressures:[],simulatePressure:true,lastCommittedPoint:null,customData})
const countPixels=(ppm,dark)=>{
 let neutral=0,picture=0,green=0,logo=0,plotInk=0
 const {width:w,height:h,pixels:p}=ppm
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=(y*w+x)*3,[r,g,b]=p.subarray(i,i+3),spread=Math.max(r,g,b)-Math.min(r,g,b)
   if(y<h*.07 && x<w*.08 && b>r*1.25&&b>g*1.45&&r>40&&r<140)logo++
   if(y>h*.09&&y<h*.90&&x>w*.55&&x<w*.96){
     if(spread<18&&(dark?r>135&&r<235:r<110))neutral++
     if(r>170&&g<90&&b>150)picture++
   }
   if(x>w*.065&&x<w*.27&&y>h*.22&&y<h*.28&&spread<12&&(dark?r>150&&r<240:r<90))plotInk++
   if(equationGreen(r,g,b))green++
 }
 return {neutral,picture,green,logo,plotInk}
}
try{
 await stack.start({frontendMode:'fastapi'})
 browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'PDF Fixture',email:'inkplotpdf@example.com',password:'Disposable-Export-42!'}})
 const req=(m,p,body)=>apiRequest(stack.apiUrl,m,p,{token:owner.access_token,body})
 const room=await req('POST','/rooms',{name:'Geometry studio',subject:'Mathematics'})
 const plot=createGraphSpec({curves:[createCurve(0,'x^2')]});plot.placement={...plot.placement,x:100,y:100,width:480,height:360,zIndex:10}
 const solid=createDefaultScene3D({x:100,y:505,zIndex:11})
 const eq={id:'equation-pdf',type:'equation',latex:eulerEquation,x:620,y:130,scale:1.5,rotation:0}
 const image={...base,id:'pdf-picture',type:'image',fileId:'pdf-picture-file',x:1220,y:410,width:145,height:100,strokeColor:'#000000',strokeWidth:1,index:'a3',status:'saved',scale:[1,1],crop:null}
 const elements=[pen('pdf-neutral',1050,190,480,'#1e1e1e','a0'),pen('pdf-blue',1050,280,480,'#1971c2','a1'),pen('pdf-plot-native',150,240,300,'#1e1e1e','a2',{boardGraphPlacements:[{graphId:plot.id,placement:[100,100,480,360,10]}]}),image]
 const p=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true});p.setDefaultTimeout(15000)
 const data=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=32;c.height=22;const ctx=c.getContext('2d');ctx.fillStyle='#ef159c';ctx.fillRect(0,0,32,22);return c.toDataURL('image/png')})
 await req('PUT','/rooms/'+room.id+'/lesson',{schema_version:3,base_revision:0,elements,equations:[eq],graphs:[plot,solid],graph_annotations:[]})
 await req('POST','/rooms/'+room.id+'/lesson/files',{file_id:image.fileId,data_url:data})
 const errors=[];p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),owner.access_token)
 await p.goto(stack.webUrl+'/classroom/'+room.room_code);await p.locator('.equation-card').waitFor();await p.locator('.graph3d-viewport[data-graph3d-status=ready]').waitFor()
 const folder=process.env.R8_PDF_EVIDENCE??join(stack.runDir,'pdf-theme');await mkdir(folder,{recursive:true})
 async function theme(t){
   if(await p.locator('html').getAttribute('data-theme')===t)return
   const menu=p.locator('.classroom-header-menu > summary')
   if(!await p.locator('.classroom-header-menu[open]').count())await menu.click()
   await btn(p,'Switch to '+t+' theme').click()
   await p.locator('html[data-theme="'+t+'"]').waitFor()
   if(await p.locator('.classroom-header-menu[open]').count())await menu.click()
 }
 const filter=()=>p.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.fillStyle='#1e1e1e';ctx.filter='invert(93%) hue-rotate(180deg)';ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data]})
 console.log('managed '+engine+' native filter',await filter())
 async function exported(name,dark,white=false){
  await theme(dark?'dark':'light')
  await p.screenshot({path:join(folder,name+'-board.png')})
  await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click()
  const dlg=p.getByRole('dialog',{name:'Export board'}),done=p.waitForEvent('download',{timeout:45000})
  if(white)await dlg.getByRole('checkbox',{name:/Print on white/}).check()
  await dlg.getByRole('button',{name:/Export PDF/}).click()
  const file=await done,path=join(folder,name+'.pdf');await file.saveAs(path);await p.keyboard.press('Escape')
  const title=execFileSync('pdftotext',[path,'-'],{encoding:'utf8'});assert.match(title,/InkPlot.*Geometry studio/)
  execFileSync('pdftoppm',['-scale-to','1500','-singlefile',path,join(folder,name)],{timeout:20000})
  const stats=countPixels(readPpm(join(folder,name+'.ppm')),dark&&!white)
  console.log(name,stats)
  assert.ok(stats.neutral>80,'visible native stroke: '+JSON.stringify(stats))
  assert.ok(stats.picture>200,'real restored photo colors: '+JSON.stringify(stats))
  assert.ok(stats.green>30,'real colored math: '+JSON.stringify(stats))
  assert.ok(stats.logo>60,'actual logo pixels in header: '+JSON.stringify(stats))
  assert.ok(stats.plotInk>200,'intentional native stroke visible on opaque plot: '+JSON.stringify(stats))
 }
 await exported(engine+'-dark',true)
 await exported(engine+'-light',false)
 await exported(engine+'-white-print',true,true)
 // Reproduce the absent canvas filter, even on browsers supporting it.
 if(engine==='chromium'){
   await p.evaluate(()=>Object.defineProperty(CanvasRenderingContext2D.prototype,'filter',{configurable:true,get:()=> 'none',set:()=>{}}))
   assert.deepEqual(await filter(),[30,30,30,255])
   await exported(engine+'-dark-without-canvas-filter',true)
 }
 assert.deepEqual(errors,[])
 const stored=await req('GET','/rooms/'+room.id+'/lesson')
 assert.equal(stored.elements.find(e=>e.id==='pdf-neutral').strokeColor,'#1e1e1e')
 if(engine==='chromium'){
  const wide=await req('POST','/rooms',{name:'Wide board',subject:'Mathematics'})
  await req('PUT','/rooms/'+wide.id+'/lesson',{schema_version:3,base_revision:0,elements:[pen('wide-left',20,30,220,'#1e1e1e','a0'),pen('wide-right',4300,900,220,'#1e1e1e','a1')],equations:[],graphs:[],graph_annotations:[]})
  await p.goto(stack.webUrl+'/classroom/'+wide.room_code)
  await p.getByText('Loaded saved lesson',{exact:true}).waitFor()
  await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click()
  const dlg=p.getByRole('dialog',{name:'Export board'}),done=p.waitForEvent('download',{timeout:45000})
  await dlg.getByRole('button',{name:/Export PDF/}).click();const file=await done,path=join(folder,'multipage.pdf')
  await file.saveAs(path);const pages=execFileSync('pdftotext',[path,'-'],{encoding:'utf8'}).split('\f').filter(t=>t.trim())
  assert.ok(pages.length>1);assert.ok(pages.every(t=>/InkPlot.*Wide board/.test(t)))
  for(const index of [1,pages.length]){
    const prefix=join(folder,'multipage-'+index)
    execFileSync('pdftoppm',['-f',String(index),'-l',String(index),'-singlefile','-scale-to','1500',path,prefix])
    assert.ok(countPixels(readPpm(prefix+'.ppm'),true).logo>60)
  }
  console.log('PASS multipage classroom header and actual logo first/last,',pages.length,'pages.')
 }
 console.log('PASS native ink, intentional graph overlay, image, formula, branded title, dark/light/print and immutable stored color.')
}finally{await browser?.close();await stack.stop()}
