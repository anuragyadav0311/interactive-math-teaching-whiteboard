/** A legitimate resize arrives late, after the next construction write earned a stale response. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'

const password='GraphConvergenceFixture!2026'
const select=(scope,name)=>scope.getByRole('button',{name,exact:true})
const card=page=>page.locator('[data-graph3d-card]')
const strip=page=>card(page).getByRole('list',{name:'Results on this graph'})
const tools=page=>page.getByRole('region',{name:'3D math tools'})
const unresolved=page=>page.getByText('A 3D graph edit was not saved.',{exact:false})

async function boardAction(page,name){
  await select(page,'Board menu').click()
  await page.getByText(name,{exact:true}).click()
}


const decode=value=>{
  try { return typeof value==='string'?JSON.parse(value):null } catch { return null }
}
async function until(read,label,timeout=18000){
  for (const deadline=Date.now()+timeout;Date.now()<deadline;await sleep(100)){
    const result=await read()
    if(result)return result
  }
  assert.fail('Did not observe '+label)
}

async function createRoom(stack,owner,peer){
  const token=owner.access_token
  const room=await apiRequest(stack.apiUrl,'POST','/rooms',{token,body:{name:'3D edits and recovery',subject:'Mathematics'}})
  const invite=await apiRequest(stack.apiUrl,'POST','/rooms/'+room.id+'/invitations',{token,body:{}})
  await apiRequest(stack.apiUrl,'POST','/rooms/join',{token:peer.access_token,body:{token:invite.token}})
  await apiRequest(stack.apiUrl,'POST','/rooms/'+room.id+'/members/'+peer.user.id+'/admit',{token,body:{}})
  return room
}
async function start(page,stack,room,account){
  await page.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),account.access_token)
  await page.goto(stack.webUrl+'/classroom/'+room.room_code)
  await page.getByText('Live',{exact:true}).waitFor()
}
async function openTools(page){
  if(await tools(page).isVisible())return
  await select(card(page),'More 3D graph actions').click()
  await page.getByRole('menuitem',{name:'Math tools',exact:true}).click()
  await tools(page).waitFor()
}
async function addTool(page,title){
  await openTools(page)
  const add=select(tools(page),'Add '+title)
  if(!await add.isVisible())await tools(page).locator('summary').filter({hasText:'Add a construction'}).click()
  await add.click()
}
async function stored(page,stack,room,owner){
  const response=await page.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
  return response.ok()?(await response.json()).graphs.find(item=>item.kind==='scene-3d'):null
}
const snapshot=async page=>({
  height:await card(page).evaluate(node=>node.offsetHeight),
  results:await strip(page).locator('li').count(),
  volume:await tools(page).locator('.scene-construction-heading').filter({hasText:'Volume under surface'}).count(),
  save:await page.evaluate(()=>document.querySelector('.lesson-save-label')?.textContent??null),
})

/** Delay one real resize until a second normal edit receives the server's
 * genuine stale response. No request or server reply is synthesized. */
async function delayOneResize(page,stack){
  const state={ready:false,height:null,release:null,resize:null,volume:null,stale:null,
    holdNextAck:false,heldAck:null,releaseAck:null,receipts:[],writes:[]}
  await page.routeWebSocket(url=>url.host===new URL(stack.apiUrl).host&&url.pathname.startsWith('/ws/rooms/'),ws=>{
    const server=ws.connectToServer()
    ws.onMessage(raw=>{
      const event=decode(raw), p=event?.payload
      if(event?.type==='GRAPH_UPDATED'&&p.graph?.kind==='scene-3d'){
        const kinds=p.graph.definition.constructions.map(m=>m.kind)
        state.writes.push({id:p.operationId,base:p.baseRevision,h:p.graph.placement.height,kinds})
        if(state.ready&&!state.resize&&p.graph.placement.height===state.height&&!kinds.includes('volume-under')){
          state.resize=state.writes.at(-1)
          state.release=()=>server.send(raw)
          return
        }
        if(state.resize&&kinds.includes('volume-under')&&!state.volume)state.volume=state.writes.at(-1)
      }
      server.send(raw)
    })
    server.onMessage(raw=>{
      const response=decode(raw)
      if(response?.type==='GRAPH_UPDATE_ACK'){
        state.receipts.push(response.payload)
        if(state.holdNextAck&&response.payload.applied){
          state.holdNextAck=false
          state.heldAck=response.payload
          state.releaseAck=()=>ws.send(raw)
          return
        }
      }
      if(state.volume&&response?.type==='ERROR'&&response.payload.code==='STALE_GRAPH'){
        state.stale={revision:response.payload.currentRevision, height:response.payload.graph.placement.height}
      }
      ws.send(raw)
    })
  })
  return state
}

