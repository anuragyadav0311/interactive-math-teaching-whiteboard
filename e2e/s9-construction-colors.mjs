/** Trusted palette interaction and rendered colour across saved, shared, and exported constructions. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readPpm } from './lib/pdfRaster.mjs'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

const palette = [
  { name: 'Teal', hex: '#0d9488', colorClass: 'teal' },
  { name: 'Rose', hex: '#e11d48', colorClass: 'rose' },
  { name: 'Orchid', hex: '#c026d3', colorClass: 'orchid' },
  { name: 'Orange', hex: '#ea580c', colorClass: 'orange' },
]
const definitions = {
  '2D': [
    { kind: 'integral', title: 'Definite integral', label: 'Fill color', original: '#4f46e5', ink: palette[0] },
    { kind: 'tangent', title: 'Tangent or secant', label: 'Line color', original: '#db2777', ink: palette[1] },
  ],
  '3D': [
    { kind: 'volume-under', title: 'Volume under surface', label: 'Volume color', original: '#0ea5e9', ink: palette[2] },
    { kind: 'tangent-plane', title: 'Tangent plane', label: 'Plane color', original: '#ef4444', ink: palette[3] },
  ],
}

const action = (p, name) => p.getByRole('button', { name, exact: true })
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const hit = (locator, touch) => touch ? locator.tap() : locator.click()

async function setTheme(page, theme) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  const menu = page.locator('.classroom-header-menu > summary')
  if (!await page.locator('.classroom-header-menu[open]').count()) await menu.click()
  await action(page, 'Switch to '+theme+' theme').click()
  await page.locator('html[data-theme='+theme+']').waitFor()
  if (await page.locator('.classroom-header-menu[open]').count()) await menu.click()
  await settle(page)
}

async function startPage(browser, stack, room, token, width) {
  const touch = width === 390
  const context = await browser.newContext({
    viewport: { width, height: touch ? 844 : 900 }, deviceScaleFactor: 1,
    reducedMotion: 'reduce', hasTouch: touch, isMobile: touch, acceptDownloads: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12_000)
  const faults = []
  page.on('pageerror', error => faults.push(error.message))
  await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), token)
  await page.goto(stack.webUrl + '/classroom/' + room.room_code)
  await page.getByText('Live', { exact: true }).waitFor()
  return { context, page, faults, touch }
}

function workspace(page, kind, touch) {
  const card = page.locator(kind === '2D' ? 'article[data-graph-view]' : '[data-graph3d-card]')
  const math = page.getByRole('region', { name: kind === '2D' ? 'Math tools' : '3D math tools', exact: true })
  const plot = card.locator(kind === '2D' ? '.graph-canvas-svg' : 'canvas.graph3d-canvas[data-graph3d-frames]')
  const openMath = async () => {
    if (await math.isVisible()) return
    if (kind === '3D') {
      await hit(action(card, 'More 3D graph actions'), touch)
      await hit(page.getByRole('menuitem', { name: 'Math tools', exact: true }), touch)
    } else await hit(action(card, 'Math tools'), touch)
    await math.waitFor()
  }
  const select = async construction => {
    await openMath()
    const heading = kind === '2D' ? action(math, construction.title)
      : math.locator('.scene-construction-heading').filter({ hasText: construction.title })
    await heading.waitFor()
    if (await heading.getAttribute('aria-expanded') !== 'true') await hit(heading, touch)
    return kind === '2D' ? math.locator('.graph-math-editor') : heading.locator('..')
  }
  const settings = async construction => {
    const selected = await select(construction)
    const disclosure = selected.locator('summary').filter({ hasText: /^Settings$/ })
    if (await disclosure.evaluate(element => !element.parentElement.open)) await hit(disclosure, touch)
    const field = selected.getByRole('group', { name: construction.label, exact: true })
    await field.waitFor()
    return field
  }
  const swatch = construction => kind === '2D'
    ? action(math, construction.title).locator('.graph-math-swatch')
    : math.locator('.scene-construction-heading').filter({ hasText: construction.title }).locator('.workspace-mark-swatch')
  return { page, card, math, plot, openMath, select, settings, swatch }
}

async function addGraph(page, kind, touch, ws) {
  await hit(action(page, 'Add graph'), touch)
  await hit(page.locator('.add-graph-option').filter({ hasText: kind === '3D' ? '3D scene' : '2D graph' }), touch)
  const editor = page.locator('dialog.graph-editor-dialog[open]')
  if (kind === '3D') {
    await hit(editor.locator('.editor-choice').filter({ hasText: 'Surface' }).first(), touch)
    await editor.getByRole('textbox', { name: /^Expression for / }).fill('4-x^2/4-y^2/4')
  } else await editor.locator('input[id^="graph-expression-"]').first().fill('1+x^2')
  await hit(action(editor, 'Add to board'), touch)
  await editor.waitFor({ state: 'hidden' })
  await ws.plot.waitFor()
}

async function addConstruction(ws, kind, construction, touch) {
  await ws.openMath()
  if (kind === '3D') {
    const add = action(ws.math, 'Add '+construction.title)
    if (!await add.isVisible()) await hit(ws.math.locator('summary').filter({ hasText: 'Add a construction' }), touch)
    await hit(add, touch)
  } else await hit(ws.math.locator('[data-add-construction='+construction.kind+']'), touch)
  const selected = await ws.select(construction)
  if (kind === '2D') {
    const fields = construction.kind === 'tangent' ? [['At x', 0]] : [['From', -2], ['To', 2]]
    for (const [label, value] of fields) {
      const input = selected.getByLabel(label, { exact: true })
      await input.fill(String(value))
      await input.press('Enter')
    }
  }
}

const cssRgb = hex => 'rgb('+[1,3,5].map(i => parseInt(hex.slice(i,i+2),16)).join(', ')+')'

async function waitSwatch(ws, construction, color) {
  const swatch = await ws.swatch(construction).elementHandle()
  try {
    await ws.page.waitForFunction(({ swatch, css }) =>
      swatch.isConnected && getComputedStyle(swatch).backgroundColor === css,
    { swatch, css: cssRgb(color) })
  } finally { await swatch.dispose() }
}

const wait2D = async (ws, construction, color) => ws.plot.locator(
  construction.kind === 'tangent'
    ? 'path[stroke="'+color+'"][stroke-dasharray]'
    : 'path[fill="'+color+'"]',
).first().waitFor({ state: 'attached' })

async function waitStored(page, stack, room, token, test) {
  for (let attempt=0; attempt<105; attempt++) {
    const response = await page.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson', {
      headers: { Authorization:'Bearer '+token },
    })
    if (response.ok()) {
      const graph = (await response.json()).graphs[0]
      if (graph && test(graph.definition.constructions ?? [])) return graph
    }
    await new Promise(resolve => setTimeout(resolve,130))
  }
  assert.fail('Construction status never appeared in the persisted lesson')
}

const matches = (values, expected) => expected.every(([kind,color]) =>
  values.some(item => item.kind === kind && (item.color ?? null) === color),
)
const valuesOnly = ({ color:_color, ...construction }) => construction

async function pick(ws, construction, ink, { touch, keyboard=false }) {
  const field = await ws.settings(construction)
  const choice = action(field, ink?.name ?? 'Default')
  await choice.scrollIntoViewIfNeeded()
  if (touch) {
    const box = await choice.boundingBox()
    assert.ok(box.width >= 43 && box.height >= 43, 'touch color control is 44 CSS px')
  }
  if (keyboard) {
    await choice.focus()
    await choice.press('Space')
    await settle(ws.page)
    const focus=await choice.evaluate(button => ({
      onChoice: document.activeElement===button && button.matches(':focus-visible'),
      outline: getComputedStyle(button).outlineStyle,
    }))
    assert.ok(focus.onChoice && focus.outline!=='none','keyboard activation remains visibly focused: '+JSON.stringify(focus))
  } else await hit(choice, touch)
  assert.equal(await choice.getAttribute('aria-pressed'), 'true')
  const current = field.locator('[data-construction-color]')
  assert.equal(await current.getAttribute('data-construction-color'), ink?.hex ?? construction.original)
  assert.match(await current.innerText(), new RegExp(ink?.name ?? 'Default'))
  await waitSwatch(ws, construction, ink?.hex ?? construction.original)
  if (construction.kind === 'integral' || construction.kind === 'tangent')
    await wait2D(ws, construction, ink?.hex ?? construction.original)
  await settle(ws.page)
}

// Apply the same broad hue bands to the composited graph and the Poppler export.
// Counts are checked against the same unchanged fixture before the color edit.
function hueCounts(rgb, channels) {
  const matches = { teal: 0, rose: 0, orchid: 0, orange: 0 }
  for (let i=0;i<rgb.length;i+=channels) {
    const r=rgb[i],g=rgb[i+1],b=rgb[i+2]
    if (g>=55 && g-r>=18 && b-r>=15 && g-b>=1 && g-b<47) matches.teal++
    if (r>=85 && r-g>=38 && r-b>=24 && b-g>=8 && (b-g)/(r-g)<.34) matches.rose++
    if (r>=65 && b>=85 && r-g>=25 && b-g>=40 && b-r>=8 && b-r<80) matches.orchid++
    if (r>=95 && r-g>=30 && g-b>=15 && r-b>=50) matches.orange++
  }
  return matches
}

async function plotHues(ws) {
  await ws.page.bringToFront()
  const screenshot=await ws.plot.screenshot({ scale:'css' })
  const data = await ws.page.evaluate(async encoded => {
    const image=new Image()
    image.src='data:image/png;base64,'+encoded
    await image.decode()
    const canvas=document.createElement('canvas')
    canvas.width=image.width
    canvas.height=image.height
    const ctx=canvas.getContext('2d')
    ctx.drawImage(image,0,0)
    return Array.from(ctx.getImageData(0,0,image.width,image.height).data)
  },screenshot.toString('base64'))
  return hueCounts(data,4)
}

async function boardCommand(page, label) {
  const menu=action(page,'Board menu')
  await menu.click()
  await action(page,label).click()
}

async function exportHues(ws, stack, suffix) {
  const path=join(stack.runDir,'construction-colors-'+suffix)
  await boardCommand(ws.page,'Export board…')
  const dialog=ws.page.getByRole('dialog',{name:'Export board'})
  const download=ws.page.waitForEvent('download')
  await dialog.getByRole('button',{name:/^Export PDF/}).click()
  await (await download).saveAs(path+'.pdf')
  execFileSync('pdftoppm',['-f','1','-l','1','-r','144','-singlefile',path+'.pdf',path],{timeout:30_000})
  const counts=hueCounts(readPpm(path+'.ppm').pixels,3)
  await action(dialog,'Close').click()
  return counts
}

export async function runConstructionColors({ stack, browser, evidence, smoke=false, widths=smoke ? [1440] : [1440,768,390] }) {
  const account = name => apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name:'Construction '+name, email:'construction-color-'+name+'@example.com', password:'ConstructionColor!2026' },
  })
  const owner=await account('host')
  const observer=await account('viewer')
  const token=owner.access_token
  if (evidence) await mkdir(evidence,{recursive:true})
  // The full run covers touch and both themes as well as the hosted desktop workflow.
  for (const width of widths) for (const kind of ['2D','3D']) {
    const [fill,line]=definitions[kind]
    const room=await apiRequest(stack.apiUrl,'POST','/rooms',{token,body:{name:kind+' construction colors',subject:'Mathematics'}})
    const host=await startPage(browser,stack,room,token,width)
    const ws=workspace(host.page,kind,host.touch)
    let peer
    try {
      await addGraph(host.page,kind,host.touch,ws)
      await addConstruction(ws,kind,fill,host.touch)
      await addConstruction(ws,kind,line,host.touch)
      const originals=await waitStored(host.page,stack,room,token,v=>matches(v,[[fill.kind,null],[line.kind,null]]))
      const savedStructure=originals.definition.constructions.map(valuesOnly)
      let beforePdf=null
      let baseline={}
      if (width===1440) {
        await setTheme(host.page,'light')
        await waitSwatch(ws,fill,fill.original)
        baseline=await plotHues(ws)
        beforePdf=await exportHues(ws,stack,kind+'-before')
        const invite=await apiRequest(stack.apiUrl,'POST','/rooms/'+room.id+'/invitations',{token,body:{}})
        await apiRequest(stack.apiUrl,'POST','/rooms/join',{token:observer.access_token,body:{token:invite.token}})
        await apiRequest(stack.apiUrl,'POST','/rooms/'+room.id+'/members/'+observer.user.id+'/admit',{token,body:{}})
        peer=await startPage(browser,stack,room,observer.access_token,width)
      }
      for (const [theme, first] of (smoke ? [['light',true]] : [['light',true],['dark',false]])) {
        await host.page.bringToFront()
        await setTheme(host.page,theme)
        if (!first) {
          await pick(ws,fill,null,{touch:host.touch})
          await pick(ws,line,null,{touch:host.touch})
        }
        await pick(ws,fill,fill.ink,{touch:host.touch,keyboard:width===768})
        await pick(ws,line,line.ink,{touch:host.touch})
        const resultSwatches = ws.card.locator('.math-result-swatch')
        const expectedColors = [fill.ink.hex, line.ink.hex].map(cssRgb)
        assert.deepEqual(await resultSwatches.evaluateAll(nodes => nodes.map(e=>getComputedStyle(e).backgroundColor)),expectedColors)
        assert.ok(await host.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
        if (evidence) {
          const field=await ws.settings(fill)
          await field.scrollIntoViewIfNeeded()
          await host.page.screenshot({path:join(evidence,[kind,width,theme].join('-')+'.png'),scale:'css'})
        }
        console.log('PASS',kind,width,theme,'selected fill and line or plane color, labelled targets, real geometry')
      }
      if (peer) {
        const view=workspace(peer.page,kind,peer.touch)
        await setTheme(host.page,'light')
        await setTheme(peer.page,'light')
        await view.select(fill)
        await waitSwatch(view,fill,fill.ink.hex)
        await waitSwatch(view,line,line.ink.hex)
        assert.equal(await view.math.getByRole('group',{name:fill.label,exact:true}).count(),0,'read-only peer sees color, not palette')
        assert.equal(await view.math.getByText('Settings',{exact:true}).count(),0)
        if (kind==='2D') {
          await wait2D(view,fill,fill.ink.hex)
          await wait2D(view,line,line.ink.hex)
        }
        const [paintedHost,paintedPeer]=[await plotHues(ws),await plotHues(view)]
        for (const item of [fill,line]) {
          const c=item.ink.colorClass
          assert.ok(paintedHost[c]>baseline[c]+20 && paintedPeer[c]>baseline[c]+20,
            'chosen rendered hue '+kind+' '+c+' host/peer: '+JSON.stringify({baseline,paintedHost,paintedPeer}))
        }
        const saved = await waitStored(host.page,stack,room,token,v=>matches(v,[[fill.kind,fill.ink.hex],[line.kind,line.ink.hex]]))
        assert.deepEqual(saved.definition.constructions.map(valuesOnly),savedStructure,'colors cannot alter mathematical inputs')
        const label = kind==='3D' ? 'edit 3d math construction' : 'edit math construction'
        await host.page.bringToFront()
        await boardCommand(host.page,'Undo graph: '+label)
        await waitSwatch(view,line,line.original)
        await waitSwatch(view,fill,fill.ink.hex)
        await boardCommand(host.page,'Redo graph: '+label)
        await waitSwatch(view,line,line.ink.hex)
        await waitStored(host.page,stack,room,token,v=>matches(v,[[fill.kind,fill.ink.hex],[line.kind,line.ink.hex]]))
        const afterPdf=await exportHues(ws,stack,kind+'-after')
        for (const item of [fill,line]) {
          const c=item.ink.colorClass
          assert.ok(afterPdf[c] > beforePdf[c]+20,'matched PDFs paint the '+kind+' '+c+' hue: '+beforePdf[c]+' -> '+afterPdf[c])
        }
        await host.page.reload()
        await host.page.getByText('Live',{exact:true}).waitFor()
        await ws.select(fill)
        await waitSwatch(ws,fill,fill.ink.hex)
        await waitSwatch(ws,line,line.ink.hex)
        const counts=await plotHues(ws)
        assert.ok(counts[fill.ink.colorClass]>baseline[fill.ink.colorClass]+20,'reload shows the actual saved hue')
        await pick(ws,fill,null,{touch:false})
        await waitSwatch(view,fill,fill.original)
        await waitSwatch(view,line,line.ink.hex)
        await waitStored(host.page,stack,room,token,v=>matches(v,[[fill.kind,null],[line.kind,line.ink.hex]]))
        assert.deepEqual(peer.faults,[])
        console.log('PASS',kind,'host/viewer pixels, separate colors, Undo/Redo, durable reload, reset and exported PDF',JSON.stringify({baseline,paintedHost,paintedPeer,beforePdf,afterPdf}))
      }
      assert.deepEqual(host.faults,[])
    } finally {
      await peer?.context.close()
      await host.context.close()
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const stack=new Stack()
  const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
  let browser
  try {
    await stack.start({frontendMode:'fastapi'})
    browser=await chromium.launch({
      executablePath:process.env.CHROME_PATH || undefined, channel:process.env.CHROME_PATH ? undefined : 'chrome',
      headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader'],
    })
    await runConstructionColors({
      stack,browser,evidence:process.env.INKPLOT_CONSTRUCTION_COLORS_EVIDENCE,
      smoke:process.env.INKPLOT_CONSTRUCTION_COLORS_SMOKE==='1',
      widths:process.env.INKPLOT_CONSTRUCTION_COLORS_WIDTHS?.split(',').map(Number),
    })
  } finally { await browser?.close();await stack.stop() }
}
