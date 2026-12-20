/** Built website mark and genuine browser visual checks. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

async function capture(page, evidence, name) {
  if (!evidence) return
  const file = join(evidence, name + '.png')
  await mkdir(dirname(file), { recursive: true })
  await page.screenshot({ path: file, scale: 'css' })
}

async function setTheme(page, theme, classroom=false) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  const menu = page.locator('.classroom-header-menu > summary')
  if (classroom) await menu.click()
  await page.getByRole('button', { name: 'Switch to ' + theme + ' theme', exact: true }).click()
  await page.locator('html[data-theme="' + theme + '"]').waitFor()
  if (classroom && await page.locator('.classroom-header-menu[open]').count()) await menu.click()
}

async function markDetails(link, before) {
  const mark = link.locator('.brand-mark')
  await mark.waitFor()
  if (before) {
    assert.equal(await mark.textContent(), '∑')
    return null
  }
  await mark.evaluate(node => node.decode())
  return mark.evaluate(node => ({
    source: node.currentSrc,
    alt: node.alt,
    width: node.clientWidth,
    height: node.clientHeight,
    natural: [node.naturalWidth, node.naturalHeight],
  }))
}

export async function checkBrandFavicon(page, engine='chromium') {
  const mark = await markDetails(page.getByRole('link',{name:'InkPlot',exact:true}),false)
  const favicon = page.locator('head link[rel="icon"]')
  assert.equal(await favicon.count(),1)
  assert.equal(await favicon.getAttribute('type'),'image/svg+xml')
  assert.equal(await favicon.getAttribute('sizes'),'any')
  const metadata = page.locator('head meta[name="application-name"]')
  assert.equal(await metadata.getAttribute('content'),'InkPlot')
  const icon = await favicon.evaluate(link => link.href)
  assert.match(new URL(icon).pathname,/^\/assets\/inkplot-mark-[\w-]+\.svg$/)
  const response = await page.request.get(icon)
  assert.equal(response.status(),200)
  assert.match(response.headers()['content-type'],/^image\/svg\+xml/)
  assert.equal(icon,mark.source,'favicon and the header must request the same built source')
  const body = await response.text()
  assert.ok(Buffer.byteLength(body) < 1000)
  assert.doesNotMatch(body,/<(?:script|filter|image|text|foreignObject)\b|data:/i)
  const etag = response.headers().etag
  assert.ok(etag)
  const cached = await page.request.get(icon,{headers:{'If-None-Match':etag}})
  assert.equal(cached.status(),304)
  assert.equal(cached.headers().etag,etag)
  const sizes = await page.locator('img.brand-mark').evaluate(mark => [16,20,32].map(size => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No pixel context')
    ctx.drawImage(mark,0,0,size,size)
    const data = ctx.getImageData(0,0,size,size).data
    // Optical regions in the SVG's 32-unit coordinates, not exact
    // antialiasing goldens. E's crossing strokes must not satisfy these.
    const paleRegions = [
      ['detached i dot', 5.6, 5.8, 10.6, 10.3],
      ['i stem', 6.2, 14.6, 10.5, 22.3],
      ['joined base', 8, 23.8, 16.5, 26.9],
      ['P shoulder', 14.5, 8.5, 22.5, 11.5],
      ['P bowl', 25.3, 12.7, 28, 20.4],
      ['grid divider', 20.1, 11.8, 22, 19.1],
    ]
    const cutoutRegions = [
      ['dot gap', 6.1, 11.7, 10.5, 13.8],
      ['open i–P notch', 11.7, 14.2, 13.8, 22.9],
      ['upper-left counter', 17.5, 12.2, 20.1, 14.6],
      ['upper-right counter', 22.5, 12.2, 24.9, 14.6],
      ['lower-left counter', 17.5, 16.5, 20.1, 19.1],
      ['lower-right counter', 22.5, 16.5, 24.9, 19.1],
    ]
    const ink = Object.fromEntries(paleRegions.map(([name]) => [name,0]))
    const cutouts = Object.fromEntries(cutoutRegions.map(([name]) => [name,0]))
    let violet = 0
    const count = (regions, counts, u, v) => {
      for (const [name,x0,y0,x1,y1] of regions) {
        if (u>=x0 && u<x1 && v>=y0 && v<y1) counts[name]++
      }
    }
    for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
      const [r,g,b,a] = data.subarray((y*size+x)*4,(y*size+x)*4+4)
      if (a < 220) continue
      const u = (x+.5)*32/size, v = (y+.5)*32/size
      if (r>=70 && r<=112 && g>=50 && g<=96 && b>=180 && b<=220) violet++
      if (r>=214 && g>=210 && b>=220) count(paleRegions, ink, u, v)
      if (r<=126 && g<=114 && b>=180 && b-r>=55) count(cutoutRegions, cutouts, u, v)
    }
    return {size,violet,ink,cutouts,corners:[data[3],data[size*4-1],data[(size-1)*size*4+3],data.at(-1)]}
  }))
  for (const {size,violet,ink,cutouts,corners} of sizes) {
    assert.ok(violet > size*size*.5, 'opaque violet plate at '+size+' px')
    for (const [region,pixels] of [...Object.entries(ink), ...Object.entries(cutouts)]) {
      assert.ok(pixels >= 1, 'Chalkfold '+region+' must be visible at '+size+' px; got '+pixels+' contrasting pixels')
    }
    assert.ok(corners.every(alpha => alpha<35), 'rounded edges are not clipped at '+size+' px')
  }
  console.log('PASS '+engine+' favicon SVG delivery, revalidation and vector rendering at 16/20/32 px',JSON.stringify(sizes))
  return icon
}

export async function runBrandMark({stack,browser,evidence,before=false,engine='chromium'}) {
  let icon
  for (const width of [1440,390]) {
    const page = await browser.newPage({viewport:{width,height:width === 390 ? 844 : 900},reducedMotion:'reduce'})
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      window.brandPolicyErrors = []
      addEventListener('securitypolicyviolation', event => window.brandPolicyErrors.push(event.effectiveDirective))
    })
    try {
      const response = await page.goto(stack.webUrl + '/')
      assert.equal(response.status(),200)
      assert.match(response.headers()['content-security-policy'],/^default-src 'self';/)
      assert.equal(await page.title(),'Home | InkPlot')
      const brand = page.getByRole('link',{name:'InkPlot',exact:true})
      assert.equal(await brand.getAttribute('href'),'/')
      assert.equal(await brand.getAttribute('aria-current'),'page')
      for (const theme of ['light','dark']) {
        await setTheme(page,theme)
        const mark = await markDetails(brand,before)
        if (mark) {
          assert.deepEqual([mark.alt,mark.width,mark.height,...mark.natural],['',30,30,32,32])
          if (!icon) icon = await checkBrandFavicon(page,engine)
          assert.equal(mark.source,icon)
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        await capture(page,evidence,engine+'/home-'+width+'-'+theme)
        console.log('PASS '+engine+' Home '+width+' '+theme)
      }
      await page.getByRole('link',{name:'Join',exact:true}).click()
      await page.getByRole('heading',{name:'Join a room',exact:true}).waitFor()
      assert.equal(await brand.getAttribute('aria-current'),null)
      await brand.focus()
      if (!before && engine === 'chromium') {
        await page.keyboard.press('Tab')
        await page.keyboard.press('Shift+Tab')
        assert.ok(await brand.evaluate(node => node.matches(':focus-visible') && getComputedStyle(node).outlineStyle === 'solid'))
      }
      assert.ok(await brand.evaluate(node => node === document.activeElement))
      await page.keyboard.press('Enter')
      await page.getByRole('heading',{name:'A shared space for mathematics.',exact:true}).waitFor()
      await page.reload()
      await brand.waitFor()
      if (icon) assert.equal((await markDetails(brand,false)).source,icon)
      assert.deepEqual(await page.evaluate(() => window.brandPolicyErrors),[])
      assert.deepEqual(errors,[])
      console.log('PASS '+engine+' menu-width keyboard return Home and warm reload: '+width)
    } finally { await page.close() }
  }

  const account = await apiRequest(stack.apiUrl,'POST','/auth/register',{
    body:{name:'Brand fixture',email:'brand-mark-fixture@example.com',password:'BrandFixture!2026'},
  })
  const room = await apiRequest(stack.apiUrl,'POST','/rooms',{
    token:account.access_token,body:{name:'Logo review room',subject:'Mathematics'},
  })
  for (const width of [1440,390]) {
    const page = await browser.newPage({viewport:{width,height:width === 390 ? 844 : 900},reducedMotion:'reduce'})
    try {
      await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1',token),account.access_token)
      await page.goto(stack.webUrl+'/classroom/'+room.room_code)
      await page.getByText('Live',{exact:true}).waitFor()
      const brand = page.getByRole('link',{name:'Back to classrooms',exact:true})
      assert.equal(await brand.getAttribute('href'),'/dashboard')
      for (const theme of ['light','dark']) {
        await setTheme(page,theme,true)
        const mark = await markDetails(brand,before)
        if (mark) assert.deepEqual([mark.alt,mark.width,mark.height,mark.source],['',36,36,icon])
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        const suffix = width === 1440 ? '' : '-'+width
        await capture(page,evidence,engine+'/workspace'+suffix+'-'+theme)
      }
      await brand.press('Enter')
      await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor()
      console.log('PASS '+engine+' classroom '+width+' mark, themes and keyboard return to Dashboard')
      if (icon && width === 1440) {
        const path = new URL(icon).pathname
        for (const route of ['/login','/login?mode=register','/create','/join','/dashboard','/account','/verify-email']) {
          const response = await page.request.get(stack.webUrl+route,{headers:{Accept:'text/html'}})
          assert.equal(response.status(),200,route)
          const html = await response.text()
          assert.ok(html.includes('href="'+path+'"'),route+' favicon missing')
          assert.match(html,/<meta name="application-name" content="InkPlot"/)
          assert.match(html,/<title>[^<]+\| InkPlot<\/title>/)
        }
        console.log('PASS '+engine+' product documents retain their InkPlot titles and share the favicon')
      }
    } finally { await page.close() }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(FRONTEND_DIR,'.pw-browsers')
  const {chromium,webkit} = createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
  const stack = new Stack()
  let browser
  const engine = process.env.INKPLOT_BRAND_ENGINE ?? 'chromium'
  try {
    await stack.start({frontendMode:'fastapi'})
    browser = await (engine === 'webkit' ? webkit : chromium).launch(engine === 'webkit' ? { headless:true } : {
      executablePath:process.env.CHROME_PATH || undefined,channel:process.env.CHROME_PATH ? undefined : 'chrome',headless:true,
    })
    await runBrandMark({
      stack,browser,engine,before:process.env.INKPLOT_BRAND_BASELINE === '1',evidence:process.env.INKPLOT_BRAND_EVIDENCE,
    })
  } finally { await browser?.close(); await stack.stop() }
}
