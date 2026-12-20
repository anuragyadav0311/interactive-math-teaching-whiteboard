/** Product-fixture snapshots and semantic checks for math-result presentation. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

async function setTheme(page, theme) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  await page.locator('.classroom-header-menu > summary').click()
  await page.getByRole('button', {name: 'Switch to ' + theme + ' theme', exact: true}).click()
  await page.locator('html[data-theme="' + theme + '"]').waitFor()
  const open = page.locator('.classroom-header-menu[open] > summary')
  if (await open.count()) await open.click()
}

async function openFixture({stack,browser,owner,kind,width}) {
  const token = owner.access_token
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token, body: { name: 'Calculus results · ' + kind, subject: 'Mathematics' },
  })
  const page = await browser.newPage({viewport:{width,height:width === 390 ? 844 : 900}, reducedMotion:'reduce'})
  page.setDefaultTimeout(10_000)
  await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1',token), token)
  await page.goto(stack.webUrl + '/classroom/' + room.room_code)
  await page.getByText('Live', {exact:true}).waitFor()
  await page.getByRole('button', {name:'Add graph',exact:true}).click()
  await page.locator('.add-graph-option').filter({hasText:kind === '3D' ? '3D scene' : '2D graph'}).click()
  const editor = page.locator('dialog.graph-editor-dialog[open]')
  if (kind === '3D') {
    await editor.locator('.editor-choice').filter({hasText:'Surface'}).first().click()
    await editor.getByRole('textbox',{name:/^Expression for /}).fill('2*x')
  } else {
    await editor.locator('input[id^="graph-expression-"]').first().fill('x')
  }
  await editor.getByRole('button',{name:'Add to board',exact:true}).click()
  await editor.waitFor({state:'hidden'})
  const card = page.locator(kind === '3D' ? '[data-graph3d-card]' : 'article[data-graph-view]')
  const tool = page.getByRole('region',{name:kind === '3D' ? '3D math tools' : 'Math tools',exact:true})
  const openMath = async () => {
    if (await tool.isVisible()) return
    if (kind === '3D') {
      await card.getByRole('button',{name:'More 3D graph actions'}).click()
      await page.getByRole('menuitem',{name:'Math tools',exact:true}).click()
    } else {
      await card.getByRole('button',{name:'Math tools',exact:true}).click()
    }
    await tool.waitFor()
  }
  if (kind === '3D') await card.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
  await openMath()
  if (kind === '2D') {
    await tool.locator('[data-add-construction="integral"]').click()
    for (const [label,value] of [['From',-2],['To',1]]) {
      const field = tool.getByLabel(label,{exact:true})
      await field.fill(String(value))
      await field.press('Enter')
    }
    // Keep the signed/geometric values in view, rather than the controls lower in the dock.
    const result = tool.locator('[data-readout]').first()
    await result.waitFor()
    await result.scrollIntoViewIfNeeded()
  } else {
    await tool.getByRole('button',{name:'Add Volume under surface',exact:true}).click()
    await tool.getByText('Settings',{exact:true}).click()
    for (const [label,value] of [['x min',0], ['x max',1], ['y min',0], ['y max',1], ['Reference plane',1]]) {
      const field = tool.getByLabel(label,{exact:true})
      await field.fill(String(value))
      await field.press('Tab')
    }
    // Return to the summary view for inspection.
    await tool.getByText('Settings',{exact:true}).click()
    const result = tool.locator('.scene-construction-result').first()
    await result.waitFor()
    await result.scrollIntoViewIfNeeded()
  }
  return {page,card,tool,openMath}
}


async function assertValues(scope, expected) {
  const values = scope.locator('dd[data-result-value]')
  await values.first().waitFor()
  assert.deepEqual(await values.evaluateAll(items => Object.fromEntries(
    items.map(dd => [dd.previousElementSibling?.textContent, dd.dataset.resultValue]),
  )), expected)
  for (const value of await values.all()) {
    assert.match(await value.innerText(), /≈/)
    assert.equal(await value.locator('[aria-hidden="true"]').textContent(), '≈ ')
    assert.equal(await value.locator('.sr-only').textContent(), 'approximately ')
  }
}

async function contrast(value) {
  return value.evaluate(element => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not measure computed text contrast')
    const layers = []
    for (let node = element; node; node = node.parentElement) {
      layers.push(getComputedStyle(node).backgroundColor)
    }
    ctx.fillStyle = '#fff'
    ctx.fillRect(0,0,1,1)
    for (const layer of layers.reverse()) {
      ctx.fillStyle = layer
      ctx.fillRect(0,0,1,1)
    }
    const background = ctx.getImageData(0,0,1,1).data
    ctx.fillStyle = getComputedStyle(element).color
    ctx.fillRect(0,0,1,1)
    const text = ctx.getImageData(0,0,1,1).data
    function luminance(color) {
      const [r,g,b] = Array.from(color).slice(0,3).map(value => {
        const n = value / 255
        return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4
      })
      return .2126*r + .7152*g + .0722*b
    }
    const [light,dark] = [luminance(background),luminance(text)].sort((a,b) => b-a)
    return (light + .05) / (dark + .05)
  })
}

export async function assertIntegralResultControls({page,card,tool}) {
  const strip = card.getByRole('list',{name:'Results on this graph'})
  const signedArea = {'Signed integral':'-1.5','Geometric area':'2.5'}
  const result = tool.locator('[data-readout]').first()
  const showValue = tool.getByRole('checkbox',{name:'Show the value on the plot'})
  const viewport = card.locator('.graph-canvas-svg')
  const dimensions = () => viewport.evaluate(el => [el.clientWidth,el.clientHeight])
  const initial = await dimensions()
  await showValue.uncheck()
  await strip.waitFor({state:'detached'})
  assert.deepEqual(await dimensions(),initial,'hiding a number must not move the plot')
  await assertValues(result,signedArea)
  await showValue.check()
  await assertValues(strip,signedArea)
  assert.deepEqual(await dimensions(),initial,'showing a number must not move the plot')
  const details = result.locator('details > summary').filter({hasText:'Calculation details'})
  await result.locator('details:not([open])').waitFor()
  assert.equal(await result.locator('.graph-math-detail').isVisible(),false)
  await details.press('Enter')
  await result.locator('details[open]').waitFor()
  assert.match(await result.locator('.graph-math-detail').innerText(),/evaluations.+tolerance/i)
  await details.press('Enter')
  await result.locator('details:not([open])').waitFor()
  for (const kind of ['riemann','tangent']) await tool.locator('[data-add-construction="'+kind+'"]').click()
  const captions = await strip.locator('li dl dt').allTextContents()
  assert.ok(captions.some(label => /Riemann|rectangle/i.test(label)))
  assert.ok(captions.some(label => /slope/i.test(label)))
  assert.equal(await strip.locator(':scope > li').count(),3)
  assert.equal(await strip.getAttribute('tabindex'),'0')
  await strip.focus()
  assert.equal(await strip.evaluate(element => document.activeElement === element),true)
  assert.ok(await strip.evaluate(element => element.scrollWidth > element.clientWidth))
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.matches('.math-result-strip') && document.activeElement.scrollLeft > 0)
  console.log('PASS result visibility, keyboard diagnostics and scrolling more than one construction')
}

export async function runMathResultPresentation({stack,browser,evidence,before=false,smoke=false}) {
  const owner = await apiRequest(stack.apiUrl,'POST','/auth/register',{
    body: {name:'Calculus fixture',email:'calculus-presentation@example.com',password:'CalculusPresentation!2026'},
  })
  if (evidence) await mkdir(evidence,{recursive:true})
  for (const width of before || smoke ? [1440] : [1440,768,390]) {
    for (const kind of smoke ? ['2D'] : ['2D','3D']) {
      const {page,card,tool,openMath} = await openFixture({stack,browser,owner,kind,width})
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      try {
        for (const theme of before || smoke ? ['light'] : ['light','dark']) {
          await setTheme(page,theme)
          const legacy = tool.locator(kind === '2D' ? '[data-readout]' : '.scene-construction-result').first()
          await legacy.waitFor()
          await legacy.scrollIntoViewIfNeeded()
          if (before) {
            const text = await legacy.innerText()
            if (kind === '2D') { assert.match(text, /-1\.5/); assert.match(text, /2\.5/) }
            else { assert.match(text, /≈ 0\b/); assert.match(text, /≈ 0\.5\b/) }
            console.log('BASELINE', kind, text)
          } else {
            const expected = kind === '2D'
              ? {'Signed integral':'-1.5','Geometric area':'2.5'}
              : {'Signed integral':'0','Geometric volume':'0.5'}
            const strip = card.getByRole('list',{name:'Results on this graph'})
            const plot = card.locator(kind === '2D' ? '.graph-canvas-svg' : '.graph3d-viewport')
            await assertValues(legacy,expected)
            await assertValues(strip,expected)
            assert.match(await strip.innerText(), kind === '2D' ? /x: -2 to 1/ : /x × y:.*\[0, 1\].*z = 1/)
            await plot.waitFor()
            const stripBox = await strip.boundingBox()
            const plotBox = await plot.boundingBox()
            assert.ok(stripBox && plotBox && stripBox.y >= plotBox.y + plotBox.height - 1,'result strip must not cover the plot')
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),'no whole-page horizontal overflow')
            for (const scope of [legacy,strip]) {
              for (const value of await scope.locator('dd[data-result-value], dt').all()) {
                const ratio = await contrast(value)
                assert.ok(ratio >= 4.5,kind+' '+width+' '+theme+' text contrast '+ratio.toFixed(2))
              }
            }
            console.log('PASS',width,kind,theme,JSON.stringify(expected),'axes, approximate names, contrast and non-overlap')
          }
          if (evidence) await page.screenshot({path:join(evidence,[width,kind,theme].join('-')+'.png'),scale:'css'})
          if (!before && width === 390 && evidence) {
            await page.getByRole('button',{name:'Hide properties',exact:true}).click()
            await tool.waitFor({state:'hidden'})
            await card.getByRole('list',{name:'Results on this graph'}).scrollIntoViewIfNeeded()
            await page.screenshot({path:join(evidence,[width,kind,theme,'plot'].join('-')+'.png'),scale:'css'})
            await page.getByRole('button',{name:'Show properties',exact:true}).click()
            await openMath()
          }
        }
        if (!before && kind === '2D' && width === 1440) await assertIntegralResultControls({page,card,tool})
        assert.deepEqual(errors,[])
      } finally { await page.close() }
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const {chromium} = createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
  let browser
  try {
    await stack.start({frontendMode:'fastapi'})
    browser = await chromium.launch({
      executablePath:process.env.CHROME_PATH || undefined, channel:process.env.CHROME_PATH ? undefined : 'chrome',
      headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader'],
    })
    await runMathResultPresentation({stack,browser,before:process.env.INKPLOT_RESULTS_BEFORE === '1',evidence:process.env.INKPLOT_RESULTS_EVIDENCE})
  } finally { await browser?.close(); await stack.stop() }
}
