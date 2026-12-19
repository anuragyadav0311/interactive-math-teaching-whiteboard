/**
 * The stack the browser suite runs against: its own backend, its own frontend,
 * its own database, its own browser.
 *
 * Nothing here depends on a server the developer already had running, on a
 * database that already exists, or on a browser profile from a previous run.
 * Everything is created under one run directory and torn down afterwards, which
 * is what makes the suite reproducible from a clean checkout.
 */

import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { connectBrowser } from './cdp.mjs'

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..')
export const FRONTEND_DIR = join(REPO_ROOT, 'frontend')
export const BACKEND_DIR = join(REPO_ROOT, 'backend')

/** A throwaway directory for this run: database, browser profile, downloads. */
export function createRunDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'whiteboard-e2e-'))
  mkdirSync(join(directory, 'downloads'), { recursive: true })
  mkdirSync(join(directory, 'chrome'), { recursive: true })
  return directory
}

export function removeRunDirectory(directory) {
  try {
    rmSync(directory, { recursive: true, force: true })
  } catch {
    // Best effort: a locked profile file must not fail a green run.
  }
}

/** Ask the OS for a free port, then hand it straight back. */
async function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolvePort(port))
    })
  })
}

function spawnLogged(command, args, options) {
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    env: { ...process.env, ...options.env },
  })
  const log = []
  const collect = (chunk) => {
    log.push(chunk.toString())
    if (log.length > 400) log.shift()
  }
  child.on('error', (error) => collect(String(error)))
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  child.tail = () => log.join('')
  return child
}

async function waitForHttp(url, { timeoutMs = 60_000, label = url, signal } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastError = ''
  while (Date.now() < deadline && !signal?.aborted) {
    try {
      const response = await fetch(url, { signal })
      if (response.ok) return
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = error.message
    }
    await sleep(150)
  }
  throw new Error(`${label} did not become ready (${lastError}).`)
}

export class Stack {
  constructor() {
    this.children = []
    this.runDir = null
    this.browser = null
    this.apiUrl = null
    this.webUrl = null
    this.teacher = null
    this.student = null
    this.stopping = null
    this.closing = false
    this.closeController = new AbortController()
  }

  async start(options = {}) {
    try {
      return await this.startServices(options)
    } catch (error) {
      await this.stop()
      throw error
    }
  }

  launch(name, command, args, options) {
    if (this.closing) throw new Error('The test stack is closing.')
    const child = spawnLogged(command, args, options)
    this.children.push({ name, child })
    return child
  }

  backendEnv() {
    return {
      DATABASE_URL: this.databaseUrl,
      JWT_SECRET_KEY: this.jwtSecret,
      CORS_ORIGINS: this.webUrl,
      APP_ENV: this.distDir ? 'production' : 'development',
      INKPLOT_SKIP_LOCAL_ENV: '1',
      INKPLOT_FRONTEND_DIST: this.distDir ?? '',
      EMAIL_DELIVERY_MODE: this.distDir ? 'disabled' : 'console',
      APP_PUBLIC_BASE_URL: this.distDir ? 'https://inkplot-test.invalid' : this.webUrl,
      ...(this.distDir ? { DB_AUTO_MIGRATE: '1', ENABLE_API_DOCS: '0' } : {}),
    }
  }

