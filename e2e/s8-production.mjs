/** Browser gate against the released Vite bundle mounted by the production FastAPI app. */
import { runPendingParameterHistory } from './r8-parameter-history.mjs'
import { startProductionBrowserWatchdog } from './lib/production-browser-watchdog.mjs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { eulerEquation, inspectEulerPdf, inspectRenderedEquation } from './lib/pdfRaster.mjs'
import { Stack, apiRequest, FRONTEND_DIR, REPO_ROOT } from './lib/stack.mjs'
import { runSceneCommitConvergence } from './s9-scene-commit-convergence.mjs'
import { runGraphChrome } from './s9-graph-chrome.mjs'
import { runMarksMath } from './s9-marks-math.mjs'
import { checkBrandFavicon } from './s9-brand-mark.mjs'
import { runBoardMenuOverlap } from './s9-board-menu.mjs'
import { runWorkspaceRail } from './s9-workspace-rail.mjs'
import { runEquationHighlighter } from './s9-equation-highlighter.mjs'
import { runGraphHighlighter } from './s9-graph-highlighter.mjs'
import { runWhiteGraphInk } from './s9-graph-ink-color.mjs'
import { runDrawingDelivery } from './board-delivery.mjs'
import { runMathResultPresentation } from './s9-math-result-presentation.mjs'
import { runConstructionColors } from './s9-construction-colors.mjs'
import { runDoubleIntegralReadouts } from './s9-double-integral.mjs'
import { runRevolutionReadouts } from './s9-revolution.mjs'
import { runSurfaceComparisonReadouts } from './s9-surface-comparison.mjs'
const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
const stack = new Stack()
let browser
const evidence = process.env.INKPLOT_S8_EVIDENCE
const themeAndViewport = { viewport: { width: 1440, height: 900 }, acceptDownloads: true }
const waitBoard = async (p, readOnly=false) => {
  await p.locator('.excalidraw canvas').first().waitFor({state:'attached'})
  if(readOnly) await p.getByRole('button',{name:'Navigate',exact:true}).first().waitFor()
  else await p.locator('.excalidraw .App-toolbar').waitFor({state:'attached'})
  await p.getByText('Live', { exact: true }).waitFor()
}
const workspace = page => page.locator('.excalidraw')
const tool = (page, testId) => workspace(page).locator('label.ToolIcon:has([data-testid="toolbar-'+testId+'"])').first()
async function boardChange(page, after) {
  await page.waitForFunction(after, null, { timeout: 20000 })
}
async function login(page, email, password) {
  await page.locator('#auth-email').fill(email)
  await page.locator('#auth-password').fill(password)
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()
}
async function register(page, name, email, password, next) {
  await page.goto(stack.webUrl+'/login?mode=register'+(next ? '&next='+encodeURIComponent(next) : ''))
  await page.locator('#auth-name').fill(name)
  await page.locator('#auth-email').fill(email)
  await page.locator('#auth-password').fill(password)
  await page.getByRole('button', { name: 'Create Account', exact: true }).click()
}
async function point(page) {
  return page.evaluate(() => {
    for (let x=300;x<850;x+=45) for(let y=390;y<660;y+=45) {
      if (document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive') &&
          document.elementFromPoint(x+104,y+59)?.matches('canvas.excalidraw__canvas.interactive')) return {x,y}
    }
    return null
  })
}
const errors = []
const checkPage = async p => {
  p.on('pageerror', e => errors.push(e.message))
  await p.addInitScript(() => {
    window.inkplotCspFailures = []
    addEventListener('securitypolicyviolation', e => window.inkplotCspFailures.push({directive:e.effectiveDirective,scheme:e.blockedURI.split(':')[0]}))
  })
}
/** Use normal browser caching and assert the actual status on the wire.
 * Chromium may report an effective 200 to Playwright when the network sent 304. */
