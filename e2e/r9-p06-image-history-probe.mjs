/** Diagnostic only: compare actual native image insertion history in one tab
 * versus overlapping ordinary imports, without presuming vendor behavior.
 * Also verify ordinary explicit deletion can be undone under the same scene.
 */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {createRoom,start,eventOf,until,syntheticIdDigest} from './board-delivery.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright'),stack=new Stack()
let browser
const out=process.env.INKPLOT_P06_EVIDENCE;assert.ok(out)
const active=a=>(a??[]).filter(e=>e.type==='image'&&!e.isDeleted)
const stable=elements=>active(elements).map(e=>[e.id,e.fileId,e.x,e.y,e.width,e.height]).sort((a,b)=>a[0].localeCompare(b[0]))
const pixel=[245,35,35],blue=[25,165,245]
const results=[]
const deadline=setTimeout(async()=>{await browser?.close();await stack.stop();process.exit(1)},180000).unref()
try{
 await mkdir(out,{recursive:true});await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad','--disable-background-networking']})
 const reg=name=>apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'P06 history '+name,email:'history-'+name+'@example.com',password:'P06-Image-Probe!42'}})
 const [owner,viewer]=await Promise.all([reg('teacher'),reg('viewer')])
 for(const mode of ['single-jpeg','single-png','concurrent']){
  const room=await createRoom(stack,owner,viewer,'P06 history '+mode),contexts=[],audit={mode}
  async function actor(account){
   const c=await browser.newContext({viewport:{width:1440,height:960},colorScheme:'light',reducedMotion:'reduce'});contexts.push(c)
   const p=await c.newPage(),frames=[],uploads=[];let joined=false
   p.on('websocket',ws=>ws.on('framereceived',({payload})=>{const m=eventOf(payload);if(m?.payload?.joinReady)joined=true;if(['BOARD_UPDATE','BOARD_SNAPSHOT'].includes(m?.type))frames.push(m.payload.elements)}))
   p.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/lesson/files'))uploads.push(r.postDataJSON().file_id)})
   await p.addInitScript(()=>localStorage.setItem('math-classroom-theme','light'));await start(p,stack,room,account);await until(()=>joined,'actual join')
   return {p,frames,uploads}
  }
  async function dispatch(a,kind,x,y,color){
   await a.p.mouse.click(x,y)
   await a.p.evaluate(async({kind,x,y,color})=>{
    const target=document.elementFromPoint(x,y);if(!target?.matches('canvas.excalidraw__canvas.interactive'))throw Error('board not hit')
    const c=document.createElement('canvas');c.width=180;c.height=120;const ctx=c.getContext('2d');ctx.fillStyle='rgb('+color.join(',')+')';ctx.fillRect(0,0,c.width,c.height)
    const mime=kind==='paste'?'image/jpeg':'image/png',blob=await new Promise(r=>c.toBlob(r,mime,.98)),dt=new DataTransfer();dt.items.add(new File([blob],kind==='paste'?'p06.jpg':'p06.png',{type:mime}))
    if(kind==='paste')target.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
    else target.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,clientX:x,clientY:y,bubbles:true,cancelable:true}))
   },{kind,x,y,color})
  }
  try{
   const a=await actor(owner),b=mode==='concurrent'?await actor(owner):null,peer=await actor(viewer)
   const undo=a.p.getByTestId('button-undo'),redo=a.p.getByTestId('button-redo')
   audit.before={undo:await undo.isEnabled(),redo:await redo.isEnabled()}
   if(mode==='concurrent'){
    await a.p.evaluate(()=>{const read=File.prototype.arrayBuffer;File.prototype.arrayBuffer=function(){if(this.name!=='p06.jpg'||window.__heldProbe)return read.call(this);window.__heldProbe=true;return new Promise((resolve,reject)=>{window.__releaseProbe=()=>{File.prototype.arrayBuffer=read;return read.call(this).then(resolve,reject)}})}})
    await Promise.all([dispatch(a,'paste',530,350,pixel),dispatch(b,'drop',1000,590,blue)])
    await until(async()=>await a.p.evaluate(()=>!!window.__heldProbe)&&b.uploads.length===1&&peer.frames.some(f=>active(f).some(e=>e.fileId===b.uploads[0])),'PNG initialized before JPEG read')
    audit.whileHeld={aUndo:await undo.isEnabled(),bUndo:await b.p.getByTestId('button-undo').isEnabled()}
    await a.p.evaluate(()=>window.__releaseProbe())
   }else await dispatch(a,mode==='single-jpeg'?'paste':'drop',530,350,pixel)
   const desired=mode==='concurrent'?2:1
   const both=await until(()=>peer.frames.findLast(f=>active(f).length===desired&&active(f).every(e=>e.fileId&&e.width>0&&e.height>0)),'actual initialized images at independent peer',15000)
   await until(()=>a.uploads.length===1,'originating binary upload');await sleep(600);await a.p.bringToFront()
   audit.afterImport={undo:await undo.isEnabled(),redo:await redo.isEnabled(),otherTabUndo:b?await b.p.getByTestId('button-undo').isEnabled():null,peerImageIds:active(both).map(e=>syntheticIdDigest(e.id))}
   const ours=active(both).find(e=>e.fileId===a.uploads[0]);assert.ok(ours)
   if(audit.afterImport.undo){
    const n=peer.frames.length;await undo.click();const removed=await until(()=>peer.frames.slice(n).find(f=>f.some(e=>e.id===ours.id&&e.isDeleted)),'actual own image insertion undo mutation',6000).catch(()=>false)
    audit.importUndo={changed:Boolean(removed),foreignKept:removed?active(removed).length===desired-1:null}
    if(removed&&await redo.isEnabled()){const k=peer.frames.length;await redo.click();audit.importUndo.redone=Boolean(await until(()=>peer.frames.slice(k).find(f=>JSON.stringify(stable(f))===JSON.stringify(stable(both))),'actual import redo',6000).catch(()=>false))}
   }else audit.importUndo={changed:false,reason:'native Undo disabled'}
   // Real ordinary delete then undo is a separate operation, not a disguised
   // claim that insertion history was preserved.
   const coordinate=await until(()=>a.p.evaluate(color=>{
    for(const c of document.querySelectorAll('canvas.excalidraw__canvas')){let data;try{data=c.getContext('2d').getImageData(0,0,c.width,c.height).data}catch{continue}
     const r=c.getBoundingClientRect()
     for(let y=20;y<c.height-20;y+=3)for(let x=20;x<c.width-20;x+=3){const i=4*(y*c.width+x);if(data[i+3]>220&&color.every((v,k)=>Math.abs(v-data[i+k])<12)){const px=r.left+x*r.width/c.width,py=r.top+y*r.height/c.height;if(document.elementFromPoint(px,py)?.matches('canvas.excalidraw__canvas.interactive'))return{x:px,y:py}}}
    }return null
   },pixel),'visible original fixture color',8000)
   await a.p.locator('label:has([data-testid="toolbar-selection"]):visible').first().click();await a.p.mouse.click(coordinate.x,coordinate.y)
   const n=peer.frames.length;await a.p.keyboard.press('Delete')
   const deleted=await until(()=>peer.frames.slice(n).find(f=>f.some(e=>e.id===ours.id&&e.isDeleted)&&active(f).length===desired-1),'explicit image delete mutation',8000)
   const deletionUndo=await undo.isEnabled();audit.explicitDelete={deleted:true,undoEnabled:deletionUndo,foreignKept:active(deleted).length===desired-1}
   if(deletionUndo){const j=peer.frames.length;await undo.click();audit.explicitDelete.undone=Boolean(await until(()=>peer.frames.slice(j).find(f=>JSON.stringify(stable(f))===JSON.stringify(stable(both))),'actual explicit delete undo restores exact scene',8000).catch(()=>false))}
   audit.status='OBSERVED'
  }catch(e){audit.status='INCOMPLETE';audit.error=e.message;process.exitCode=1}
  finally{await Promise.all(contexts.map(c=>c.close()))}
  results.push(audit);await writeFile(join(out,mode+'.json'),JSON.stringify(audit,null,2)+'\n',{flag:'wx'});console.log('P06_IMAGE_HISTORY_PROBE',JSON.stringify(audit))
 }
 await writeFile(join(out,'result.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'})
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