  async startServices({ frontendMode = 'dev' } = {}) {
    this.runDir = createRunDirectory()
    const apiPort = await freePort()
    const webPort = frontendMode === 'fastapi' ? apiPort : await freePort()
    const viteBin = join(FRONTEND_DIR, 'node_modules', 'vite', 'bin', 'vite.js')
    this.apiUrl = `http://127.0.0.1:${apiPort}`
    this.webUrl = `http://127.0.0.1:${webPort}`
    this.databaseUrl = `sqlite:///${join(this.runDir, 'e2e.db')}`
    // Held for the whole run so a backend restart does not invalidate the
    // tokens the browser contexts already hold.
    this.jwtSecret = randomSecret()

    if (frontendMode === 'fastapi') {
      this.distDir = join(this.runDir, 'dist')
      const build = this.launch('production build', process.execPath,
        [viteBin, 'build', '--outDir', this.distDir],
        { cwd: FRONTEND_DIR, env: { VITE_API_URL: '', VITE_CSP: '0' } })
      await waitForSuccess(build)
    }
    this.launch('backend', this.#python(),
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(apiPort), '--log-level', 'warning'],
      { cwd: BACKEND_DIR, env: this.backendEnv() })
    await waitForHttp(`${this.apiUrl}/health`, { label: 'backend', signal: this.closeController.signal })
    if (frontendMode === 'fastapi') {
      await waitForHttp(this.webUrl, { label: 'FastAPI-served bundle', signal: this.closeController.signal })
      return this
    }

    // Vite is launched through Node directly, not `npm exec`. npm would sit
    // between the harness and the server: killing npm leaves vite orphaned, and
    // an orphan holding the inherited stdio pipe keeps this process alive after
    // the suite has finished — which looks exactly like a hang.
    const viteArgs = ['--host', '127.0.0.1', '--port', String(webPort), '--strictPort']
    let serveLabel = 'frontend dev server'
    if (frontendMode === 'preview') {
      // Performance numbers must come from the production bundle, not from
      // React's development build and unbundled modules. Rebuild here with this
      // run's API URL baked in (M8.U6: reproducible rendering benchmarks).
      const distDir = join(this.runDir, 'dist')
      const build = this.launch(
        'preview build', process.execPath,
        [viteBin, 'build', '--outDir', distDir],
        { cwd: FRONTEND_DIR, env: { VITE_API_URL: this.apiUrl } },
      )
      await waitForSuccess(build)
      viteArgs.unshift('preview', '--outDir', distDir)
      // The command lock also applies to `preview` while the user's own dev
      // server runs; same isolation argument as the dev path below.
      viteArgs.push('--bypass-lock')
      serveLabel = 'frontend preview server'
    } else {
      viteArgs.unshift('dev')
      // Vite 8 refuses to start a second dev server for the same project
      // while another one runs (its command lock). This stack is isolated
      // by construction — its own port, backend and database — so the lock
      // protects nothing here and would make the suite fail whenever a
      // developer's own preview is running. (M8.U6)
      viteArgs.push('--bypass-lock')
    }
    this.launch(
      'frontend', process.execPath,
      [viteBin, ...viteArgs],
      {
        cwd: FRONTEND_DIR,
        env: { VITE_API_URL: this.apiUrl },
      },
    )
    await waitForHttp(this.webUrl, { label: serveLabel, signal: this.closeController.signal })

