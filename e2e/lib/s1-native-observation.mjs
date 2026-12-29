/** Read-only diagnostic for the actual dev-only vendor callback. No app state,
 * frames, input or callback timing are changed. */
import assert from 'node:assert/strict'
export async function observeS1NativeState(page,webUrl){
  const moduleUrl=webUrl+'/src/components/Whiteboard/ExcalidrawWrapper.tsx'
  let transformed=0,fault=null
  const init=await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`window.__s1ObserveApi=(callback,api)=>{
    window.__s1ReadOnlyState=id=>{
      const s=api.getAppState(),e=api.getSceneElementsIncludingDeleted().find(x=>x.id===id&&!x.isDeleted)
      const rect=node=>{const r=node?.getBoundingClientRect();return r?{left:r.left,top:r.top,width:r.width,height:r.height}:null}
      const canvas=document.querySelector('.excalidraw canvas.interactive')||document.querySelector('.excalidraw canvas')
      const active=document.activeElement
      return {id,element:e?{id:e.id,x:e.x,y:e.y,width:e.width,height:e.height,angle:e.angle,text:e.text,opacity:e.opacity}:null,
        activeTool:s.activeTool.type,selectedIds:Object.keys(s.selectedElementIds).filter(k=>s.selectedElementIds[k]),
        editingId:s.editingTextElement?.id??null,zoom:s.zoom.value,scroll:[s.scrollX,s.scrollY],offset:[s.offsetLeft,s.offsetTop],canvas:rect(canvas),
        active:{tag:active?.tagName,testid:active?.getAttribute('data-testid')},textareas:[...document.querySelectorAll('.excalidraw textarea')].map(t=>({value:t.value,rect:rect(t),isActive:active===t})),
        sceneCenter:e?{x:(e.x+e.width/2+s.scrollX)*s.zoom.value+s.offsetLeft,y:(e.y+e.height/2+s.scrollY)*s.zoom.value+s.offsetTop}:null,
        legacyTarget:e&&canvas?{x:rect(canvas).left+e.x+20,y:rect(canvas).top+e.y+10}:null}
    }
    callback?.(api)
  }`})
  const off=page.connection.on(message=>{
    if(message.sessionId!==page.sessionId||message.method!=='Fetch.requestPaused')return
    const p=message.params
    void(async()=>{
      try{
        assert(p.request.url===moduleUrl||p.request.url.startsWith(moduleUrl+'?'))
        assert.equal(p.responseStatusCode,200)
        const result=await page.send('Fetch.getResponseBody',{requestId:p.requestId})
        const body=result.base64Encoded?Buffer.from(result.body,'base64').toString('utf8'):result.body
        const marker=/excalidrawAPI:\s*onExcalidrawAPI\b/g
        assert.equal([...body.matchAll(marker)].length,1)
        const modified=body.replace(marker,'excalidrawAPI: (api) => window.__s1ObserveApi(onExcalidrawAPI, api)')
        transformed++
        await page.send('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:p.responseStatusCode,responseHeaders:(p.responseHeaders??[]).filter(h=>!['content-length','content-encoding','etag'].includes(h.name.toLowerCase())),body:Buffer.from(modified).toString('base64')})
      }catch(e){fault=e;await page.send('Fetch.continueRequest',{requestId:p.requestId}).catch(()=>{})}
    })()
  })
  try{
    await page.send('Network.enable')
    await page.send('Network.setCacheDisabled',{cacheDisabled:true})
    await page.send('Fetch.enable',{patterns:[{urlPattern:moduleUrl+'*',requestStage:'Response'}]})
  }catch(e){off();throw e}
  return async()=>{
    try{
      if(fault)throw fault
      assert.equal(transformed,1,'actual wrapper callback observed once')
      assert(await page.evaluate("typeof window.__s1ReadOnlyState==='function'"))
    }finally{
      off()
      await page.send('Fetch.disable').catch(()=>{})
      await page.send('Network.setCacheDisabled',{cacheDisabled:false}).catch(()=>{})
      await page.send('Network.disable').catch(()=>{})
      await page.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:init.identifier}).catch(()=>{})
    }
  }
}