export async function runSceneCommitConvergence({ stack, browser, label='browser' }){
  const accounts=[]
  for(const role of ['Owner','Reader']){
    accounts.push(await apiRequest(stack.apiUrl,'POST','/auth/register',{
      body:{name:role+' Convergence',email:role.toLowerCase()+'-convergence@example.com',password},
    }))
  }
  const [owner,peer]=accounts
  const room=await createRoom(stack,owner,peer)
  const writer=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  const reader=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  const faults=[]
  for(const page of [writer,reader])page.on('pageerror',error=>faults.push(error.message))
  try{
    const delayed=await delayOneResize(writer,stack)
    await start(writer,stack,room,owner)
    await select(writer,'Add graph').click()
    await writer.locator('.add-graph-option').filter({hasText:'3D scene'}).click()
    const dialog=writer.locator('dialog.graph-editor-dialog[open]')
    await dialog.locator('.editor-choice').filter({hasText:'Surface'}).first().click()
    await dialog.getByRole('textbox',{name:/^Expression for /}).fill('2+x-y')
    await select(dialog,'Add to board').click()
    await dialog.waitFor({state:'hidden'})
    await card(writer).locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
    await addTool(writer,'Tangent plane')
    await strip(writer).locator('li').first().waitFor()
    const baseline=await until(async()=>{
      const scene=await stored(writer,stack,room,owner)
      return scene?.definition.constructions.some(c=>c.kind==='tangent-plane')&&scene
    },'saved baseline tangent')
    await start(reader,stack,room,peer)
    await card(reader).locator('canvas.graph3d-canvas').waitFor()
    await strip(reader).locator('li').first().waitFor()
    const before=await snapshot(writer)
    delayed.height=before.height+24
    delayed.ready=true

    await card(writer).locator('.graph-resize-handle').press('Shift+ArrowDown')
    await until(()=>delayed.resize,'the delayed ordinary resize')
    await addTool(writer,'Volume under surface')
    const rejection=await until(()=>delayed.stale,'the real server stale response')
    assert.equal(rejection.revision,baseline.meta.revision)
    assert.equal(rejection.height,before.height)
    assert.equal(delayed.volume.base,delayed.resize.base+1)

    await unresolved(writer).waitFor()
    delayed.release()
    const volumeReceipt=await until(()=>delayed.receipts.find(r=>r.operationId===delayed.volume.id),'room acknowledgement of recovered volume',24000)
    const resizeReceipt=delayed.receipts.find(r=>r.operationId===delayed.resize.id)
    assert.ok(resizeReceipt?.applied&&volumeReceipt.applied)
    assert.equal(resizeReceipt.revision,baseline.meta.revision+1)
    assert.equal(volumeReceipt.revision,baseline.meta.revision+2)
    const persisted=await until(async()=>{
      const scene=await stored(writer,stack,room,owner)
      return scene?.meta.revision===volumeReceipt.revision&&scene
    },'saved revision with the volume')
    assert.equal(persisted.placement.height,delayed.height)
    assert.deepEqual(persisted.definition.constructions.map(c=>c.kind),['tangent-plane','volume-under'])
    await strip(reader).locator('li').nth(1).waitFor()
    assert.equal(await card(reader).evaluate(node=>node.offsetHeight),delayed.height)
    const initiator=await snapshot(writer)
    assert.deepEqual([initiator.height,initiator.results,initiator.volume],[delayed.height,2,1],
      'positive acknowledgements must restore the rolled-back initiator without a reload')
    await unresolved(writer).waitFor({state:'hidden'})

    // Both edits were accepted on the identical adjacent revisions. Undoing
    // the volume must leave the resize in place; Redo brings the volume back.
    await boardAction(writer,'Undo graph: edit 3d math construction')
    await strip(writer).locator('li').nth(1).waitFor({state:'detached'})
    await strip(reader).locator('li').nth(1).waitFor({state:'detached'})
    assert.equal(await card(writer).evaluate(node=>node.offsetHeight),delayed.height)
    const undoRevision=volumeReceipt.revision+1
    await until(async()=>{
      const scene=await stored(writer,stack,room,owner)
      return scene?.meta.revision===undoRevision && scene.definition.constructions.length===1
    },'the accepted undo is durably saved')
    await boardAction(writer,'Redo graph: edit 3d math construction')
    await strip(writer).locator('li').nth(1).waitFor()
    await strip(reader).locator('li').nth(1).waitFor()
    const redoRevision=undoRevision+1
    await until(async()=>{
      const scene=await stored(writer,stack,room,owner)
      return scene?.meta.revision===redoRevision && scene.definition.constructions.length===2
    },'the accepted redo is durably saved before reloading')
    await writer.reload()
    await writer.getByText('Live',{exact:true}).waitFor()
    await strip(writer).locator('li').nth(1).waitFor()
    assert.equal(await card(writer).evaluate(node=>node.offsetHeight),delayed.height)
    assert.deepEqual(faults,[])
    console.log(label,'CONVERGENCE',JSON.stringify({
      baseline:baseline.meta.revision,stale:rejection.revision,applied:[resizeReceipt.revision,volumeReceipt.revision],
      initiator,peerResults:2,saved:persisted.definition.constructions.map(c=>c.kind),
      savedHeight:persisted.placement.height,reloadedResults:2,
    }))
    console.log(label,'PASS accepted recovery is undoable and survives reconnecting the host')

    const delayAcceptedResize=async height=>{
      delayed.holdNextAck=true
      delayed.heldAck=null
      await card(writer).locator('.graph-resize-handle').press('Shift+ArrowDown')
      await until(()=>delayed.heldAck,'an accepted but undelivered resize receipt')
      await reader.waitForFunction(h=>document.querySelector('[data-graph3d-card]')?.offsetHeight===h,height)
    }
    const checkNoResurrection=async()=>{
      await card(writer).waitFor({state:'detached'})
      await card(reader).waitFor({state:'detached'})
      delayed.releaseAck()
      await writer.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      assert.equal(await card(writer).count(),0)
    }
    // Holder releases the real applied receipt only after both clients
    // observed the deletion. Undo still restores the genuine prior graph.
    const lastHeight=delayed.height+24
    await delayAcceptedResize(lastHeight)
    await select(card(writer),'More 3D graph actions').click()
    await writer.getByRole('menuitem',{name:'Delete 3D graph',exact:true}).click()
    await checkNoResurrection()
    await boardAction(writer,'Undo graph: delete graph')
    await strip(writer).locator('li').nth(1).waitFor()
    await strip(reader).locator('li').nth(1).waitFor()
    assert.equal(await card(writer).evaluate(el=>el.offsetHeight),lastHeight)
    console.log(label,'PASS late confirmed resize does not revive a deleted graph or interfere with explicit Undo')

    // Likewise for a full board Clear, including the durable copy.
    await delayAcceptedResize(lastHeight+24)
    await boardAction(writer,'Clear board…')
    const clear=writer.getByRole('dialog',{name:'Clear the board?'})
    await clear.getByRole('checkbox',{name:/I understand/}).check()
    await select(clear,'Clear board').click()
    await clear.waitFor({state:'hidden'})
    await checkNoResurrection()
    await until(async()=>{
      const response=await writer.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{
        headers:{Authorization:'Bearer '+owner.access_token},
      })
      return response.ok()&&(await response.json()).graphs.length===0
    },'durable clear despite the delayed receipt')
    console.log(label,'PASS a late confirmed resize cannot resurrect the graph after Clear')
  }finally{await Promise.all([writer.close(),reader.close()])}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  process.env.PLAYWRIGHT_BROWSERS_PATH??=join(FRONTEND_DIR,'.pw-browsers')
  const { chromium,webkit }=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
  const label=process.env.INKPLOT_SCENE_ACK_BROWSER??'Chromium'
  const stack=new Stack()
  let browser
  try{
    await stack.start({frontendMode:'fastapi'})
    browser=label==='WebKit'?await webkit.launch({headless:true}):await chromium.launch({
      executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader'],
    })
    await runSceneCommitConvergence({stack,browser,label})
  }finally{await browser?.close();await stack.stop()}
}
