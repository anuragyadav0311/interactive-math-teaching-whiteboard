import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

async function setTheme(page, theme) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  await page.locator('.classroom-header-menu > summary').click()
  await page.getByRole('button', { name: 'Switch to '+theme+' theme', exact: true }).click()
  await page.locator('html[data-theme="'+theme+'"]').waitFor()
  const summary = page.locator('.classroom-header-menu[open] > summary')
  if (await summary.count()) await summary.click()
}

async function press(locator, touch=false) {
  await (touch ? locator.tap() : locator.click())
}

async function inspectFromKeyboard(card) {
  const viewport = card.locator('.graph3d-viewport')
  await viewport.press('i')
  const readout=viewport.getByRole('status')
  await readout.waitFor()
  return readout
}

async function zoomTo98(page, card) {
  for (let n=0; n<8; n++) {
    const zoom = await card.evaluate(el => el.getBoundingClientRect().width/el.offsetWidth)
    if (Math.abs(zoom - .98) < .006) return zoom
    const point=await page.evaluate(() => {
      for (let y=230;y<innerHeight-70;y+=50) {
        for (let x=innerWidth-80;x>innerWidth*.6;x-=40) {
          if (document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')) return {x,y}
        }
      }
      return null
    })
    assert.ok(point,'a bare board point exists to zoom')
    await page.mouse.move(point.x,point.y)
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, Math.max(-8, Math.min(8, (zoom-.98)*100)))
    await page.keyboard.up('Control')
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
  return card.evaluate(el => el.getBoundingClientRect().width/el.offsetWidth)
}

async function geometry(card) {
  return card.evaluate(el => {
    const b=node=>node?.getBoundingClientRect().toJSON()
    const rect=b(el), strip=el.querySelector('.math-result-strip')
    const tile=strip?.querySelector('li')
    const plot=el.querySelector('.graph3d-viewport')
    const viewport=b(plot), ruler=b(el.querySelector('.graph-card-header'))
    return {
      rect,ruler,viewport,strip:b(strip),tile:b(tile),
      limit:{clientHeight:strip?.clientHeight,scrollHeight:strip?.scrollHeight,clientWidth:strip?.clientWidth,scrollWidth:strip?.scrollWidth},
      metrics:[...el.querySelectorAll('.math-result-strip dd')].map(x=>[x.previousElementSibling.innerText,x.dataset.resultValue]),
      label:el.querySelector('.graph3d-readout')?.innerText,
      controls:[...el.querySelectorAll('.graph-card-header button')].filter(node=>b(node)?.width).map(node=>({ label:node.getAttribute('aria-label'), width:b(node).width,height:b(node).height, icon:node.querySelector('svg')?.getAttribute('width')})),
    }
  })
}

async function newScene({stack,browser,owner,width}) {
  const touch = width===390
  const context=await browser.newContext({viewport:{width,height:touch?844:900},reducedMotion:'reduce',hasTouch:touch,isMobile:touch,deviceScaleFactor:1})
  const token=owner.access_token
  const room=await apiRequest(stack.apiUrl,'POST','/rooms',{token,body:{name:'Wave and tangent',subject:'Mathematics'}})
  const page=await context.newPage()
  page.setDefaultTimeout(12_000)
  const errors=[]
  page.on('pageerror', e=>errors.push(e.message))
  await page.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),token)
  await page.goto(stack.webUrl+'/classroom/'+room.room_code)
  await page.getByText('Live',{exact:true}).waitFor()
  await press(page.getByRole('button',{name:'Add graph',exact:true}), touch)
  await press(page.locator('.add-graph-option').filter({hasText:'3D scene'}),touch)
  const dialog=page.locator('dialog.graph-editor-dialog[open]')
  await press(dialog.locator('.editor-choice').filter({hasText:'Surface'}).first(),touch)
  await dialog.getByRole('textbox',{name:/^Expression for /}).fill('sin(2*x)*cos(y)')
  await press(dialog.getByRole('button',{name:'Add to board',exact:true}),touch)
  await dialog.waitFor({state:'hidden'})
  const card=page.locator('[data-graph3d-card]')
  await card.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
  const math=page.getByRole('region',{name:'3D math tools',exact:true})
  const openMath=async ()=>{
    if (await math.isVisible()) return
    await press(card.getByRole('button',{name:'More 3D graph actions',exact:true}),touch)
    await press(page.getByRole('menuitem',{name:'Math tools',exact:true}),touch)
    await math.waitFor()
  }
  const closeMath=async ()=>{
    if (!await math.isVisible()) return
    await press(page.locator('.workspace-inspector-frame').filter({has:math}).getByRole('button',{name:'Close inspector',exact:true}),touch)
    await math.waitFor({state:'hidden'})
  }
  const add=async name=>{
    const button=math.getByRole('button',{name:'Add '+name,exact:true})
    if (!await button.isVisible()) await press(math.locator('summary').filter({hasText:'Add a construction'}),touch)
    await press(button,touch)
  }
  await openMath()
  await add('Tangent plane')
  const settings=math.locator('summary').filter({hasText:'Settings'})
  await press(settings,touch)
  const x=math.getByLabel('Point x',{exact:true})
  await x.fill('1')
  await x.press('Enter')
  await press(settings,touch)
  const strip=card.getByRole('list',{name:'Results on this graph'})
  await strip.locator('dd[data-result-value="-0.83229"]').waitFor()
  if (touch) await closeMath()
  return {page,context,card,math,strip,add,openMath,closeMath,errors,touch}
}