    return this
  }

  #python() {
    const venv = join(BACKEND_DIR, '.venv', 'bin', 'python')
    return existsSync(venv) ? venv : 'python3'
  }

  async launchBrowser() {
    const profileDir = join(this.runDir, 'chrome')
    let chrome
    try { chrome = this.launch(
      'chrome', chromeBinary(),
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        // Headless Chrome dies at startup under the platform sandbox on this
        // machine, and CI runs as root where the sandbox refuses to start
        // altogether. A throwaway profile against a throwaway database has
        // nothing to isolate from.
        '--no-sandbox',
        '--disable-crash-reporter',
        '--disable-breakpad',
        // WebGL through SwiftShader. `--disable-gpu` alone leaves a headless
        // browser with no WebGL context at all, so a 3D card would report itself
        // unavailable and every 3D check would pass vacuously.
        '--disable-gpu',
        '--enable-unsafe-swiftshader',
        '--use-angle=swiftshader',
        '--disable-dev-shm-usage',
        '--hide-scrollbars',
        '--window-size=1440,900',
        'about:blank',
      ],
      { cwd: REPO_ROOT },
    ) } catch (error) {
      await this.stop()
      throw error
    }

    const portFile = join(profileDir, 'DevToolsActivePort')
    const deadline = Date.now() + 30_000
    let debugPort = null
    while (Date.now() < deadline && !this.closing && chrome.pid && chrome.exitCode === null && !chrome.signalCode) {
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
    if (!debugPort) {
      await this.stop()
      throw new Error('Chrome did not report a DevTools port.')
    }

    try {
      this.browser = await connectBrowser(debugPort)
      this.debugPort = debugPort
      await this.browser.send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: join(this.runDir, 'downloads'),
        eventsEnabled: true,
      })
    } catch (error) {
      await this.stop()
      throw error
    }
    return this.browser
  }

  /** Restart only the backend, against the same database file. */
  async restartBackend() {
    const entry = this.children.findLast((item) => item.name === 'backend')
    if (!entry) throw new Error('backend is not running')
    await stopChild(entry.child)
    const apiPort = new URL(this.apiUrl).port
    this.launch('backend', this.#python(),
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', apiPort, '--log-level', 'warning'],
      { cwd: BACKEND_DIR, env: this.backendEnv() })
    await waitForHttp(`${this.apiUrl}/health`, { label: 'restarted backend', signal: this.closeController.signal })
  }

  /**
   * The verification link the backend printed for ``email``.
   *
   * Development email delivery writes the message to stdout, which this class
   * already captures per child. Reading it here keeps the secret out of the
   * browser entirely: the test drives the real flow (request a link, then open
   * it) without an API that could hand tokens to anyone who asks.
   */
  async waitForVerificationLink(email, { timeoutMs = 15_000 } = {}) {
    const entry = this.children.findLast((item) => item.name === 'backend')
    if (!entry) throw new Error('backend is not running')
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const text = entry.child.tail?.() ?? ''
      const blocks = text.split('=== EMAIL (console delivery')
      for (const block of blocks.reverse()) {
        if (!block.includes(`to:   ${email}`)) continue
        const match = block.match(/link: (\S+)/)
        if (match) return match[1].trim()
      }
      await sleep(100)
    }
    throw new Error(`no verification link was printed for ${email}`)
  }

  stop() {
    if (this.stopping) return this.stopping
    this.closing = true
    this.closeController.abort()
    this.stopping = (async () => {
      await Promise.all([...this.children].reverse().map(entry => stopChild(entry.child)))
      if (this.browser) await this.browser.close().catch(() => {})
      if (this.runDir) removeRunDirectory(this.runDir)
    })()
    return this.stopping
  }
}

async function waitForSuccess(child) {
  const [code] = await new Promise((resolveExit, reject) => {
    child.once('error', reject)
    child.once('close', (...result) => resolveExit(result))
  })
  if (code !== 0) throw new Error('Frontend build failed.')
}

async function stopChild(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise(resolveExit => child.once('exit', resolveExit))
  const signal = (kind) => {
    try {
      // Negative PID only for the new POSIX process group created by launch().
      if (process.platform === 'win32') child.kill(kind)
      else process.kill(-child.pid, kind)
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  signal('SIGTERM')
  if ((await Promise.race([exited, sleep(3_000, 'timeout', { ref: false })])) === 'timeout') {
    signal('SIGKILL')
    await Promise.race([exited, sleep(1_000, undefined, { ref: false })])
  }
}

function randomSecret() {
  return randomBytes(48).toString('hex')
}

function chromeBinary() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) {
    throw new Error(
      'No Chrome/Chromium found. Set CHROME_PATH to a Chrome or Chromium binary.',
    )
  }
  return found
}

/** JSON HTTP helper for the API-driven setup steps. */
export async function apiRequest(baseUrl, method, path, { token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  if (!response.ok) {
    // Keep credentials in fixture bodies, URLs or validation replies out of CI.
    throw new Error(`Fixture API ${method} request returned HTTP ${response.status}.`)
  }
  return json
}

export { sleep }
