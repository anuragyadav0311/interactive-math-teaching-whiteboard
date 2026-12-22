/** Ordinary highlighter gestures over opaque plots and the board, in two real sessions. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const password = 'PlotHighlightFixture!2026'
const plotFor = { '2D': '.graph-annotation-svg', '3D': '.scene-annotation-layer' }

async function beginPage(browser, stack, room, auth, viewport, touch) {
  const page = await browser.newPage({ viewport, hasTouch: touch, reducedMotion: 'reduce' })
  page.setDefaultTimeout(9000)
  const seen = { incoming: [], outgoing: [], errors: [], scriptErrors: [] }
  page.on('pageerror', error => seen.scriptErrors.push(error.message))
  page.on('websocket', socket => {
    for (const [event, target] of [['framereceived', seen.incoming], ['framesent', seen.outgoing]]) {
      socket.on(event, ({payload}) => {
        if (typeof payload !== 'string') return
        try {
          const frame = JSON.parse(payload)
          if (frame.type === 'HIGHLIGHT_STROKE_ADD') target.push(frame.payload.stroke)
          if (event === 'framereceived' && frame.type === 'ERROR') {
            seen.errors.push({code: frame.payload?.code, message: frame.payload?.message})
          }
        } catch {}
      })
    }
  })
  await page.addInitScript(token => {
    localStorage.setItem('math-classroom-auth-token-v1', token)
    window.lastHighlightFixtureStart = null
    document.addEventListener('pointerdown', event => {
      if (!event.isTrusted || !(event.target instanceof Element)) return
      window.lastHighlightFixtureStart = {
        target: event.target.closest('.graph-annotation-svg') ? '2D plot'
          : event.target.closest('.scene-annotation-layer') ? '3D plot'
            : event.target.closest('.highlight-overlay-svg') ? 'board' : (event.target.closest('button')?.getAttribute('aria-label') ?? 'other'),
        type: event.pointerType,
      }
    }, true)
  }, auth.access_token)
  await page.goto(stack.webUrl + '/classroom/' + room.room_code)
  await page.getByText('Live', { exact: true }).waitFor()
  return {page, seen}
}

async function setup(stack, owner, peer, title) {
  const token = owner.access_token
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token, body: { name: title, subject: 'Mathematics' },
  })
  const invite = await apiRequest(stack.apiUrl, 'POST', '/rooms/' + room.id + '/invitations', { token, body: {} })
  await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: peer.access_token, body: { token: invite.token } })
  const member = '/rooms/' + room.id + '/members/' + peer.user.id
  await apiRequest(stack.apiUrl, 'POST', member + '/admit', { token, body: {} })
  const allow = canHighlight => apiRequest(stack.apiUrl, 'PATCH', member + '/permissions', {
    token, body: { can_write: false, can_highlight: canHighlight },
  })
  await allow(true)
  return {room, allow}
}

async function setTheme(page, theme) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  await page.locator('.classroom-header-menu > summary').click()
  await page.getByRole('button', { name: 'Switch to ' + theme + ' theme', exact: true }).click()
  await page.locator('html[data-theme="' + theme + '"]').waitFor()
  const open = page.locator('.classroom-header-menu[open] > summary')
  if (await open.count()) await open.click()
}

// Check the actual room header at each CSS breakpoint, not a screenshot mock.
async function verifyHeaderWidths(page) {
  const sizes = [320, 390, 600, 768, 900, 901, 1024, 1280]
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme)
    const metrics = []
    for (const width of sizes) {
      await page.setViewportSize({width,height:844})
      await settle(page)
      const row = await page.locator('.classroom-header').evaluate(header => {
        const title = header.querySelector('h1'), box = title.getBoundingClientRect()
        const targets = [...header.querySelectorAll('.classroom-header-left .brand-link, .classroom-room-actions > button, .classroom-header-menu > summary')].filter(el=>el.getClientRects().length).map(el=>{
          const rect=el.getBoundingClientRect(), hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)
          return {label:el.getAttribute('aria-label')||el.textContent.trim(), hit:el.contains(hit), inside:rect.left>=0 && rect.right<=innerWidth+1}
        })
        return {width:innerWidth, document:document.documentElement.scrollWidth, header:header.offsetHeight, title:box.width, targets}
      })
      assert.ok(row.document<=width && row.title>0, 'room name and controls fit '+JSON.stringify(row))
      assert.ok(row.targets.every(t=>t.hit && t.inside), 'header actions reachable without overlap: '+JSON.stringify(row))
      metrics.push([width,row.header])
    }
    console.log('PASS actual header reachability and width/height',theme,JSON.stringify(metrics))
  }
  await page.setViewportSize({width:390,height:844})
  await settle(page)
  const brand=page.locator('.classroom-header .brand-link')
  await brand.focus()
  const order=[]
  for(let i=0;i<7;i++) {
    await page.keyboard.press('Tab')
    const label=await page.evaluate(()=>{
      const el=document.activeElement
      if(!el?.closest('.classroom-header')) return 'outside'
      return el.getAttribute('aria-label')||el.textContent.trim()
    })
    order.push(label)
    if(label==='Classroom options') break
  }
  assert.ok(order.some(s=>s.startsWith('People')) && order.some(s=>s.startsWith('Invite people')) && order.at(-1)==='Classroom options','reachable by real Tab: '+JSON.stringify(order))
  await page.keyboard.press('Enter')
  await page.locator('.classroom-header-menu[open]').waitFor()
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Switch to light theme')
  await page.keyboard.press('Escape')
  await page.locator('.classroom-header-menu:not([open])').waitFor()
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Classroom options')
  console.log('PASS phone header keyboard controls and Escape focus restoration',JSON.stringify(order))
}

async function addGraph(page, kind) {
  await page.getByRole('button', { name: 'Add graph', exact: true }).click()
  await page.locator('.add-graph-option').filter({ hasText: kind === '3D' ? '3D scene' : '2D graph' }).click()
  const editor = page.locator('dialog.graph-editor-dialog[open]')
  if (kind === '3D') await editor.locator('.editor-choice').filter({ hasText: 'Surface' }).first().click()
  else await editor.locator('input[id^="graph-expression-"]').first().fill('x^2')
  await editor.getByRole('button', { name: 'Add to board', exact: true }).click()
  await editor.waitFor({ state: 'hidden' })
}

async function selectHighlighter(page) {
  const action = page.getByRole('button', { name: 'Highlighter', exact: true })
  if (!await page.locator('.whiteboard[data-active-tool=highlighter]').count()) await action.click()
  await page.locator('.highlight-overlay-svg.is-interactive').waitFor()
}

async function positions(page, selector, mode) {
  return page.evaluate(({selector, mode}) => {
    const plot = document.querySelector(selector)
    const board = document.querySelector('.highlight-overlay-svg')
    const card = plot.closest('.graph-card')
    const bounds = plot.getBoundingClientRect()
    const cardBounds = card.getBoundingClientRect()
    const xLo = Math.max(20, bounds.left + 18)
    const xHi = Math.min(innerWidth - 20, bounds.right - 18)
    const unambiguous = (p, type = 'plot') => {
      const hit = document.elementFromPoint(p.x, p.y)
      if (hit?.closest('button, input, [role="tab"], [role="menu"], dialog')) return false
      return type === 'board' ? hit?.closest('.highlight-overlay-svg') === board
        : hit === plot || plot.contains(hit) || hit?.closest('.highlight-overlay-svg') === board
    }
    if (mode === 'blank') {
      const r = board.getBoundingClientRect()
      for (let y = Math.max(180, r.top + 25); y < innerHeight - 65; y += 13) for (let x = 32; x < innerWidth - 95; x += 13) {
        const to = { x: x + 60, y: y + 16 }
        if ((to.x < cardBounds.left - 15 || x > cardBounds.right + 15 ||
            to.y < cardBounds.top - 15 || y > cardBounds.bottom + 15) &&
            unambiguous({x,y}, 'board') && unambiguous(to, 'board')) return {from: {x,y}, to}
      }
    }
    const yLo = Math.max(145, bounds.top + 17)
    const yHi = Math.min(innerHeight - 65, bounds.bottom - 17)
    for (const yRatio of [.65, .5, .79, .37, .23, .1, .9]) {
      const y = Math.round(yLo + (yHi - yLo) * yRatio)
      if (yHi - yLo < 32 || xHi - xLo < 50) continue
      for (const start of [.14, .24, .5, .0]) {
        const x = Math.round(xLo + (xHi - xLo) * start)
        const to = {x: Math.round(Math.min(x + 100, xHi)), y: y + 8}
        if (to.x - x < 42 || !unambiguous({x,y}) || !unambiguous(to)) continue
        if (mode === 'inside' || mode === 'board-only') return {from: {x,y}, to}
        for (const fromX of [cardBounds.left - 26, cardBounds.right + 26]) {
          const from = {x: Math.round(fromX), y}
          if (from.x > 15 && from.x < innerWidth - 15 && unambiguous(from, 'board')) {
            const middle = {x: Math.round((x + to.x) / 2), y: to.y}
            return mode === 'enter' ? {from, to:middle} : {from:middle, to:from}
          }
        }
      }
    }
    return null
  }, {selector, mode})
}

// Sample the comped browser image at intended locations on the clip, not
// just an SVG node that could be behind the graph or outside its surface.
async function paintedDelta(page, prior, samples, captured) {
  const current = captured ?? await page.screenshot({ scale: 'css' })
  return page.evaluate(async ({ before, after, samples }) => {
    async function pixels(value) {
      const image = new Image()
      image.src = 'data:image/png;base64,' + value
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(image, 0, 0)
      return ctx
    }
    const [a, b] = await Promise.all([pixels(before), pixels(after)])
    return samples.filter(({x,y}) => {
      const previous = a.getImageData(x - 2, y - 2, 5, 5).data
      const next = b.getImageData(x - 2, y - 2, 5, 5).data
      let changed = 0
      for (let i = 0; i < previous.length; i += 4) {
        const towardAmber = (next[i] - next[i+2]) - (previous[i] - previous[i+2])
        if (towardAmber > 24 && Math.abs(previous[i] - next[i]) + Math.abs(previous[i+1] - next[i+1]) +
            Math.abs(previous[i+2] - next[i+2]) > 42) changed++
      }
      return changed > 9
    }).length
  }, { before: prior.toString('base64'), after: current.toString('base64'), samples })
}

async function paintPoints(page, restrict) {
  return page.evaluate(({selector, mode, id, preview}) => {
    const plot = document.querySelector(selector)
    const bounds = plot.getBoundingClientRect()
    if (!id && !preview) return []
    const exact = CSS.escape(id ?? '')
    const path = plot.querySelector(preview ? '[data-scene-pointer="highlight"]' : mode === 'inside'
      ? `[data-highlight-stroke-id="${exact}"], [data-view-highlight="${exact}"]`
      : `[data-board-stroke-id="${exact}"]`)
    if (!path) return []
    const length = path.getTotalLength()
    const matrix = path.getScreenCTM()
    return Array.from({length: 22}, (_, i) => path.getPointAtLength(length * ((i + 1) / 23)).matrixTransform(matrix))
      .filter(p => p.x > bounds.left + 7 && p.x < bounds.right - 7 && p.y > bounds.top + 7 && p.y < bounds.bottom - 7 &&
        p.x > 5 && p.x < innerWidth - 5 && p.y > 5 && p.y < innerHeight - 5)
      .map(({x,y}) => ({ x: Math.round(x), y: Math.round(y) }))
  }, restrict)
}

// Compare the composited image with and without only the live path while the
// same trusted pointer is held. The pre-gesture image can have a different
// camera load, focus, or viewport position. A second hidden image is a real
// negative control for other changes under the samples.
async function measureLiveViewHighlight(page, selector, mode, preGesture, evidence, label) {
  const params = { selector, mode, preview: true }
  const mask = { scale: 'css', style: selector + ' [data-scene-pointer="highlight"] {visibility:hidden!important}' }
  const samples = () => paintPoints(page, params)
  const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b)
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = await samples()
    const actual = await page.screenshot({ scale: 'css' })
    const afterActual = await samples()
    const negative = await page.screenshot(mask)
    const afterNegative = await samples()
    const negativeControl = await page.screenshot(mask)
    const finish = await samples()
    // Retry only demonstrable movement during capture, never a paint failure.
    if (!start.length || ![afterActual,afterNegative,finish].every(points => equal(start,points))) {
      console.log('LIVE sample geometry changed', label, attempt+1, [start,afterActual,afterNegative,finish].map(p=>[p.length,p[0],p.at(-1)]))
      continue
    }
    const painted = await paintedDelta(page, negative, start, actual)
    const control = await paintedDelta(page, negative, start, negativeControl)
    const priorScreen = await paintedDelta(page, preGesture, start, actual)
    console.log('LIVE composited actual/hidden/previous', label, JSON.stringify({painted,control,priorScreen,samples:start.length,from:start[0],to:start.at(-1),geometryAttempts:attempt+1}))
    if ((control >= 5 || painted < 5 || priorScreen < 5) && evidence) {
      for (const [kind,buffer] of Object.entries({actual,negative,negativeControl,preGesture})) {
        await writeFile(join(evidence,label+'-'+kind+'.png'),buffer)
      }
    }
    assert.ok(control < 5, 'the same pixels with the live path hidden must not pass the paint check')
    return painted
  }
  assert.fail(label+' could not capture stable on-screen path coordinates while the real pointer was held')
}

// Hold only the first real lesson PUT reply in this disposable classroom.
// The real body is already committed; letting its reply through halfway
// through touch proves normal autosave cannot move the canvas under a finger.
async function guardTouchSave(page) {
  let release, received=false, released=false
  const pause = new Promise(resolve => { release = () => { released=true; resolve() } })
  await page.evaluate(() => {
    const header = document.querySelector('.classroom-header')
    const measure = () => {
      const label = header.querySelector('.lesson-save-label')
      const button = header.querySelector('.lesson-save-now')
      const r = button?.getBoundingClientRect()
      return { save:label?.textContent, top:document.querySelector('.whiteboard')?.getBoundingClientRect().top,
        header:header.getBoundingClientRect().height, scroll:document.documentElement.scrollWidth,
        width:innerWidth, saveAction:r ? [r.width,r.height,button.textContent.trim(),!button.disabled] : null }
    }
    window.inkplotTouchSaveStates = []
    const observer = new MutationObserver(()=>{
      const row=measure(), prev=window.inkplotTouchSaveStates.at(-1)
      if (row.save!==prev?.save || row.top!==prev?.top) window.inkplotTouchSaveStates.push(row)
    })
    observer.observe(header,{subtree:true,childList:true,attributes:true,characterData:true})
  })
  await page.route(url=>/\/rooms\/[^/]+\/lesson$/.test(url.pathname), async route=>{
    if (received || released || route.request().method()!=='PUT') return route.continue()
    const response=await route.fetch()
    received=true
    await pause
    await route.fulfill({response})
  })
  return {release, async midpoint(){
    const end=Date.now()+7000
    while(!received && Date.now()<end) await new Promise(r=>setTimeout(r,20))
    assert.ok(received,'real graph save reached the API before touch ended')
    release()
    await page.locator('.lesson-save-dot.dot-saved').waitFor()
    const rows=await page.evaluate(()=>window.inkplotTouchSaveStates)
    const pending=rows.find(r=>r.save==='Unsaved changes')
    const saved=rows.findLast(r=>r.save==='Saved')
    assert.ok(pending && saved,'saw pending and confirmed status on the real compact header')
    assert.ok(pending.saveAction?.[0]>=44 && pending.saveAction?.[1]>=44 && pending.saveAction[2]==='Save now' && pending.saveAction[3],
      'Save now stays visible, enabled and touch-sized while work is pending')
    assert.ok(rows.every(r=>r.scroll<=r.width),'no page overflow during save')
    for(const row of rows.filter(r=>['Unsaved changes','Saving…','Saved'].includes(r.save))) {
      assert.ok(Math.abs(row.top-pending.top)<=1 && Math.abs(row.header-pending.header)<=1,
        'save status must not displace a real in-progress gesture: '+JSON.stringify(rows))
    }
    console.log('PASS compact save with pointer held',JSON.stringify({header:pending.header,boardTop:pending.top,states:rows.map(r=>r.save),saveAction:pending.saveAction}))
  }}
}

async function gesture(page, line, touch, whileDrawing = async () => {}, midpoint) {
  const {from, to} = line
  if (!touch) {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 18 })
    try { await whileDrawing() } finally { await page.mouse.up() }
    await page.mouse.move(12, 15)
  } else {
    const session = await page.context().newCDPSession(page)
    const move = (type, point) => session.send('Input.dispatchTouchEvent', {type, touchPoints: point ? [{ ...point, id: 0 }] : []})
    await move('touchStart', from)
    try {
      for (let i = 1; i <= 14; i++) {
        await move('touchMove', {x:from.x+(to.x-from.x)*i/14,y:from.y+(to.y-from.y)*i/14})
        if (i===7 && midpoint) await midpoint()
      }
      await whileDrawing()
    } finally { await move('touchEnd'); await session.detach() }
  }
  await settle(page)
}

async function observeFinish(observer, startIndex) {
  const end = Date.now() + 1600
  while (Date.now() < end && observer.seen.incoming.length === startIndex) {
    await new Promise(resolve => setTimeout(resolve, 45))
  }
  return observer.seen.incoming[startIndex] ?? null
}

async function exercise({actor, observer, kind, touch, mode, evidence, label, saveGate}) {
  const selector = plotFor[kind]
  await selectHighlighter(actor.page)
  if (touch) {
    await actor.page.getByRole('button', { name: 'Show properties', exact: true }).waitFor()
  }
  const line = await positions(actor.page, selector, mode)
  if (!line) {
    const layout = await actor.page.locator(selector).evaluate(plot => {
      const rect = plot.getBoundingClientRect()
      const check = (x,y) => document.elementFromPoint(x,y)?.tagName + ':' + document.elementFromPoint(x,y)?.getAttribute('class')
      return {bounds: rect.toJSON(), atCenter: check(rect.left + rect.width / 2, rect.top + rect.height / 2),
        viewport: [innerWidth, innerHeight]}
    })
    assert.fail(label + ' has no exposed hit target: ' + JSON.stringify(layout))
  }
  await Promise.all([settle(actor.page), settle(observer.page)])
  const [before, peerBefore] = await Promise.all([
    actor.page.screenshot({ scale: 'css' }), observer.page.screenshot({ scale: 'css' }),
  ])
  const sampleInside = await actor.page.evaluate(({ selector, mode, from, to }) => {
    const b = document.querySelector(selector).getBoundingClientRect()
    return Array.from({length: 22}, (_, i) => ({ x: Math.round(from.x + (to.x - from.x) * (i + 1) / 23),
      y: Math.round(from.y + (to.y - from.y) * (i + 1) / 23) }))
      .filter(p => mode === 'blank' || (p.x > b.left + 8 && p.x < b.right - 8 && p.y > b.top + 8 && p.y < b.bottom - 8))
  }, { selector, mode, ...line })
  const count = observer.seen.incoming.length
  const sentCount = actor.seen.outgoing.length
  let live = null
  await gesture(actor.page, line, touch, async () => {
    // On a phone, focusing the 3D SVG can change its screen offset while
    // the finger is still down. Measure the actual local *live* path in
    // the plot's current screen transform, not stale pointer coordinates.
    const viewDraft = kind === '3D' && ['inside', 'leave'].includes(mode)
    if (viewDraft) {
      await actor.page.locator(selector + ' [data-scene-pointer="highlight"]').waitFor({ state: 'attached' })
    }
    await settle(actor.page)
    if (viewDraft) live = await measureLiveViewHighlight(actor.page, selector, mode, before, evidence, label)
    else if (sampleInside.length) live = await paintedDelta(actor.page, before, sampleInside)
    if (live < 5 && evidence) await actor.page.screenshot({ path: join(evidence, label + '-live.png'), scale: 'css' })
  }, saveGate ? () => saveGate.midpoint() : undefined)
  const heard = await observeFinish(observer, count)
  const sent = actor.seen.outgoing[sentCount]
  if (sent && mode !== 'blank') {
    const forId = JSON.stringify(sent.id)
    const path = mode === 'inside' ? `[data-highlight-stroke-id=${forId}], [data-view-highlight=${forId}]`
      : `[data-board-stroke-id=${forId}]`
    // A received frame is not proof of paint; inspect this exact stroke after
    // React renders it in each client, using the same pre-gesture screenshot.
    await Promise.all([actor.page, observer.page].map(page =>
      page.locator(selector).locator(path).waitFor({ state: 'attached', timeout: 1700 }).catch(() => {}),
    ))
  }
  await Promise.all([settle(actor.page), settle(observer.page)])
  const start = await actor.page.evaluate(() => window.lastHighlightFixtureStart)
  const peerSamples = mode === 'blank' ? [] : await paintPoints(observer.page, {selector, mode, id: heard?.id})
  const localSamples = mode === 'blank' ? sampleInside : await paintPoints(actor.page, {selector, mode, id: sent?.id})
  if (saveGate) {
    const dx=line.to.x-line.from.x, dy=line.to.y-line.from.y, len=Math.hypot(dx,dy)
    assert.ok(localSamples.length>=5,'completed actual path remains inside the graph')
    const error=Math.max(...localSamples.map(p=>Math.abs(dy*(p.x-line.from.x)-dx*(p.y-line.from.y))/len))
    assert.ok(error<=3,'the stored live-room stroke follows the actual finger path across a save; max error '+error)
    console.log('PASS real touch shape across receipt',label,'maximum deviation',error.toFixed(2),'CSS pixels')
  }
  const remotePaint = peerSamples.length ? await paintedDelta(observer.page, peerBefore, peerSamples) : 0
  const localPaint = localSamples.length ? await paintedDelta(actor.page, before, localSamples) : 0
  const result = {
    start, live, localPaint, remotePaint, sampled: sampleInside.length,
    relayed: Boolean(sent && sent.id === heard?.id), attached: Boolean(heard?.graphId),
    camera: Boolean(heard?.viewKey), crossing: heard?.aboveGraphs?.length ?? 0,
    errors: actor.seen.errors.slice(-1),
  }
  if (evidence && mode !== 'blank') {
    await observer.page.screenshot({ path: join(evidence, label + '.png'), scale: 'css' })
    if (localPaint < 5) await actor.page.screenshot({ path: join(evidence, label + '-actor.png'), scale: 'css' })
  }
  return result
}

export async function runGraphHighlighter({stack, browser, evidence, diagnostic = false}) {
  if (evidence) await mkdir(evidence, {recursive: true})
  const account = (name, email) => apiRequest(stack.apiUrl, 'POST', '/auth/register', { body: {name,email,password} })
  const [owner, peer] = await Promise.all([
    account('Plot highlight instructor', 'plot-hl-host@example.com'),
    account('Plot highlight participant', 'plot-hl-peer@example.com'),
  ])
  const failures = []
  for (const [kind, touch] of [['2D', false], ['3D', false], ['2D', true], ['3D', true]]) {
    if (diagnostic && touch && !process.env.INKPLOT_PHONE_ONLY) continue
    if (process.env.INKPLOT_PHONE_ONLY && !touch) continue
    const device = touch ? 'phone' : 'desktop'
    const title = kind + ' ' + device + ' highlight fixture'
    const {room, allow} = await setup(stack, owner, peer, title)
    const viewport = touch ? {width:390,height:844} : {width:1440,height:900}
    const [host, guest] = await Promise.all([
      beginPage(browser, stack, room, owner, viewport, touch),
      beginPage(browser, stack, room, peer, viewport, touch),
    ])
    let saveGate
    const check = async (actor, observer, mode, label) => {
      try {
        const result = await exercise({actor,observer,kind,touch,mode,evidence,label,saveGate:touch && actor===host && mode==='inside' ? saveGate : undefined})
        console.log((diagnostic ? 'TRACE' : 'CHECK'), label, JSON.stringify(result))
        assert.equal(result.start.type, touch ? 'touch' : 'mouse')
        assert.equal(result.start.target, ['inside', 'leave'].includes(mode) ? kind + ' plot' : 'board')
        assert.ok(result.relayed, 'one completed stroke arrives at the actual peer')
        if (mode !== 'blank') {
          assert.ok(result.sampled >= 5, 'enough intended pixels are within the plot')
          assert.ok(result.live >= 5 && result.localPaint >= 5 && result.remotePaint >= 5,
            'translucent highlight paints inside the opaque graph live, after commit and at the peer')
          assert.equal(result.attached, mode === 'inside')
          assert.equal(result.camera, mode === 'inside' && kind === '3D')
          assert.equal(result.crossing, mode === 'inside' ? 0 : 1)
        } else {
          assert.ok(result.live >= 10 && result.localPaint >= 10, 'the blank board still paints')
        }
      } catch(error) {
        failures.push(label + ': ' + error.message)
        console.log('FAIL', failures.at(-1))
      }
    }
    try {
      await Promise.all([setTheme(host.page, touch ? 'light' : 'dark'), setTheme(guest.page, touch ? 'dark' : 'light')])
      if(touch) saveGate = await guardTouchSave(host.page)
      await addGraph(host.page, kind)
      await Promise.all([host.page.locator(plotFor[kind]).waitFor(), guest.page.locator(plotFor[kind]).waitFor()])
      await check(host, guest, 'inside', device + '-' + kind + '-instructor')
      await check(guest, host, 'inside', device + '-' + kind + '-participant')
      if (!touch) {
        await check(host, guest, 'enter', device + '-' + kind + '-board-to-plot')
        await check(guest, host, 'leave', device + '-' + kind + '-plot-to-board')
        await check(host, guest, 'blank', device + '-' + kind + '-blank-board')
        if (kind === '2D') {
          const boardTarget = host.page.getByRole('button', { name: 'Draw on board', exact: true })
          await boardTarget.click()
          await check(host, guest, 'board-only', device + '-' + kind + '-explicit-board-mode')
          await host.page.getByRole('button', { name: 'Draw over graph', exact: true }).click()
        }
      }
      if (!diagnostic) {
        const outBeforeControls = host.seen.outgoing.length
        if (kind === '2D') {
          const math = host.page.getByRole('button', {name:'Math tools', exact:true})
          if (touch) await math.tap()
          else await math.press('Enter')
          assert.equal(await math.getAttribute('aria-expanded'), 'true')
        } else {
          const menu = host.page.getByRole('button', {name:'More 3D graph actions'})
          if (touch) await menu.tap()
          else await menu.press('Enter')
          await host.page.getByRole('menuitem', {name:'Marks', exact:true}).click()
          await host.page.getByRole('tab', {name:'Marks', selected:true}).waitFor()
        }
        assert.equal(host.seen.outgoing.length, outBeforeControls, 'graph controls never start a highlight')
        assert.equal(await host.page.locator('.whiteboard').getAttribute('data-active-tool'), 'highlighter')
        if (touch) {
          await host.page.getByRole('button', {name:'Hide properties', exact:true}).tap()
          await host.page.getByRole('button', {name:'Show properties', exact:true}).waitFor()
          assert.equal(await host.page.locator('.whiteboard').getAttribute('data-active-tool'), 'highlighter')
        }
        if (kind === '3D') {
          const index = guest.seen.incoming.length
          const plot = host.page.locator(plotFor[kind])
          await plot.focus()
          await host.page.keyboard.press('Enter')
          await host.page.keyboard.press('ArrowRight')
          await host.page.keyboard.press('ArrowDown')
          await host.page.keyboard.press('Enter')
          const stroke = await observeFinish(guest, index)
          assert.ok(stroke?.graphId && stroke.viewKey, 'the 3D keyboard highlighter uses the current view')
          await guest.page.locator('[data-view-highlight="' + stroke.id + '"]').waitFor()
          if (!touch) {
            const board = host.page.locator('.scene-annotation-layer [data-board-stroke="highlighter"]')
            assert.equal(await board.count(), 2)
            await host.page.locator('.graph3d-card').getByRole('button', {name:'Zoom in', exact:true}).press('Enter')
            await host.page.locator('[data-view-highlight="' + stroke.id + '"]').waitFor({state:'detached'})
            assert.equal(await board.count(), 2, 'board highlights remain visible after a camera zoom')
          }
        }
      }

      if (!diagnostic) {
        // A real permission change while the participant still holds the pen
        // must cancel the draft; pointer-up cannot publish it afterward.
        const line = await positions(guest.page, plotFor[kind], 'inside')
        assert.ok(line)
        const sent = guest.seen.outgoing.length
        const received = host.seen.incoming.length
        await gesture(guest.page, line, touch, async () => {
          await allow(false)
          await guest.page.locator('.whiteboard[data-active-tool=select]').waitFor()
        })
        assert.equal(guest.seen.outgoing.length, sent)
        assert.equal(host.seen.incoming.length, received)
      } else {
        await allow(false)
        await guest.page.locator('.whiteboard[data-active-tool=select]').waitFor()
      }
      assert.equal(await guest.page.getByRole('button', { name: 'Highlighter', exact: true }).count(), 0)
      assert.equal(await guest.page.locator('.highlight-overlay-svg.is-interactive').count(), 0)
      assert.deepEqual(host.seen.scriptErrors, [])
      assert.deepEqual(guest.seen.scriptErrors, [])
      assert.deepEqual(host.seen.errors, [])
      assert.deepEqual(guest.seen.errors, [])
      console.log('PASS graph controls and live highlight revocation remain independent:', device, kind)
      if (!diagnostic && touch && kind==='2D') await verifyHeaderWidths(host.page)
    } finally {
      saveGate?.release()
      await Promise.all([host.page.close(), guest.page.close()])
    }
  }
  assert.deepEqual(failures, [], 'Highlighter must paint with the existing authority and send ordinary visible strokes')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const {chromium} = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
  let browser
  try {
    await stack.start({ frontendMode: 'fastapi' })
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome',
      headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    })
    await runGraphHighlighter({stack,browser,evidence:process.env.INKPLOT_GRAPH_HIGHLIGHT_EVIDENCE,
      diagnostic:process.env.INKPLOT_GRAPH_HIGHLIGHT_DIAGNOSTIC === '1'})
  } finally { await browser?.close(); await stack.stop() }
}
