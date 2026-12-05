#!/usr/bin/env node
/**
 * M8.2 probe runner.
 *
 *   node probe.mjs <url> <out.json> [--wait-ms N] [--width W] [--height H] [--screenshot path]
 *
 * Launches its own headless Chrome (WebGL through SwiftShader, no sandbox),
 * navigates, waits for `window.__probe.done === true`, writes the probe object and
 * any console/page errors to <out.json>. Dependency-free, reusing the repository's
 * CDP client exactly like `e2e/`.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { connectBrowser, PageSession } from '../../e2e/lib/cdp.mjs'

const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index > 0 ? process.argv[index + 1] : fallback
}

const url = process.argv[2]
const outPath = process.argv[3]
if (!url || !outPath) {
  console.error('usage: node probe.mjs <url> <out.json> [--screenshot path]')
  process.exit(2)
}

const waitMs = Number(arg('wait-ms', 60_000))
const width = Number(arg('width', 480))
const height = Number(arg('height', 360))
const screenshotPath = arg('screenshot', null)

const profile = mkdtempSync(join(tmpdir(), 'm82-chrome-'))
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-sandbox',
    '--disable-crash-reporter',
    '--disable-breakpad',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    `--window-size=${width},${height}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
)

const portFile = join(profile, 'DevToolsActivePort')
let debugPort = null
const deadline = Date.now() + 25_000
while (Date.now() < deadline) {
  try {
    const [first] = readFileSync(portFile, 'utf8').split('\n')
    if (first && /^\d+$/.test(first.trim())) {
      debugPort = Number(first.trim())
      break
    }
  } catch {
    // Not written yet.
  }
  await sleep(100)
}

let result = { url, error: 'Chrome did not report a DevTools port.' }
let connection = null
try {
  if (!debugPort) throw new Error(result.error)
  connection = await connectBrowser(debugPort)
  const page = await PageSession.create(connection)
  await page.setViewport(width, height)
  await page.navigate(url)
  try {
    await page.waitFor('window.__probe && window.__probe.done === true', {
      timeoutMs: waitMs,
      label: 'probe',
    })
  } catch {
    // Report whatever the page managed to record.
  }
  const probe = await page.evaluate('window.__probe ?? null')
  if (screenshotPath) {
    // Captured through CDP after the probe finished: a `--screenshot` run under a
    // virtual-time budget captures the canvas before the WebGL frame lands.
    const shot = await page.send('Page.captureScreenshot', { format: 'png' })
    mkdirSync(dirname(resolve(screenshotPath)), { recursive: true })
    writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'))
  }
  result = { url, probe, consoleErrors: page.consoleErrors, pageErrors: page.pageErrors }
  await page.close()
} catch (error) {
  result = {
    url,
    error: error instanceof Error ? error.message : String(error),
    consoleErrors: [],
    pageErrors: [],
  }
} finally {
  if (connection) await connection.close().catch(() => {})
  chrome.kill('SIGKILL')
}

mkdirSync(dirname(resolve(outPath)), { recursive: true })
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`)
console.log(JSON.stringify(result.probe ?? result, null, 2))
if (result.pageErrors?.length) console.error('pageErrors:', result.pageErrors.slice(0, 3))
if (existsSync(outPath)) console.error(`written: ${outPath}`)