async function checkWarmDocument(page, path, ready, label) {
  const target = stack.webUrl + path
  const cold = await page.goto(target)
  assert.equal(cold.status(),200)
  const policy = cold.headers()['content-security-policy']
  assert.match(policy,/^default-src 'self';/)
  assert.match(policy,/frame-ancestors 'none'/)
  assert.doesNotMatch(policy,/'unsafe-eval'/)
  await ready()
  assert.deepEqual(await page.evaluate(()=>window.inkplotCspFailures),[])

  const network = await page.context().newCDPSession(page)
  let documentRequestId
  const rawResponses = new Map()
  try {
    await network.send('Network.enable')
    network.on('Network.requestWillBeSent',event => {
      if (event.type==='Document' && event.request.url===target) documentRequestId=event.requestId
    })
    network.on('Network.responseReceivedExtraInfo',event => {
      // Keep no request headers, URLs, or credentials in the report.
      const csp = Object.entries(event.headers).find(([name])=>name.toLowerCase()==='content-security-policy')?.[1]
      rawResponses.set(event.requestId,{status:event.statusCode,csp})
    })
    await page.reload({waitUntil:'load'})
    const revalidated = rawResponses.get(documentRequestId)
    assert.equal(revalidated?.status,304,label+' must exercise network revalidation, not a cache-disabled load')
    assert.equal(revalidated.csp,policy,label+' must retain its exact document CSP on 304')
    await ready()
    assert.deepEqual(await page.evaluate(()=>window.inkplotCspFailures),[])
    console.log('PASS warm FastAPI document 304 preserves CSP and mounts:',label)
  } finally {
    await network.detach()
  }
}
let terminating = false
let stopWatchdog = () => {}
const term = async (code) => {
  if (terminating) return
  terminating = true
  stopWatchdog()
  try {
    await browser?.close().catch(() => {})
    await stack.stop()
  } finally {
    process.exit(code)
  }
}
process.once('SIGINT', () => void term(130))
process.once('SIGTERM', () => void term(143))
// Bounded whole-suite wall budget only; all per-check timeouts and assertions
// remain unchanged. See the measured #123/#124 receipt in e2e/README.md.
const watchdog = startProductionBrowserWatchdog(process.env.M8_E2E_BUDGET_MIN, budgetMinutes => {
  console.error(`Production browser suite exceeded its ${budgetMinutes}-minute whole-job budget; stopping its disposable stack.`)
  void term(1)
})
stopWatchdog = watchdog.cancel
try {
  await stack.start({ frontendMode:'fastapi' })
  assert.equal(stack.webUrl,stack.apiUrl)
  browser = await chromium.launch({
    executablePath:process.env.CHROME_PATH || undefined, channel:process.env.CHROME_PATH ? undefined : 'chrome', headless:true,
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage','--disable-breakpad','--disable-crash-reporter'],
  })
  const host = await browser.newPage(themeAndViewport)
  const guest = await browser.newPage(themeAndViewport)
  await checkPage(host); await checkPage(guest)
  const coldSession = await host.context().newCDPSession(host)
  await coldSession.send('Network.enable')
  await coldSession.send('Network.setCacheDisabled', { cacheDisabled: true })
  async function cold(page, path, heading) {
    const response=await page.goto(stack.webUrl+path)
    assert.equal(response.status(),200)
    const csp=response.headers()['content-security-policy']
    assert.match(csp,/frame-ancestors 'none'/)
    assert.match(csp,/worker-src 'self' blob: data:/)
    assert.match(csp,/connect-src 'self' .*ws:\/\/127\.0\.0\.1:/)
    assert.doesNotMatch(csp,/'unsafe-eval'/)
    await page.getByRole('heading',{name:heading,exact:true}).waitFor()
    const metrics=await page.evaluate(() => ({js:performance.getEntriesByType('resource').filter(e => e.name.endsWith('.js')).map(e=>({name:new URL(e.name).pathname,decoded:e.decodedBodySize})),ms:Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd)}))
    assert.ok(metrics.js.some(e=>e.name.startsWith('/assets/index-')))
    assert.ok(metrics.js.every(e=>!(/threeScene|ClassroomPage|excalidraw|katex|mermaid|pdf|@vite/.test(e.name))))
    console.log('PASS cold FastAPI page',path,JSON.stringify(metrics))
  }
  await cold(host,'/','A shared space for mathematics.')
  await cold(host,'/login','Sign in')
  const password='FixturePass!2026'
  const hostAddress='production-host@example.com'
  await register(host,'Production host',hostAddress,password)
  await host.getByRole('heading',{name:'Dashboard'}).waitFor()
  await cold(host,'/dashboard','Dashboard')
  await cold(host,'/account','Account settings')
  const warmHome = await browser.newPage(themeAndViewport)
  await checkPage(warmHome)
  await checkWarmDocument(warmHome,'/',()=>warmHome.getByRole('heading',{
    name:'A shared space for mathematics.',exact:true,
  }).waitFor(),'Home')
  await checkBrandFavicon(warmHome)
  await warmHome.close()
  await host.getByRole('button',{name:'Sign out',exact:true}).click()
  await host.getByRole('heading',{name:'Sign in'}).waitFor()
  await login(host,hostAddress,password)
  await host.getByRole('heading',{name:'Dashboard'}).waitFor()
  await host.goto(stack.webUrl+'/create')
  await host.locator('#room-title').fill('Production acceptance')
  await host.getByRole('button',{name:'Create & Enter Room',exact:true}).click()
  await waitBoard(host)
  const classroomPath=new URL(host.url()).pathname
  await coldSession.send('Network.setCacheDisabled',{cacheDisabled:false})
  await checkWarmDocument(host,classroomPath,()=>waitBoard(host),'signed-in classroom')
  const code=decodeURIComponent(classroomPath.split('/').pop())
  const hostCredential=await host.evaluate(()=>localStorage.getItem('math-classroom-auth-token-v1'))
  const getBoard=async()=> {
    const r=await host.request.get(stack.apiUrl+'/rooms/'+encodeURIComponent(code)+'/lesson',{headers:{Authorization:'Bearer '+hostCredential}})
    return r.ok() ? await r.json() : null
  }
  const poll=async(fn,label)=> {
    for(let i=0;i<100;i++){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,150))}
    throw new Error('Could not confirm '+label)
  }
  const button=host.getByRole('button',{name:/Invite people to Production acceptance/}).first()
  await button.click()
  const inviteDialog=host.locator('dialog.invite-dialog[open]')
  await inviteDialog.getByRole('button',{name:'Create link',exact:true}).click()
  const invite=await inviteDialog.locator('textarea').inputValue()
  const invitationPath=new URL(invite).pathname
  await inviteDialog.getByRole('button',{name:'Done',exact:true}).click()
  const direct=await guest.goto(stack.webUrl+invitationPath)
  assert.equal(direct.status(),200)
  if (new URL(guest.url()).pathname !== '/login') {
    await guest.getByRole('link',{name:/sign in/i}).last().click()
  }
  await guest.locator('#auth-email').waitFor()
  await register(guest,'Production participant','production-participant@example.com',password,invitationPath)
  await guest.getByRole('button',{name:'Join Room',exact:true}).waitFor()
  await checkWarmDocument(guest,invitationPath,()=>guest.getByRole('button',{
    name:'Join Room',exact:true,
  }).waitFor(),'direct invitation')
  await guest.getByRole('button',{name:'Join Room',exact:true}).click()
  await guest.getByRole('heading',{name:'Waiting for the host to let you in'}).waitFor()
  await host.getByRole('button',{name:/People/}).first().click()
  await host.getByRole('button',{name:/Admit Production participant/}).click()
  await waitBoard(guest,true)
  console.log('PASS real registration, sign-in, room creation, direct invitation and live participant admission')
  await tool(host,'rectangle').click()
  const p=await point(host);assert.ok(p)
  await host.mouse.move(p.x,p.y);await host.mouse.down();await host.mouse.move(p.x+104,p.y+59,{steps:12});await host.mouse.up()
  const rectangle=await poll(async()=> (await getBoard())?.elements?.find(e=>e.type==='rectangle'&&!e.isDeleted),'durable native rectangle')
  await host.keyboard.press('v')
  await host.mouse.move(p.x+103,p.y+30);await host.mouse.down();await host.mouse.move(p.x+162,p.y+62,{steps:12});await host.mouse.up()
  await poll(async()=> (await getBoard())?.elements?.find(e=>e.id===rectangle.id&&Math.abs(e.x-rectangle.x)>10),'durable native movement')
  console.log('PASS native rectangle creation and movement persisted to the server')
  await host.getByRole('button',{name:'Insert equation',exact:true}).click()
  const equation=host.locator('dialog.equation-editor-dialog[open]')
  await equation.getByRole('button',{name:'Show keyboard',exact:true}).click()
  await equation.locator('#equation-raw-latex').fill('')
  await equation.locator('.MLK__layer.is-visible [data-keycap-value="7"]').click()
  await boardChange(host,()=>document.querySelector('#equation-raw-latex')?.value==='7')
  await equation.getByRole('button',{name:'Add to Board',exact:true}).last().click()
  await equation.waitFor({state:'hidden'})
  await host.getByRole('button',{name:'Insert equation',exact:true}).click()
  await equation.locator('#equation-raw-latex').fill(eulerEquation)
  await equation.getByRole('button',{name:'Add to Board',exact:true}).last().click()
  await equation.waitFor({state:'hidden'})
  // The production typography witness must be visible on the real board.
  // All new cards otherwise start near the centre: opaque graphs legitimately
  // cover equations, a separate contract checked by the R8 overlap fixture.
  const euler = host.locator('.equation-card').filter({
    has:host.locator('annotation[encoding="application/x-tex"]').filter({hasText:eulerEquation}),
  })
  const grip = await euler.locator('.equation-drag-handle').boundingBox()
  const initial = await euler.boundingBox(), board = await host.locator('.excalidraw').first().boundingBox()
  assert.ok(grip && initial && board)
  const x = grip.x + grip.width/2, y = grip.y + grip.height/2
  const targetX = board.x + board.width - initial.width - 32, targetY = board.y + 84
  await host.mouse.move(x,y); await host.mouse.down()
  await host.mouse.move(x+targetX-initial.x, y+targetY-initial.y, {steps:14})
  await host.mouse.up()
  assert.ok(Math.abs((await euler.boundingBox()).x-targetX)<3,'real drag placed the typography witness')
  for(const kind of ['2D graph','3D scene']) {
    await host.getByRole('button',{name:'Add graph',exact:true}).click()
    await host.locator('.add-graph-option').filter({hasText:kind}).click()
    const editor=host.locator('dialog.graph-editor-dialog[open]')
    if(kind==='2D graph') await editor.locator('input[id^="graph-expression-"]').first().fill('x^2')
    else await editor.locator('.editor-choice').filter({hasText:'Surface'}).first().click()
    await editor.getByRole('button',{name:'Add to board',exact:true}).click()
    await editor.waitFor({state:'hidden'})
  }
  await host.locator('.graph-card:not(.graph3d-card)').waitFor()
  await host.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
  await poll(async()=>{
    const r=await getBoard()
    const formulas=r?.equations?.map(item=>item.latex) ?? []
    return r?.graphs?.length>=2 && formulas.includes('7') && formulas.includes(eulerEquation)
  },'durable MathLive key, Euler identity and graphs')
  await host.goto(stack.webUrl+classroomPath)
  await waitBoard(host)
  await host.locator('.graph-card:not(.graph3d-card)').waitFor()
  await host.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
  console.log('PASS real MathLive key, 2D and WebGL 3D paint, durable direct classroom reload')
  // Reposition the rendered card outside the observer's field, as board pan
  // does. No storage, camera or server call is changed by this viewport probe.
  const slot = host.locator('.graph3d-render-slot').first()
  await slot.evaluate(e => { e.style.transform = 'translateX(200vw)' })
  await slot.locator('[data-graph3d-status="offscreen"]').waitFor()
  assert.equal(await slot.locator('canvas').count(),0)
  await slot.evaluate(e => { e.style.transform = '' })
  await slot.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
  console.log('PASS offscreen 3D viewport releases its canvas and a fresh view renders when visible')

  const savedEuler = host.locator('.equation-card').filter({
    has:host.locator('annotation[encoding="application/x-tex"]').filter({hasText:eulerEquation}),
  })
  await savedEuler.waitFor()
  assert.ok(await savedEuler.evaluate(card => {
    const a=card.getBoundingClientRect(), graphs=[...document.querySelectorAll('.graph-card')]
    return graphs.length===2 && graphs.every(graph => {
      const b=graph.getBoundingClientRect()
      return a.right<=b.left || a.left>=b.right || a.bottom<=b.top || a.top>=b.bottom
    })
  }), 'the actual Euler card must be unobstructed by either opaque graph before checking PDF typography')
  assert.deepEqual(await savedEuler.evaluate(inspectRenderedEquation,eulerEquation), {
    semanticSource:true, semanticClipped:true, visibleHTML:true, katexFontLoaded:true,
  },'production equation retains accessible MathML and paints the styled HTML layer')
  await host.getByRole('button',{name:'Board menu',exact:true}).click()
  await host.getByText('Export board…',{exact:true}).click()
  const exporter=host.getByRole('dialog',{name:'Export board'})
  const download=host.waitForEvent('download')
  await exporter.getByRole('button',{name:/Export PDF/}).click()
  const pdf=await download
  const data=await readFile(await pdf.path())
  assert.equal(data.subarray(0,5).toString(),'%PDF-')
  assert.ok(data.length>2500)
  const pdfEvidence=evidence || join(stack.runDir,'pdf-fidelity')
  await mkdir(pdfEvidence,{recursive:true})
  const pdfPath=join(pdfEvidence,'fastapi-browser-export.pdf')
  await pdf.saveAs(pdfPath)
  const eulerInk=inspectEulerPdf(pdfPath,join(pdfEvidence,'fastapi-browser-export-typography'))
  assert.equal(eulerInk.reduce((sum, page)=>sum+page.lines,0),1,
    'the signed-in classroom PDF paints exactly one Euler identity: '+JSON.stringify(eulerInk))
  console.log('PASS signed-in production PDF contains one visible equation, with wired KaTeX typography',JSON.stringify(eulerInk))
  if(evidence) await host.screenshot({path:join(evidence,'fastapi-classroom.png')})
  await exporter.getByRole('button', { name: 'Close', exact: true }).click()
  await exporter.waitFor({ state: 'hidden' })
  // Fail only the isolated host's lesson writes to create a real unsaved
  // equation. After a controlled restart, the old tab must retain all math and
  // fresh admitted browsers must receive it before the app claims recovery.
  await host.route('**/rooms/*/lesson', async route => {
    if (route.request().method() === 'PUT') await route.abort()
    else await route.continue()
  })
  await host.getByRole('button', { name: 'Insert equation', exact: true }).click()
  await equation.locator('#equation-raw-latex').fill('8+9')
  await equation.getByRole('button', { name: 'Add to Board', exact: true }).last().click()
  await equation.waitFor({state:'hidden'})
  await host.locator('.equation-card').filter({ hasText: '8+9' }).waitFor()
  assert.ok(!(await getBoard()).equations.some(item => item.latex === '8+9'))
  await stack.restartBackend()
  await host.getByRole('button', { name: 'Upload my board', exact: true }).waitFor({ timeout: 25000 })
  assert.equal(await host.locator('.equation-card').filter({ hasText: '8+9' }).count(), 1)
  assert.equal(await host.locator('article[data-graph-id], article[data-graph3d-card]').count(), 2)
  await host.getByRole('button', { name: 'Upload my board', exact: true }).click()
  await host.getByText('Uploaded and confirmed this board in the room.', { exact:false }).waitFor({ timeout: 25000 })
  await guest.goto(stack.webUrl+classroomPath)
  await waitBoard(guest,true)
  await guest.locator('.equation-card').filter({ hasText: '8+9' }).waitFor()
  await guest.locator('.graph-card:not(.graph3d-card)').waitFor()
  await guest.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
  assert.ok(!(await getBoard()).equations.some(item => item.latex === '8+9'))
  await host.unroute('**/rooms/*/lesson')
  console.log('PASS restart preserved unsaved mathematics and confirmed it on a fresh admitted live browser')

  const json=await host.request.get(stack.apiUrl+'/rooms/not-a-real-room',{headers:{Accept:'text/html'}})
  assert.ok(!json.ok())
  assert.match(json.headers()['content-type'],/^application\/json/)
  assert.ok((await json.json()).detail)
  for(const p of [host,guest]) {
    assert.deepEqual(await p.evaluate(()=>window.inkplotCspFailures),[])
  }
  // Keep the earlier unsaved-recovery fixture isolated from this clean baseline.
  await Promise.all([host.close(),guest.close()])
  // S9-01: use ordinary operations, an edited saved mark from a real browser,
  // a second signed-in context, and a cold backend before and after using Undo.
  const owner = {
    name:'History host', email:'history-host@example.com', password,
  }
  const observer = {
    name:'History observer', email:'history-observer@example.com', password,
  }
  const account = (body) => apiRequest(stack.apiUrl,'POST','/auth/register',{body})
  const [historyOwner,historyObserver] = await Promise.all([account(owner),account(observer)])
  const historyToken = historyOwner.access_token
  const historyRoom = await apiRequest(stack.apiUrl,'POST','/rooms',{
    token:historyToken,body:{name:'Graph history acceptance',subject:'Mathematics'},
  })
  const historyInvite = await apiRequest(stack.apiUrl,'POST','/rooms/'+historyRoom.id+'/invitations',{
    token:historyToken,body:{},
  })
  await apiRequest(stack.apiUrl,'POST','/rooms/join',{
    token:historyObserver.access_token,body:{token:historyInvite.token},
  })
  await apiRequest(stack.apiUrl,'POST','/rooms/'+historyRoom.id+'/members/'+historyObserver.user.id+'/admit',{
    token:historyToken,body:{},
  })
  const historyPath = '/classroom/'+historyRoom.room_code
  const startHistoryPage = async (user) => {
    const page=await browser.newPage(themeAndViewport)
    await checkPage(page)
    await page.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),user.access_token)
    await page.goto(stack.webUrl+historyPath)
    await page.locator('.whiteboard').waitFor({state:'attached'})
    await page.getByText('Live',{exact:true}).waitFor()
    return page
  }
  const [historyHost,historyPeer] = await Promise.all([
    startHistoryPage(historyOwner),startHistoryPage(historyObserver),
  ])
  const readHistoryLesson = async () => {
    const response=await historyHost.request.get(stack.apiUrl+'/rooms/'+historyRoom.id+'/lesson',{
      headers:{Authorization:'Bearer '+historyToken},
    })
    return response.ok() ? response.json() : null
  }
  const cards = page => page.locator('.graph-card:not(.graph3d-card)')
  const overlays = page => page.locator('[data-annotation-id]')
  await historyHost.getByRole('button',{name:'Add graph',exact:true}).click()
  await historyHost.locator('.add-graph-option').filter({hasText:'2D graph'}).click()
  await historyHost.locator('dialog.graph-editor-dialog[open]').getByRole('button',{name:'Add to board',exact:true}).click()
  await cards(historyHost).waitFor()
  const onlyGraphId = await cards(historyHost).getAttribute('data-graph-id')
  assert.ok(onlyGraphId)
  const plot = cards(historyHost).locator('[data-laser-space="graph-data"]')
  await tool(historyHost,'text').click()
  await historyHost.waitForFunction(()=>document.querySelector('.whiteboard')?.dataset.activeTool==='text')
  const bbox = await plot.boundingBox()
  assert.ok(bbox)
  await historyHost.mouse.click(bbox.x+bbox.width*.60,bbox.y+bbox.height*.55)
  const textInput = historyHost.getByRole('textbox',{ name:'Annotation text', exact:true })
  await textInput.fill('Original graph label')
  await textInput.press('Enter')
  const original = overlays(historyHost).filter({hasText:'Original graph label'})
  await original.waitFor()
  await workspace(historyHost).locator('label.ToolIcon[title^="Selection"]').first().click()
  await historyHost.waitForFunction(()=>document.querySelector('.whiteboard')?.dataset.activeTool==='select')
  await original.click()
  await historyHost.getByRole('textbox',{name:'Edit annotation text'}).fill('Edited graph label')
  await historyHost.locator('.graph-annotation-selection').getByRole('button',{name:'Apply',exact:true}).click()
  const mark = await poll(async() => {
    const saved=await readHistoryLesson()
    return saved?.graphs?.length===1 && saved.graph_annotations?.find(a=>a.text==='Edited graph label')
  },'edited graph label saved to the only graph')
  const markOn = page => page.locator('[data-annotation-id="'+mark.id+'"]').filter({hasText:'Edited graph label'})
  await markOn(historyPeer).waitFor()
  console.log('S9 graph-history checkpoint: stored edited mark requested from fresh room services')
  await stack.restartBackend()
  await historyHost.goto(stack.webUrl+historyPath)
  await waitBoard(historyHost)
  await markOn(historyHost).waitFor()
  await historyPeer.goto(stack.webUrl+historyPath)
  await historyPeer.locator('.whiteboard').waitFor({state:'attached'})
  await historyPeer.getByText('Live',{exact:true}).waitFor()
  await markOn(historyPeer).waitFor()
  const deleteLast = historyHost.getByRole('button',{name:'Delete graph',exact:true})
  const menu = async label => {
    await historyHost.getByRole('button',{name:'Board menu',exact:true}).click()
    await historyHost.getByText(label,{exact:true}).click()
  }
  const assertDeleted = async () => {
    await Promise.all([cards(historyHost),cards(historyPeer),markOn(historyHost),markOn(historyPeer)].map(item=>item.waitFor({state:'detached'})))
    const saved=await poll(async() => {
      const board=await readHistoryLesson()
      return board?.graphs?.length===0 && board.graph_annotations.length===0 && board
    },'last graph and attached mark removed from disk')
    assert.equal(saved.graph_annotations.length,0)
  }
  const assertRestored = async () => {
    await Promise.all([markOn(historyHost).waitFor(),markOn(historyPeer).waitFor()])
    const restored = await poll(async() => {
      const saved=await readHistoryLesson()
      return saved?.graphs?.[0]?.id===onlyGraphId && saved.graph_annotations?.find(a=>a.id===mark.id)
    },'same graph and mark IDs restored durably')
    for(const field of ['authorId','createdAt','points','color','width','text','graphId']) {
      assert.deepEqual(restored[field],mark[field],field+' must survive graph Undo')
    }
    assert.ok(restored.revision>mark.revision)
  }
  await deleteLast.click()
  await assertDeleted()
  console.log('S9 graph-history checkpoint: deletion observed on both clients and in the saved lesson')
  await menu('Undo graph: delete graph')
  await assertRestored()
  console.log('S9 graph-history checkpoint: exact mark restored on both clients and in the saved lesson')
  await menu('Redo graph: delete graph')
  await assertDeleted()
  console.log('S9 graph-history checkpoint: deletion observed on both clients and in the saved lesson')
  await menu('Undo graph: delete graph')
  await assertRestored()
  console.log('S9 graph-history checkpoint: exact mark restored on both clients and in the saved lesson')
  console.log('S9 graph-history checkpoint: stored edited mark requested from fresh room services')
  await stack.restartBackend()
  for(const page of [historyHost,historyPeer]) {
    await page.goto(stack.webUrl+historyPath)
    await page.locator('.whiteboard').waitFor({state:'attached'})
    await page.getByText('Live',{exact:true}).waitFor()
    await markOn(page).waitFor()
  }
  await assertRestored()
  console.log('S9 graph-history checkpoint: exact mark restored on both clients and in the saved lesson')
  console.log('PASS S9 last graph and edited durable mark: visible Delete/Undo/Redo, live peer, stored readback, two backend restarts')

  for (const page of [historyHost,historyPeer]) {
    assert.deepEqual(await page.evaluate(()=>window.inkplotCspFailures),[])
  }
  assert.deepEqual(errors,[])
  console.log('PASS PDF download, expected JSON API errors, CSP-enforced assets with no policy violations')
  await Promise.all([historyHost.close(),historyPeer.close()])
  await runMathResultPresentation({ stack, browser, smoke:true })
  await runConstructionColors({ stack, browser, smoke:true, evidence:evidence && join(evidence,'construction-colors') })
  await runDoubleIntegralReadouts({ stack, browser })
  await runSurfaceComparisonReadouts({ stack, browser })
  await runRevolutionReadouts({ stack, browser, evidence: evidence && join(evidence, 'revolution') })
  await runBoardMenuOverlap({ stack, browser, evidence: evidence && join(evidence,'board-menu') })
  await runWorkspaceRail({ stack, browser, evidence:evidence && join(evidence,'workspace-rail') })
  await runEquationHighlighter({ stack, browser, evidence:evidence && join(evidence,'equation-highlighter') })
  await runGraphHighlighter({ stack, browser, evidence:evidence && join(evidence,'graph-highlighter') })
  await runWhiteGraphInk({ stack, browser, evidence:evidence && join(evidence,'graph-ink') })
  await runDrawingDelivery({ stack, browser })
  // Reuse the same built stack/browser serially. Graph chrome also exercises the inspector focus handoff.
  await runSceneCommitConvergence({stack, browser, label:'production Chromium'})
  await runPendingParameterHistory({stack,browser})
  await runGraphChrome({stack, browser, evidence:evidence && join(evidence,'graph-chrome')})
  await runMarksMath({stack, browser, evidence:evidence && join(evidence,'marks-math')})
} finally {
  watchdog.cancel()
  await browser?.close()
  await stack.stop()
}
