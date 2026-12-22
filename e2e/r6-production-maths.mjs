import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdtemp,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Stack,FRONTEND_DIR,apiRequest} from './lib/stack.mjs'
import {createCurve,createGraphSpec,validateGraphSpec} from '../frontend/src/graph/spec.ts'
import {createConstruction} from '../frontend/src/graph/constructions.ts'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack()
let browser,closing=false
async function stop(code){if(closing)return;closing=true;try{await browser?.close()}finally{await stack.stop();process.exit(code)}}
const timeout=setTimeout(()=>void stop(1),180000).unref()
process.once('SIGTERM',()=>void stop(143));process.once('SIGINT',()=>void stop(130))
try{
 const out=process.env.INKPLOT_R6_EVIDENCE||await mkdtemp(join(tmpdir(),'inkplot-r6-evidence-'));await mkdir(out,{recursive:true})
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{email:'r6@example.com',name:'Math owner',password:'Disposable-R6-Maths-42!'}})
 const req=(m,p,body)=>apiRequest(stack.apiUrl,m,p,{token:owner.access_token,body})
 for(const [name,axis,expression,kind,expected] of [
   ['vertical','x','sin(4*pi*x)^2','integral','0.5'],
   ['horizontal','y','sin(48*pi*y)^2','area-between','0.5'],
   ['unresolved','x','sin(9999*pi*x)^2','integral',null],
 ]){
   const room=await req('POST','/rooms',{name:'Bound evidence '+name,subject:'Mathematics'})
   const curves=[createCurve(0,expression,{independentVariable:axis}),...(kind==='area-between'?[createCurve(1,'0',{independentVariable:axis})]:[])]
   const spec=createGraphSpec({curves});spec.definition.constructions=[{...createConstruction(kind,spec),id:'con_fixture',from:0,to:.5}]
   // Frame the interval under test rather than a 20-unit high-frequency overview.
   spec.view={...spec.view,xMin:-.1,xMax:1.1,yMin:-.1,yMax:1.1}
   spec.placement={...spec.placement,x:150,y:100,width:540,height:350}
   assert.deepEqual(validateGraphSpec(spec),[])
   await req('PUT','/rooms/'+room.id+'/lesson',{schema_version:3,base_revision:0,elements:[],equations:[],graphs:[spec],graph_annotations:[]})
   const p=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true});p.setDefaultTimeout(13000)
   const errors=[];p.on('pageerror',e=>errors.push(e.message))
   await p.addInitScript(t=>{
     localStorage.setItem('math-classroom-auth-token-v1',t)
     // Observe the exact SVG that the real PDF exporter passes into its Image
     // decoder, without altering its contents or replacing the exporter.
     const d=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src')
     const evidence=[];Object.defineProperty(window,'r6PrintEvidence',{value:evidence})
     Object.defineProperty(HTMLImageElement.prototype,'src',{...d,set(src){
       if(typeof src==='string'&&src.startsWith('data:image/svg+xml;charset=utf-8,')){
         const xml=new DOMParser().parseFromString(decodeURIComponent(src.slice(src.indexOf(',')+1)),'image/svg+xml')
         const lines=[...xml.querySelectorAll('text')].map(n=>n.textContent)
         if(lines.some(l=>/signed|Area between|Not resolved/i.test(l)))evidence.push(lines)
       }
       return d.set.call(this,src)
     }})
   },owner.access_token)
   await p.goto(stack.webUrl+'/classroom/'+room.room_code);await p.getByText('Live',{exact:true}).waitFor()
   const card=p.locator('article[data-graph-view]'),tool=p.getByRole('region',{name:'Math tools',exact:true})
   await card.getByRole('button',{name:'Math tools',exact:true}).click();await tool.waitFor()
   const toggle=tool.locator('li[data-construction-id="con_fixture"] button[aria-expanded]');
   if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click()
   const change=tool.getByLabel(axis==='y'?'To y':'To',{exact:true});await change.fill('1');await change.press('Enter')
   const read=tool.locator('[data-readout="con_fixture"]'),strip=card.locator('[data-construction-readout="con_fixture"]')
   await read.waitFor();await strip.waitFor()
   const start=Date.now()
   while(Date.now()-start<11000 && !(await strip.innerText()).includes('to 1'))await p.waitForTimeout(80)
   assert.match(await strip.innerText(),/to 1/)
   for(const c of [read,strip]){
     const values=await c.locator('dd[data-result-value]').evaluateAll(ns=>ns.map(n=>n.dataset.resultValue))
     if(expected){assert.ok(values.length);assert.ok(values.every(v=>v===expected),JSON.stringify(values))}
     else{assert.deepEqual(values,[]);assert.match(await c.innerText(),/not resolved|unresolved/i)}
   }
   const shaded=await card.locator('.graph-canvas-svg g[clip-path] path[fill-opacity]:not([fill="none"]):not([fill-opacity="0"])').count()
   assert.equal(shaded>0,Boolean(expected),name+' actual plot shade')
   if(!expected)assert.equal(await card.locator('.graph-canvas-svg g[clip-path] path[fill="none"][stroke-dasharray="4 4"]').count(),2)
   // On screen the card deliberately places the numeric result in its strip, not twice over the plot.
   assert.equal(await card.locator('.graph-construction-label').count(),0)
   await p.screenshot({path:join(out,name+'-screen.png')})
   await p.getByRole('button',{name:'Board menu',exact:true}).click();await p.getByText('Export board…',{exact:true}).click()
   const exp=p.locator('dialog.export-board-dialog[open]');await exp.locator('input[value="board"]').check()
   const [download]=await Promise.all([p.waitForEvent('download',{timeout:35000}),exp.getByRole('button',{name:'Export PDF'}).click()])
   const pdf=join(out,name+'.pdf');await download.saveAs(pdf)
   const info=execFileSync('pdfinfo',[pdf],{encoding:'utf8'});assert.match(info,/Pages:\s+[1-9]/)
   const lines=(await p.evaluate(()=>window.r6PrintEvidence)).flat()
   const legend=lines.find(line=>expected?/^(signed|Area between curves) ≈ 0\.5/i.test(line):/^Not resolved/.test(line))
   assert.ok(legend,JSON.stringify(lines));assert.match(legend,new RegExp(axis+': 0 to 1'))
   if(!expected)assert.doesNotMatch(legend,/≈/)
   execFileSync('pdftoppm',['-f','1','-l','1','-singlefile','-scale-to','1050','-png',pdf,join(out,name+'-pdf')])
   assert.deepEqual(errors,[]);console.log('PASS '+name+' actual editable bounds/card/inspector/plot/exported PDF: '+legend)
   await p.close()
 }
 console.log('PDF and screen evidence: '+out);clearTimeout(timeout);await stop(0)
}catch(e){console.error(e);await stop(1)}