async function expectView(page, card, view, compact, touch) {
  const labels = {top:['Top','x–y plane'],front:['Front','x–z plane'],side:['Side','y–z plane'],isometric:['Isometric','all three axes']}
  const [name, axes] = labels[view]
  const viewport = card.locator('canvas.graph3d-canvas')
  const beforeFrames = Number(await viewport.getAttribute('data-graph3d-frames'))
  const previous = await card.getAttribute('data-graph3d-view')
  if (compact) {
    const trigger=card.getByRole('button',{name:'Camera views',exact:true})
    await press(trigger,touch)
    const menu=page.getByRole('menu',{name:'Camera views',exact:true})
    await menu.waitFor()
    const option=menu.getByRole('menuitem',{name:name+' view · '+axes,exact:true})
    const r=await menu.boundingBox()
    assert.ok(r && r.x >= 0 && r.x+r.width<=await page.evaluate(()=>innerWidth),'the Views popup fits the viewport')
    await press(option,touch)
    await menu.waitFor({state:'hidden'})
  } else {
    const control=card.getByRole('button',{name:name+' view',exact:true})
    assert.match(await control.getAttribute('title'),new RegExp(axes))
    const description=await control.getAttribute('aria-describedby')
    assert.ok(description && (await card.locator('[id="'+description+'"]').textContent()).includes(axes))
    await press(control)
    assert.equal(await control.getAttribute('aria-pressed'),'true')
  }
  await page.waitForFunction(view=>document.querySelector('[data-graph3d-card]')?.dataset.graph3dView===view, view)
  if (previous!==view) {
    await page.waitForFunction(start=>Number(document.querySelector('.graph3d-canvas')?.dataset.graph3dFrames)>start,beforeFrames)
  }
}

async function pickSurface(page, card, touch) {
  const position=await card.locator('canvas.graph3d-canvas').evaluate(canvas=>{
    const gl=canvas.getContext('webgl2')
    if(!gl) return null
    const box=canvas.getBoundingClientRect()
    const {width,height}=canvas
    const rgba=new Uint8Array(width*height*4)
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
    const blue=(x,y)=>{
      const i=(y*width+x)*4
      return rgba[i+2]-rgba[i]>65 && rgba[i+2]-rgba[i+1]>23
    }
    let best=null, distance=Infinity
    for(let y=7;y<height-7;y+=6) for(let x=7;x<width-7;x+=6) {
      if(!blue(x,y)||!blue(x+2,y)||!blue(x-2,y)||!blue(x,y+2)||!blue(x,y-2)) continue
      const u=x/width,v=1-y/height
      const px=box.left+u*box.width,py=box.top+v*box.height
      const d=(u-.5)**2+(v-.5)**2
      if(d<distance && document.elementFromPoint(px,py)===canvas) { best={x:px,y:py}; distance=d }
    }
    return best
  })
  assert.ok(position,'a real rendered surface point is unobscured')
  if(touch) await page.touchscreen.tap(position.x,position.y)
  else await page.mouse.click(position.x,position.y)
  await card.locator('.graph3d-readout[role="status"]:not(.is-hover)').waitFor()
}

