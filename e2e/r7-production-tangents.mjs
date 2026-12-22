/** Visible tangents and actual exported pages on a disposable production stack. */
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Stack,FRONTEND_DIR,apiRequest} from './lib/stack.mjs'
import {createGraphSpec,createCurve,validateGraphSpec} from '../frontend/src/graph/spec.ts'
import {createConstruction} from '../frontend/src/graph/constructions.ts'
import {createDefaultScene3D,validateScene} from '../frontend/src/graph3d/spec.ts'
const reqModule=createRequire(join(FRONTEND_DIR,'package.json')), {chromium}=reqModule('playwright')
const {PNG}=reqModule(join(FRONTEND_DIR,'node_modules/playwright-core/lib/utilsBundle.js'))
const stack=new Stack()
let browser,closing=false
async function stop(code){if(closing)return;closing=true;try{await browser?.close()}finally{await stack.stop();process.exit(code)}}
const timeout=setTimeout(()=>void stop(1),180000).unref();process.once('SIGTERM',()=>void stop(143));process.once('SIGINT',()=>void stop(130))
const markerCount=buf=>{const {data}=PNG.sync.read(buf);let sum=0;for(let i=0;i<data.length;i+=4){const [r,g,b]=data.subarray(i,i+3);if(r>95&&b>95&&Math.min(r,b)>g+30&&Math.abs(r-b)<100)sum++}return sum}
try{
 const out=process.env.INKPLOT_R7_EVIDENCE||await mkdtemp(join(tmpdir(),'inkplot-tangents-'));await mkdir(out,{recursive:true})
 await stack.start({frontendMode:'fastapi'});browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-crash-reporter','--disable-breakpad']})
 const u=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{email:'r7@example.com',name:'Tangent evidence',password:'Disposable-R7-maths!234'}})
 const req=(m,p,body)=>apiRequest(stack.apiUrl,m,p,{token:u.access_token,body})
 async function roomFor(name,graph){
   const room=await req('POST','/rooms',{name,subject:'Mathematics'})
   await req('PUT','/rooms/'+room.id+'/lesson',{schema_version:3,base_revision:0,elements:[],equations:[],graphs:[graph],graph_annotations:[]})
   const p=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true});p.setDefaultTimeout(15000)
   const errors=[];p.on('pageerror',e=>errors.push(e.message))
   await p.addInitScript(t=>{
     localStorage.setItem('math-classroom-auth-token-v1',t);window.r7Legends=[]
     // Observe the actual rasterization, forwarding unmodified content to the original decoder/canvas.
     const d=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src')
     Object.defineProperty(HTMLImageElement.prototype,'src',{...d,set(src){
       if(window.r7Capture&&typeof src==='string'&&src.startsWith('data:image/svg+xml;charset=utf-8,')){
         const xml=new DOMParser().parseFromString(decodeURIComponent(src.slice(src.indexOf(',')+1)),'image/svg+xml')
         const lines=[...xml.querySelectorAll('text')], warnings=lines.find(n=>n.textContent==='no ordinary derivative'),slopes=lines.find(n=>n.textContent==='dy/dx ≈ 0')
         if(warnings&&slopes)window.r7PrintCaptionGap=Math.abs(Number(warnings.getAttribute('y'))-Number(slopes.getAttribute('y')))
         window.r7Legends.push(...[...xml.querySelectorAll('text')].map(n=>n.textContent))
       }
       return d.set.call(this,src)
     }})
     const old=CanvasRenderingContext2D.prototype.fillText
     CanvasRenderingContext2D.prototype.fillText=function(...args){if(window.r7Capture)window.r7Legends.push(String(args[0]));return old.apply(this,args)}
   },u.access_token)
   await p.goto(stack.webUrl+'/classroom/'+room.room_code);await p.getByText('Live',{exact:true}).waitFor()
   return {p,errors}
 }
 async function pdf(p,name){
  await p.evaluate(()=>{window.r7Capture=true;window.r7Legends.length=0})
  await p.getByRole('button',{name:'Board menu',exact:true}).click();await p.getByText('Export board…',{exact:true}).click()
  const d=p.locator('dialog.export-board-dialog[open]');await d.locator('input[value="board"]').check()
  const [item]=await Promise.all([p.waitForEvent('download',{timeout:45000}),d.getByRole('button',{name:'Export PDF'}).click()])
  const file=join(out,name+'.pdf');await item.saveAs(file);assert.match(execFileSync('pdfinfo',[file],{encoding:'utf8'}),/Pages:\s+[1-9]/)
  execFileSync('pdftoppm',['-f','1','-l','1','-singlefile','-scale-to','1000','-png',file,join(out,name+'-page')])
  return p.evaluate(()=>window.r7Legends)
 }
 const g=createGraphSpec({curves:[createCurve(0,'0.00001*abs(x)'),createCurve(1,'1000*x^2')]})
 g.definition.constructions=g.definition.curves.map((c,i)=>({...createConstruction('tangent',g),curveId:c.id,id:'con_'+i,at:i?0:.4}))
 g.placement={...g.placement,x:260,y:100,width:550,height:350};assert.deepEqual(validateGraphSpec(g),[])
 {
  const {p,errors}=await roomFor('Two sided slopes',g);const c=p.locator('article[data-graph-view]')
  const before=c.locator('[data-construction-readout="con_0"]'),parabola=c.locator('[data-construction-readout="con_1"]')
  await before.locator('dd[data-result-value]').waitFor();assert.ok(Math.abs(Number(await before.locator('dd').getAttribute('data-result-value'))-1e-5)<1e-10)
  assert.equal(await parabola.locator('dd').getAttribute('data-result-value'),'0')
  await c.getByRole('button',{name:'Math tools',exact:true}).click()
  const panel=p.getByRole('region',{name:'Math tools',exact:true}),button=panel.locator('[data-construction-id="con_0"] button[aria-expanded]')
  if(await button.getAttribute('aria-expanded')==='false')await button.click()
  const at=panel.getByLabel('At x',{exact:true});await at.fill('0');await at.press('Enter')
  await before.getByText(/No ordinary derivative|Derivative unresolved/).waitFor()
  assert.equal(await before.locator('dd').count(),0);assert.equal(await panel.locator('[data-readout="con_0"] dd').count(),0)
  assert.equal(await c.locator('.graph-canvas-svg path[stroke-dasharray="6 3"]').count(),1,'only the smooth parabola retains a tangent line')
  assert.equal(await c.locator('.graph-canvas-svg g[clip-path] circle').count(),2,'finite cusp retains only its location marker')
  await p.screenshot({path:join(out,'two-sided-screen.png')});const lines=await pdf(p,'two-sided')
  assert.ok(lines.some(s=>/No ordinary derivative|Derivative unresolved/i.test(s)));assert.ok(lines.some(s=>/dy\/dx ≈ 0|Tangent slope ≈ 0/i.test(s)))
  assert.ok(await p.evaluate(()=>window.r7PrintCaptionGap>=12),'coincident point captions must not overprint the real PDF')
  assert.deepEqual(errors,[]);console.log('PASS true high-curvature 2D slope, tiny cusp actual marker/no line, inspector, card and printed legend');await p.close()
 }
 const s=createDefaultScene3D({x:260,y:85}),source=s.definition.objects[0]
 source.expression='10+abs(x)';source.resolution=14;s.definition.range.z={min:7,max:13}
 s.definition.camera={...s.definition.camera,position:[5,-6,14],target:[0,0,10]}
 s.definition.constructions=[{id:'con_tan',kind:'tangent-plane',visible:true,surfaceId:source.id,at:{x:.4,y:0},color:'#ff00ff'}]
 assert.deepEqual(validateScene(s),[])
 {
  const {p,errors}=await roomFor('Surface tangent acceptance',s),c=p.locator('[data-graph3d-card]'),strip=c.locator('[data-construction-readout="con_tan"]')
  const cv=c.locator('canvas').first();await cv.waitFor();await strip.locator('dd').first().waitFor();assert.equal(Number(await strip.locator('dd').first().getAttribute('data-result-value')),1)
  await c.getByRole('button',{name:'More 3D graph actions'}).click();await p.getByRole('menuitem',{name:'Math tools',exact:true}).click()
  const panel=p.getByRole('region',{name:'3D math tools',exact:true}),button=panel.locator('button[aria-controls="scene-construction-con_tan"]')
  if(await button.getAttribute('aria-expanded')==='false')await button.click()
  const settings=panel.locator('details.scene-construction-settings');if(!await settings.evaluate(e=>e.open))await settings.locator('summary').click()
  const meshBefore=markerCount(await cv.screenshot({path:join(out,'smooth-viewport.png')}))
  const at=panel.getByLabel('Point x',{exact:true});await at.fill('0');await at.press('Enter')
  await strip.getByText(/no reliable|no.*tangent plane/i).first().waitFor()
  assert.equal(await panel.locator('.scene-construction-result dd').count(),0);assert.equal(await strip.locator('dd').count(),0)
  await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  const meshAfter=markerCount(await cv.screenshot({path:join(out,'cusp-viewport.png')}))
  assert.ok(meshBefore>meshAfter+15,'expected live magenta plane to disappear: '+meshBefore+' → '+meshAfter)
  await p.screenshot({path:join(out,'surface-screen.png')});const lines=await pdf(p,'surface-cusp')
  assert.ok(lines.some(s=>/No reliable two-sided tangent plane/.test(s)),JSON.stringify(lines.slice(-25)));assert.ok(!lines.some(s=>/^z ≈/.test(s)))
  assert.deepEqual(errors,[]);console.log('PASS translating 3D point onto cusp dropped live mesh ('+meshBefore+' → '+meshAfter+' plane-colour pixels), card/inspector/actual PDF no settled slope');await p.close()
 }
 console.log('Rendered evidence: '+out);clearTimeout(timeout);await stop(0)
}catch(e){console.error(e);await stop(1)}
