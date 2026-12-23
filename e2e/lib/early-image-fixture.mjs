/** Dev-only transport timing for Q3's actual synthetic image restore.
 * Only in this disposable page: defer delivery of the real Excalidraw API
 * callback until after the real room snapshot+join receipt, and temporarily
 * queue actual follow-up image ACKs. No production test hooks, fake image,
 * change of auth, mutation of frame payload, or synthetic renderer state.
 */
import assert from 'node:assert/strict'

export async function holdEarlyImageSnapshot(page, webUrl, roomCode, imageElementId, fileId) {
  const moduleUrl = webUrl + '/src/components/Whiteboard/ExcalidrawWrapper.tsx'
  let transformed = 0, fault = null
  const init = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const room = ${JSON.stringify(roomCode)}, imageId = ${JSON.stringify(imageElementId)}
    const f = window.__q3ImageFixture = { delivered:false, held:false, imageSnapshot:false, joined:false, acks:[], released:false, overflow:false }
    window.__q3ObserveApi = (callback, api) => {
      f.api = api
      if (f.delivered) { callback?.(api); return }
      f.held = true
      f.deliver = () => { f.delivered = true; callback?.(api) }
    }
    const descriptor = Object.getOwnPropertyDescriptor(WebSocket.prototype,'onmessage')
    Object.defineProperty(WebSocket.prototype,'onmessage',{...descriptor,set(handler) {
      if (typeof handler !== 'function') return descriptor.set.call(this,handler)
      const ws = this
      descriptor.set.call(ws,function(event) {
        let frame; try { frame=JSON.parse(event.data) } catch {}
        if(frame?.roomId === room) {
          if(frame.type === 'BOARD_SNAPSHOT' && frame.payload?.elements?.some(e=>e.id===imageId&&!e.isDeleted)) {
            f.imageSnapshot=true; f.lease=frame.payload.annotationLease
          }
          if(frame.type === 'USER_PRESENCE' && f.lease && frame.payload?.joinReady?.lease===f.lease) f.joined=true
          if(!f.released && frame.type==='BOARD_ACK' && frame.payload?.elements?.some(e=>e.id===imageId)) {
            if(f.acks.length >= 16) { f.overflow=true; return handler.call(ws,event) }
            f.acks.push(()=>handler.call(ws,event)); return
          }
        }
        return handler.call(ws,event)
      })
    }})
    f.releaseAcks = () => {
      f.released = true
      for(const deliver of f.acks.splice(0)) deliver()
    }
  })()` })
  // Match only the actual dev wrapper module. The test replaces precisely its
  // imperative callback delivery with the timing function above; all other
  // source and application behavior is the real repository implementation.
  const off = page.connection.on(message => {
    if (message.sessionId !== page.sessionId || message.method !== 'Fetch.requestPaused') return
    const p = message.params
    void (async () => {
      try {
        assert(p.request.url === moduleUrl || p.request.url.startsWith(moduleUrl + '?'))
        assert.equal(p.responseStatusCode, 200, 'expected actual development wrapper module')
        const result = await page.send('Fetch.getResponseBody', { requestId:p.requestId })
        const body = result.base64Encoded ? Buffer.from(result.body,'base64').toString('utf8') : result.body
        const marker = /excalidrawAPI:\s*onExcalidrawAPI\b/g
        assert.equal([...body.matchAll(marker)].length, 1, 'test-only API timing seam must match the real callback exactly once')
        const modified = body.replace(marker,'excalidrawAPI: (api) => window.__q3ObserveApi(onExcalidrawAPI, api)')
        transformed += 1
        await page.send('Fetch.fulfillRequest', {
          requestId:p.requestId, responseCode:p.responseStatusCode,
          responseHeaders:(p.responseHeaders??[]).filter(h=>!['content-length','content-encoding','etag'].includes(h.name.toLowerCase())),
          body:Buffer.from(modified).toString('base64'),
        })
      } catch(error) {
        fault = error
        await page.send('Fetch.continueRequest',{requestId:p.requestId}).catch(()=>{})
      }
    })()
  })
  try {
    await page.send('Network.enable')
    await page.send('Network.setCacheDisabled',{cacheDisabled:true})
    await page.send('Fetch.enable',{patterns:[{urlPattern:moduleUrl+'*',requestStage:'Response'}]})
  } catch(error) { off(); throw error }
  let closed = false
  return {
    async deliverAfterSnapshot() {
      try {
        await page.waitFor(`Boolean(window.__q3ImageFixture?.held && !window.__q3ImageFixture.delivered &&
          window.__q3ImageFixture.imageSnapshot && window.__q3ImageFixture.joined)`,
        {label:'actual saved image snapshot and matching join receipt before the vendor API callback'})
      } catch (error) { if(fault)throw fault;throw error }
      if(fault)throw fault
      assert.equal(transformed,1,'actual dev module callback was wrapped once')
      await page.evaluate('window.__q3ImageFixture.deliver()')
      await page.waitFor(`Boolean(window.__q3ImageFixture?.api?.getSceneElementsIncludingDeleted()
        .some(e=>e.id===${JSON.stringify(imageElementId)}&&!e.isDeleted))`,
      {label:'the actual queued snapshot image applied to the host editor'})
    },
    async inspect() {
      return page.evaluate(`(()=>{
        const f=window.__q3ImageFixture, api=f.api, state=api.getAppState()
        const image=api.getSceneElementsIncludingDeleted().find(e=>e.id===${JSON.stringify(imageElementId)}&&!e.isDeleted)
        const canvas=document.querySelector('.excalidraw canvas')?.getBoundingClientRect()
        return {image: image?{x:image.x,y:image.y,width:image.width,height:image.height}:null,
          cached:Boolean(api.getFiles()[${JSON.stringify(fileId)}]), delivered:f.delivered,
          ackReleased:f.released, heldAcks:f.acks.length, overflow:f.overflow,
          joined:f.joined, imageSnapshot:f.imageSnapshot, zoom:state.zoom.value,
          scroll:[state.scrollX,state.scrollY],offset:[state.offsetLeft,state.offsetTop],
          canvas:canvas?[canvas.width,canvas.height]:null,theme:state.theme}
      })()`)
    },
    async release() {
      if(closed)return
      closed=true
      try {
        await page.evaluate('window.__q3ImageFixture?.releaseAcks()')
      } finally {
        off()
        await page.send('Fetch.disable').catch(()=>{})
        await page.send('Network.setCacheDisabled',{cacheDisabled:false}).catch(()=>{})
        await page.send('Network.disable').catch(()=>{})
        await page.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:init.identifier}).catch(()=>{})
      }
    },
  }
}