async function assertPoint(card) {
  const status=card.locator('.graph3d-readout[role="status"]')
  const text=await status.locator('.graph3d-readout-text').innerText()
  assert.match(text,/^Point ≈ \([-\d., e+]+\)$/)
  assert.match(await status.locator('.visually-hidden').textContent(),/^Surface point, approximately x .+, y .+, z /)
  assert.equal(await status.locator('.graph3d-readout-text').getAttribute('aria-hidden'),'true')
}

async function assertFooter(card) {
  const g=await geometry(card)
  assert.deepEqual(g.metrics,[['Slope ∂z/∂x','-0.83229'],['Slope ∂z/∂y','0']])
  assert.ok(g.strip.top>=g.viewport.bottom-.5,'the results never cross into the scene')
  assert.ok(g.strip.bottom<=g.rect.bottom-3,'the scrollable result region stays inside the graph border')
  assert.ok(g.tile.bottom<=g.strip.bottom+1,'both values and the point fit in the visible single-result footer')
  assert.ok(g.limit.scrollHeight<=g.limit.clientHeight+1,'the fixture’s single result needs no vertical scroll')
  assert.ok(g.controls.every(c=>c.width>=25&&c.height>=24),'controls are not squeezed')
  return g
}

async function visibilityDoesNotReframe(fixture) {
  const {card,strip,math,openMath,closeMath,touch}=fixture
  const sceneFrame = () => card.evaluate(el => {
    const outer=el.getBoundingClientRect()
    const plot=el.querySelector('.graph3d-viewport').getBoundingClientRect()
    const canvas=el.querySelector('canvas.graph3d-canvas')
    return [plot.left-outer.left,plot.top-outer.top,plot.width,plot.height,canvas.width,canvas.height]
  })
  await openMath()
  const original = await sceneFrame()
  const entry=math.locator('.scene-construction').filter({hasText:'Tangent plane'}).first()
  const hide=entry.getByRole('button',{name:'Hide construction',exact:true})
  if(!await hide.isVisible()) await press(entry.locator('.scene-construction-heading'),touch)
  await press(hide,touch)
  await strip.waitFor({state:'detached'})
  assert.deepEqual(await sceneFrame(),original,'hide leaves the 3D viewport and buffer in place inside the card')
  await press(entry.getByRole('button',{name:'Show construction',exact:true}),touch)
  await strip.locator('dd[data-result-value="-0.83229"]').waitFor()
  await closeMath()
  assert.deepEqual(await sceneFrame(),original,'show leaves the 3D viewport and buffer in place inside the card')
}

async function assertInspectorFocusHandoff({ page, card, math, strip, openMath, closeMath }) {
  const trigger = card.getByRole('button',{name:'More 3D graph actions',exact:true})
  const focusedTrigger = card.locator('button[aria-label="More 3D graph actions"]:focus')
  const dismiss = page.locator('.workspace-inspector-frame').filter({has:math})
    .getByRole('button',{name:'Close inspector',exact:true})
  // Real Escape still returns to the named opener. A later real Tab and
  // keyboard arrow then use the list, not the canvas's pan shortcut.
  await dismiss.press('Escape')
  await math.waitFor({state:'hidden'})
  await focusedTrigger.waitFor()
  assert.ok(await trigger.evaluate(el=>el===document.activeElement))
  const resultsFocused = () => strip.evaluate(el=>el===document.activeElement)
  for (let i=0;i<8 && !await resultsFocused();i++) await page.keyboard.press('Tab')
  assert.ok(await resultsFocused(),'the results list is reachable from the opener by Tab')
  assert.ok(await strip.evaluate(el=>el.scrollWidth>el.clientWidth))
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(()=>document.activeElement?.matches('.math-result-strip') && document.activeElement.scrollLeft>0)
  await page.keyboard.press('Home')
  await page.waitForFunction(()=>document.activeElement?.matches('.math-result-strip') && document.activeElement.scrollLeft===0)
  await openMath()
  await closeMath()
  await focusedTrigger.waitFor()

  // Give the next focus move the earliest possible ordering after DOM
  // removal (before delayed focus restoration). The close and the arrow
  // still come from real browser input. Without the guard, the opener
  // steals focus at the next paint and the list never gets ArrowRight.
  await openMath()
  await strip.evaluate(result => {
    const math = document.querySelector('[data-scene-math-tools]')
    const steps = []
    const record = () => steps.push(document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName)
    document.addEventListener('focusin',record)
    const observer = new MutationObserver(() => {
      if (math.isConnected) return
      observer.disconnect()
      result.focus({ preventScroll:true })
      requestAnimationFrame(() => requestAnimationFrame(() => {
        record()
        document.removeEventListener('focusin',record)
        result.dataset.closeFocusOrder=JSON.stringify(steps)
      }))
    })
    observer.observe(document.body,{childList:true,subtree:true})
  })
  await closeMath()
  await page.locator('.math-result-strip[data-close-focus-order]').waitFor()
  const focusOrder=JSON.parse(await strip.getAttribute('data-close-focus-order'))
  assert.deepEqual(focusOrder.slice(-2),['Results on this graph','Results on this graph'],
    'closing the inspector must not overwrite a later focus move: '+focusOrder.join(' → '))
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(()=>document.activeElement?.matches('.math-result-strip') && document.activeElement.scrollLeft>0)
  console.log('PASS Escape and Close return focus; next focus survives inspector close and trusted arrows scroll results')
}

