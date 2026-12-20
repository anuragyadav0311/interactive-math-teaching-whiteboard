/** Browser gate against the released Vite bundle mounted by the production FastAPI app. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Stack, FRONTEND_DIR, REPO_ROOT } from './lib/stack.mjs'
const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
const stack = new Stack()
let browser
const evidence = process.env.INKPLOT_S8_EVIDENCE
const themeAndViewport = { viewport: { width: 1440, height: 900 }, acceptDownloads: true }
const waitBoard = async p => {
  await p.locator('.excalidraw .App-toolbar').waitFor({state:'attached'})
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
const term = async (code) => {
  await browser?.close().catch(() => {})
  await stack.stop()
  process.exit(code)
}
process.once('SIGINT', () => void term(130))
process.once('SIGTERM', () => void term(143))
const watchdog = setTimeout(() => void term(1), 7 * 60 * 1000).unref()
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
  await host.getByRole('button',{name:'Sign out',exact:true}).click()
  await host.getByRole('heading',{name:'Sign in'}).waitFor()
  await login(host,hostAddress,password)
  await host.getByRole('heading',{name:'Dashboard'}).waitFor()
  await host.goto(stack.webUrl+'/create')
  await host.locator('#room-title').fill('Production acceptance')
  await host.getByRole('button',{name:'Create & Enter Room',exact:true}).click()
  await waitBoard(host)
  const classroomPath=new URL(host.url()).pathname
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
  await guest.getByRole('button',{name:'Join Room',exact:true}).click()
  await guest.getByRole('heading',{name:'Waiting for the host to let you in'}).waitFor()
  await host.getByRole('button',{name:/People/}).first().click()
  await host.getByRole('button',{name:/Admit Production participant/}).click()
  await waitBoard(guest)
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
  await poll(async()=>{const r=await getBoard();return r?.graphs?.length>=2 && r?.equations?.length>=1},'durable equations and graphs')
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

  await host.locator('.main-menu-trigger').click()
  await host.getByText('Export board…',{exact:true}).click()
  const exporter=host.getByRole('dialog',{name:'Export board'})
  const download=host.waitForEvent('download')
  await exporter.getByRole('button',{name:/Export PDF/}).click()
  const pdf=await download
  const data=await readFile(await pdf.path())
  assert.equal(data.subarray(0,5).toString(),'%PDF-')
  assert.ok(data.length>2500)
  if(evidence){await mkdir(evidence,{recursive:true});await pdf.saveAs(join(evidence,'fastapi-browser-export.pdf'));await host.screenshot({path:join(evidence,'fastapi-classroom.png')})}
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
  await waitBoard(guest)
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
  assert.deepEqual(errors,[])
  console.log('PASS PDF download, expected JSON API errors, CSP-enforced assets with no policy violations')
} finally {
  clearTimeout(watchdog)
  await browser?.close()
  await stack.stop()
}
