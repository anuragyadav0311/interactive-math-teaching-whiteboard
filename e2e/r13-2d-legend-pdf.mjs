// Actual compiled private fixture: original single 2D legend, 2/4/6-equation
// readable legends, wrapping/collision, source colors, light/dark PDF output.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {Stack,apiRequest,FRONTEND_DIR} from './lib/stack.mjs'
import {createGraphSpec,createCurve} from '../frontend/src/graph/spec.ts'
import {curveDisplayName} from '../frontend/src/graph/orientation.ts'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack();let browser
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
const check=(name,condition,details={})=>{console.log(condition?'PASS':'FAIL',name,JSON.stringify(details));assert(condition,name)}
const colors=['#2563eb','#dc2626','#059669','#7c3aed','#ea580c','#0891b2']
const expressions=['x^2-3','sin(x)','cos(x)','x/2','-x/3','x+2']
function graph(count,placement,long=false){
 const curves=expressions.slice(0,count).map((expr,i)=>{
  const c=createCurve(i,expr);c.style.color=colors[i]
  if(long)c.label='Exercise '+(i+1)+' — complete mathematical label with wrap'
  return c
 })
 return createGraphSpec({curves,placement})
}
try{
 await stack.start({frontendMode:'fastapi'})
 const evidence=process.env.INKPLOT_R13_LEGEND_EVIDENCE??join(stack.runDir,'r13-2d-legend');await mkdir(evidence,{recursive:true})
 browser=process.env.R13_LEGEND_ENGINE==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-breakpad','--disable-crash-reporter']})
 const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'Fixture teacher',email:'r13-new-legend@example.com',password:'Disposable-Legend-43!'}})
 const req=(m,p,body)=>apiRequest(stack.apiUrl,m,p,{token:owner.access_token,body})
 const one=graph(1,{x:75,y:80,width:500,height:350,zIndex:10})
 const two=graph(2,{x:650,y:80,width:500,height:350,zIndex:11})
 const four=graph(4,{x:650,y:500,width:500,height:350,zIndex:12},true)
 const hidden=graph(2,{x:75,y:500,width:500,height:350,zIndex:13});hidden.definition.curves[1].visible=false
 const six=graph(6,{x:100,y:100,width:320,height:300,zIndex:10},true)
 const blocker=graph(1,{x:100,y:412,width:320,height:300,zIndex:11})
 const narrowSingle=graph(1,{x:490,y:100,width:250,height:300,zIndex:12},true)
 async function fixture(name,specs,mode){
  const room=await req('POST','/rooms',{name,subject:'Mathematics'})
  const lesson='/rooms/'+room.id+'/lesson'
  await req('PUT',lesson,{schema_version:3,base_revision:0,elements:[],equations:[],graphs:specs,graph_annotations:[]})
  const before=await req('GET',lesson)
  const p=await browser.newPage({viewport:{width:1440,height:960},acceptDownloads:true,reducedMotion:'reduce'})
  p.setDefaultTimeout(15000);const errors=[];p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),owner.access_token)
  await p.goto(stack.webUrl+'/classroom/'+room.room_code)
  await p.locator('[data-graph-id] .graph-canvas-svg').first().waitFor()
  await p.evaluate(()=>{
   window.__actual2DPrint=[]
   const draw=CanvasRenderingContext2D.prototype.drawImage
   CanvasRenderingContext2D.prototype.drawImage=function(source,...args){
    if(source instanceof HTMLImageElement&&source.src.startsWith('data:image/svg+xml;charset=utf-8,')){
     const str=decodeURIComponent(source.src.split(',').slice(1).join(','))
     if(str.includes('export-plot-clip')||str.includes('data-curve-legend')){
      const doc=new DOMParser().parseFromString(str,'image/svg+xml'),svg=document.importNode(doc.documentElement,true),holder=document.createElement('div')
      // Real SVG layout for the exact rasterized image, not a CSS mockup.
      holder.style.cssText='position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none'
      holder.append(svg);document.body.append(holder)
      try{
       const view=svg.viewBox.baseVal,card=svg.querySelector('svg > rect'),clip=svg.querySelector('clipPath rect')
       const entries=[...svg.querySelectorAll('g[data-curve-legend]')].map(g=>{
        const marker=g.querySelector('line'),rows=[...g.querySelectorAll('text')].map(t=>{const b=t.getBBox();return {text:t.textContent,x:b.x,y:b.y,right:b.x+b.width,bottom:b.y+b.height,font:Number(t.getAttribute('font-size')),baseline:Number(t.getAttribute('y'))}})
        return {id:g.getAttribute('data-curve-legend'),full:g.getAttribute('aria-label'),color:marker?.getAttribute('stroke'),markerX2:Number(marker?.getAttribute('x2')),rows}
       })
       const singleLines=[...svg.querySelectorAll('line[stroke-width="2.5"]')].filter(n=>!n.closest('[data-curve-legend]')&&n.nextElementSibling?.tagName==='text').map(n=>{
        const t=n.nextElementSibling,b=t.getBBox()
        return {text:t.textContent,font:Number(t.getAttribute('font-size')),color:n.getAttribute('stroke'),x:b.x,right:b.x+b.width,markerX2:Number(n.getAttribute('x2'))}
       })
       window.__actual2DPrint.push({width:view.width,height:view.height,cardHeight:Number(card?.getAttribute('height')),cardFill:card?.getAttribute('fill'),border:card?.getAttribute('stroke'),singleLines,
        clip:clip&&{x:clip.getAttribute('x'),y:clip.getAttribute('y'),w:clip.getAttribute('width'),h:clip.getAttribute('height')},
        plain:[...svg.querySelectorAll('text')].map(t=>({text:t.textContent,font:Number(t.getAttribute('font-size'))})),entries,
        detached:!clip,sourceArgs:args.slice(0,4)})
      }finally{holder.remove()}
     }
    }
    return draw.call(this,source,...args)
   }
  })
  for(const theme of ['dark','light']){
   if(await p.locator('html').getAttribute('data-theme')!==theme){
    const menu=p.locator('.classroom-header-menu > summary');await menu.click();await btn(p,'Switch to '+theme+' theme').click()
    await p.locator('html[data-theme="'+theme+'"]').waitFor();if(await p.locator('.classroom-header-menu[open]').count())await menu.click()
   }
   await p.evaluate(()=>window.__actual2DPrint=[])
   await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click()
   const dlg=p.getByRole('dialog',{name:'Export board'}),done=p.waitForEvent('download',{timeout:45000})
   await dlg.getByRole('button',{name:/Export PDF/}).click()
   const pdf=join(evidence,theme+'-'+mode+'.pdf');await (await done).saveAs(pdf);await p.keyboard.press('Escape')
   const drawn=await p.evaluate(()=>window.__actual2DPrint),text=execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8'})
   check(theme+' actual PDF retains classroom header and original card palette',text.includes(name)&&drawn.every(d=>d.cardFill===(theme==='dark'?'#20232a':'#ffffff')&&d.border===(theme==='dark'?'#626a79':'#cbd5e1')),{cards:drawn.length})
   const expected=specs.filter(s=>s.definition.curves.filter(c=>c.visible).length>1).flatMap(s=>s.definition.curves.filter(c=>c.visible).map(c=>({id:c.id,full:curveDisplayName(c),color:c.style.color})))
   const entries=drawn.flatMap(d=>d.entries)
   const overlap=(a,b)=>Math.max(a.x,b.x)<Math.min(a.right,b.right)-.15&&Math.max(a.y,b.y)<Math.min(a.bottom,b.bottom)-.15
   check(theme+' every visible multi equation and label is printed once in 12px text, correct marker, exact complete text',
    entries.length===expected.length&&expected.every(c=>entries.some(e=>e.id===c.id&&e.full===c.full&&e.color===c.color&&e.rows.map(r=>r.text).join('')===c.full&&e.rows.every(r=>r.font===12)&&e.markerX2<e.rows[0].x)),
    {complete:entries.map(e=>({label:e.full,lines:e.rows.length,color:e.color,font:e.rows[0].font}))})
   check(theme+' measured actual SVG legend glyphs stay within the card without overlap',
    drawn.every(d=>d.entries.every(e=>e.rows.every(r=>r.x>=0&&r.right<=d.width+.2&&r.y>=0&&r.bottom<=d.height+.2))&&
    d.entries.every((e,i)=>d.entries.slice(i+1).every(f=>e.rows.every(a=>f.rows.every(b=>!overlap(a,b)))))),
    {cards:drawn.map(d=>({size:[d.width,d.height],legendRows:d.entries.reduce((n,e)=>n+e.rows.length,0)}))})
   if(mode==='normal'){
    const originals=drawn.filter(d=>!d.detached&&!d.entries.length)
    const original=originals[0],two=drawn.find(d=>d.entries.length===2),four=drawn.find(d=>d.entries.length===4)
    check(theme+' single and hidden-second curves use 12px in exactly original cards, ordinary two unchanged, four equations extend only the footer',
      originals.length===2&&originals.every(o=>o.cardHeight===350&&o.singleLines.length===1&&o.singleLines[0].text==='y = x^2-3'&&o.singleLines[0].font===12&&o.singleLines[0].color===colors[0])&&
      two?.cardHeight===350&&four?.cardHeight>350&&
      original.clip.h===two.clip.h&&two.clip.h===four.clip.h&&drawn.every(d=>!d.detached),
      {single:original?.cardHeight,hidden:originals[1]?.cardHeight,double:two?.cardHeight,multi:four?.cardHeight,plotHeights:[original?.clip.h,two?.clip.h,four?.clip.h]})
   }else{
    const panel=drawn.find(d=>d.detached),native=drawn.find(d=>d.plain.some(r=>r.text==='G1 · legend'))
    check(theme+' crowded six-curve graph keeps native plot and all full legend equations on a separately matched G1 panel',
      native?.cardHeight===300&&panel?.entries.length===6&&panel.plain.some(r=>r.text==='Graph G1 · Equations')&&drawn.length===4,
      {native:native?.cardHeight,continuation:panel?.height})
    const narrow=drawn.find(d=>d.width===250),single=narrow?.singleLines[0]
    check(theme+' long original single legend stays 12px with safe visible ellipsis and no overflow',narrow?.cardHeight===300&&single?.font===12&&single.color===colors[0]&&single.text.endsWith('…')&&single.x>single.markerX2&&single.right<=narrow.width-2,{single})
   }
   execFileSync('pdftoppm',['-png','-scale-to','1400','-singlefile',pdf,join(evidence,theme+'-'+mode)],{timeout:20000})
  }
  const after=await req('GET',lesson)
  check(mode+' export leaves all saved source graph placements and equations unchanged',JSON.stringify(before.graphs)===JSON.stringify(after.graphs)&&errors.length===0,{errors})
  await p.close()
 }
 await fixture('Readable Equations Classroom',[one,two,four,hidden],'normal')
 await fixture('Crowded Equations Classroom',[six,blocker,narrowSingle],'crowded')
}finally{await browser?.close();await stack.stop()}