/** Run the keyboard contract without unrelated camera and footer-layout checks. */
export async function runGraphInspectorFocus({ stack, browser }) {
  const owner = await apiRequest(stack.apiUrl,'POST','/auth/register',{
    body:{name:'Inspector focus fixture',email:'inspector-focus-fixture@example.com',password:'InspectorFocusFixture!2026'},
  })
  const fixture = await newScene({stack,browser,owner,width:1440})
  const {page,card,strip,context,errors} = fixture
  try {
    const resize = card.locator('.graph-resize-handle')
    let width = await card.evaluate(el=>el.offsetWidth)
    for (let n=0;n<12 && width>340;n++) {
      await resize.press('Shift+ArrowLeft')
      await page.waitForFunction(old=>document.querySelector('[data-graph3d-card]')?.offsetWidth<old,width)
      width = await card.evaluate(el=>el.offsetWidth)
    }
    assert.ok(width <= 340, 'narrow card needed for real horizontal overflow')
    await fixture.openMath()
    await fixture.add('Volume under surface')
    await strip.locator('li').nth(1).waitFor()
    await assertInspectorFocusHandoff(fixture)
    assert.deepEqual(errors,[])
  } finally { await context.close() }
}

export async function runGraphChrome({ stack, browser, evidence }) {
  if (evidence) await mkdir(evidence,{recursive:true})
  const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'Graph chrome fixture',email:'graph-chrome-fixture@example.com',password:'GraphChromeFixture!2026'}})
  for (const width of [1440,390]) {
    const fixture=await newScene({stack,browser,owner,width})
    const {page,context,card,strip,add,openMath,closeMath,errors,touch}=fixture
    try {
      if (width===1440) assert.ok(Math.abs(await zoomTo98(page,card)-.98)<.006)
      for (const size of width===1440?['normal','narrow']:['phone']) {
        const compact=size!=='normal'
        if (size==='narrow') {
          const handle=card.locator('.graph-resize-handle')
          for(let i=0;i<9;i++) await handle.press('Shift+ArrowLeft')
          await page.waitForFunction(()=>document.querySelector('[data-graph3d-card]')?.offsetWidth < 370)
        }
        for (const theme of ['dark','light']) {
          await setTheme(page,theme)
          await inspectFromKeyboard(card)
          await assertPoint(card)
          const measured=await assertFooter(card)
          if(touch) assert.ok(measured.controls.filter(c=>c.label?.includes('Zoom')||c.label==='Camera views'||c.label==='More 3D graph actions').every(c=>c.width>=43&&c.height>=43),'phone camera targets have the shared touch dimensions')
          console.log('PASS',size,width,theme,JSON.stringify({footroom:measured.rect.bottom-measured.tile.bottom,
            header:measured.ruler.height,plot:measured.viewport.height,metrics:measured.metrics}))
          if(evidence) await page.screenshot({path:join(evidence,[size,width,theme].join('-')+'.png'),scale:'css'})
          await card.locator('.graph3d-viewport').press('Escape')
        }
        await visibilityDoesNotReframe(fixture)
        if(touch){
          const hide=page.getByRole('button',{name:'Hide properties',exact:true})
          if(await hide.isVisible()) await hide.tap()
        }
        for(const view of ['top','front','side','isometric']) await expectView(page,card,view,compact,touch)
        await pickSurface(page,card,touch)
        await assertPoint(card)
        if(touch && evidence) await page.screenshot({path:join(evidence,'phone-390-plot.png'),scale:'css'})
        console.log('PASS',size,'actual 3D views and trusted pointer/touch point, names and keyboard status')
        if(compact){
          const trigger=card.getByRole('button',{name:'Camera views',exact:true})
          await trigger.press('ArrowDown')
          const menu=page.getByRole('menu',{name:'Camera views',exact:true})
          await menu.waitFor()
          const iso=menu.getByRole('menuitem',{name:'Isometric view · all three axes',exact:true})
          assert.equal(await iso.getAttribute('aria-current'),'true')
          await page.waitForFunction(()=>document.activeElement?.textContent?.includes('Top view'))
          await page.keyboard.press('ArrowDown')
          await page.waitForFunction(()=>document.activeElement?.textContent?.includes('Front view'))
          if(evidence) await page.screenshot({path:join(evidence,'views-'+size+'-'+width+'.png'),scale:'css'})
          await page.keyboard.press('Escape')
          await menu.waitFor({state:'hidden'})
          assert.ok(await trigger.evaluate(el=>el===document.activeElement),'Escape returns focus to Views')
        }
      }
      if (width===1440) {
        const resize=card.locator('.graph-resize-handle')
        for(let i=0;i<10;i++) await resize.press('Shift+ArrowUp')
        await page.waitForFunction(()=>document.querySelector('[data-graph3d-card]')?.offsetHeight === 180)
        await assertFooter(card)
        console.log('PASS shortest supported 3D card holds both slopes inside its border')
        for(let i=0;i<10;i++) await resize.press('Shift+ArrowDown')
        await page.waitForFunction(()=>document.querySelector('[data-graph3d-card]')?.offsetHeight === 420)
        await openMath()
        const plot=(await geometry(card)).viewport
        await add('Volume under surface')
        await strip.locator('li').nth(1).waitFor()
        assert.deepEqual((await geometry(card)).viewport,plot,'a second listed result does not reframe the first')
        await assertInspectorFocusHandoff(fixture)
        const beforePhone=await geometry(card)
        assert.ok(beforePhone.strip.bottom<beforePhone.rect.bottom,'scroll remains within the card')
        for(let i=0;i<15;i++) await resize.press('Shift+ArrowRight')
        await card.locator('.graph3d-view-short').filter({hasText:'Top'}).waitFor()
        if(evidence) await page.screenshot({path:join(evidence,'wide-1440-views.png'),scale:'css'})
        await press(page.getByRole('button',{name:'Add graph',exact:true}))
        await press(page.locator('.add-graph-option').filter({hasText:'2D graph'}))
        const dialog=page.locator('dialog.graph-editor-dialog[open]')
        await dialog.locator('input[id^="graph-expression-"]').first().fill('x')
        await press(dialog.getByRole('button',{name:'Add to board',exact:true}))
        await dialog.waitFor({state:'hidden'})
        const controlSize=el=>[el.offsetWidth,el.offsetHeight,el.querySelector('svg')?.getAttribute('width')]
        const two=await page.getByRole('button',{name:'Fit graph to its curves',exact:true}).evaluate(controlSize)
        const three=await card.getByRole('button',{name:'Zoom in',exact:true}).evaluate(controlSize)
        assert.deepEqual(three,two,'the normal 3D icon and hit target match the shared 2D geometry')
        console.log('PASS horizontal results scroll stays in the card and controls match 2D')
      }
      assert.deepEqual(errors,[])
    } finally { await context.close() }
  }
}
if (pathToFileURL(process.argv[1]).href===import.meta.url) {
  const stack=new Stack()
  const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
  let browser
  try {
    await stack.start({frontendMode:'fastapi'})
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']})
    await runGraphChrome({ stack,browser,evidence:process.env.INKPLOT_GRAPH_CHROME_EVIDENCE })
  } finally { await browser?.close(); await stack.stop() }
}
