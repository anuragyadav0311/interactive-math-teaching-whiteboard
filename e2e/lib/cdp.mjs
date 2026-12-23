/**
 * A very small Chrome DevTools Protocol client.
 *
 * Deliberately dependency-free: this repository could not install Playwright on
 * the development volume (npm's rename step failed with EIO and left
 * `node_modules` incomplete), and the harness must run from a clean checkout
 * without a 300 MB browser download. Node 22 already ships `fetch` and
 * `WebSocket`, which is all CDP needs.
 *
 * Scope is intentionally narrow: browser-level sessions, page sessions, script
 * evaluation, input events, navigation and downloads. If the suite ever needs
 * more than that, that is the moment to revisit Playwright.
 */

const DEFAULT_TIMEOUT_MS = 30_000

export class CdpError extends Error {
  constructor(message, { method, code } = {}) {
    super(message)
    this.name = 'CdpError'
    this.method = method
    this.code = code
  }
}

export async function connectBrowser(debugPort) {
  const endpoint = `http://127.0.0.1:${debugPort}/json/version`
  const deadline = Date.now() + 20_000
  let version = null
  while (Date.now() < deadline) {
    try {
      const response = await fetch(endpoint)
      if (response.ok) {
        version = await response.json()
        break
      }
    } catch {
      // Browser is still starting.
    }
    await sleep(100)
  }
  if (!version?.webSocketDebuggerUrl) {
    throw new CdpError(`Chrome did not expose a CDP endpoint on port ${debugPort}.`)
  }
  return new BrowserConnection(version.webSocketDebuggerUrl, version.Browser)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

class BrowserConnection {
  constructor(url, product) {
    this.product = product
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Set()
    this.closed = false
    this.socket = new WebSocket(url)
    this.ready = new Promise((resolve, reject) => {
      this.socket.onopen = resolve
      this.socket.onerror = () => reject(new CdpError(`Cannot open CDP socket at ${url}.`))
    })
    this.socket.onmessage = (event) => this.#onMessage(event.data)
    this.socket.onclose = () => {
      this.closed = true
      for (const [, entry] of this.pending) {
        entry.reject(new CdpError('CDP socket closed.'))
      }
      this.pending.clear()
    }
  }

  #onMessage(raw) {
    let message
    try {
      message = JSON.parse(raw)
    } catch {
      return
    }
    if (message.id && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) {
        entry.reject(
          new CdpError(message.error.message ?? 'CDP command failed.', {
            method: entry.method,
            code: message.error.code,
          }),
        )
      } else {
        entry.resolve(message.result)
      }
      return
    }
    // A detached page session can no longer answer its commands. Retire only
    // that session's pending entries; other browser contexts are unaffected.
    const retiredSession = message.method === 'Target.detachedFromTarget'
      ? message.params?.sessionId
      : message.method === 'Inspector.targetCrashed' ? message.sessionId : undefined
    if (retiredSession) {
      for (const [id, entry] of this.pending) {
        if (entry.sessionId !== retiredSession) continue
        this.pending.delete(id)
        entry.reject(new CdpError('CDP page session retired.', { method: entry.method }))
      }
    }
    for (const listener of this.listeners) listener(message)
  }

  async send(method, params = {}, sessionId = undefined, timeoutMs = DEFAULT_TIMEOUT_MS) {
    // Nothing may be written before the socket is open; Chrome answers such a
    // frame by closing the connection, which looks like a mystery failure.
    await this.ready
    if (this.closed) throw new CdpError('CDP socket is closed.')
    const id = this.nextId++
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new CdpError(`Timed out calling ${method}.`, { method }))
      }, timeoutMs)
      this.pending.set(id, {
        method,
        sessionId,
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      this.socket.send(JSON.stringify(payload))
    })
  }

  on(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async close() {
    if (this.closed) return
    try {
      await this.send('Browser.close', {}, undefined, 5_000)
    } catch {
      // Already gone.
    }
    this.socket.close()
  }
}

/**
 * One isolated browser context with one page — the harness equivalent of a
 * separate participant (own cookies, own storage, own tab).
 */
export class PageSession {
  constructor(connection, { sessionId, targetId }) {
    this.connection = connection
    this.sessionId = sessionId
    this.targetId = targetId
    this.consoleErrors = []
    this.pageErrors = []
    this.unsubscribe = null
    this.navigation = null
  }

  send(method, params = {}, timeoutMs) {
    return this.connection.send(method, params, this.sessionId, timeoutMs)
  }

  static async create(connection) {
    const { browserContextId } = await connection.send('Target.createBrowserContext', {
      disposeOnDetach: false,
    })
    const { targetId } = await connection.send('Target.createTarget', {
      url: 'about:blank',
      browserContextId,
    })
    const { sessionId } = await connection.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    })
    const session = new PageSession(connection, { sessionId, targetId })
    session.browserContextId = browserContextId

    session.unsubscribe = connection.on((message) => {
      if (message.method === 'Target.detachedFromTarget' && message.params?.sessionId === sessionId) {
        session.unsubscribe?.()
        session.unsubscribe = null
        return
      }
      if (message.sessionId !== sessionId) return
      if (message.method === 'Runtime.exceptionThrown') {
        session.pageErrors.push(
          message.params?.exceptionDetails?.exception?.description ??
            message.params?.exceptionDetails?.text ??
            'unknown page error',
        )
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
        session.consoleErrors.push(
          message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '),
        )
      }
    })

    try {
      await session.send('Page.enable')
      await session.send('Page.setLifecycleEventsEnabled', { enabled: true })
      await session.send('Runtime.enable')
      await session.send('DOM.enable')
      return session
    } catch (error) {
      await session.close()
      throw error
    }
  }

  /** A navigation is complete only for its own main-frame loader. Ordinary
   * callers must not accept the app's real unsaved-work confirmation. Explicit
   * leave-anyway scenarios can opt in to that particular dialog, never others.
   * The existing 30s command and 15s load budgets remain unchanged.
   */
  async navigate(url, { allowBeforeUnload = false } = {}) {
    if (this.navigation) throw new CdpError('A navigation is already pending for this page.')
    const started = Date.now()
    let stage = 'command reply'
    let fail, markLoaded, expected, dialogTask, dialogError, loadTimer
    const aborted = new Promise((_, reject) => { fail = reject })
    const loaded = new Promise(resolve => { markLoaded = resolve })
    const loads = new Set()
    const commits = new Set()
    const key = (frame, loader) => JSON.stringify([frame, loader])
    const remember = (set, value) => {
      set.add(value)
      if (set.size > 64) set.delete(set.values().next().value)
    }
    const cancelled = new CdpError('CDP page session retired during navigation.', { method: 'Page.navigate' })
    this.navigation = { cancel: () => fail(cancelled) }
    // Subscribe before sending: a small cached document may emit load before
    // Chrome's navigate response. The loader ID comes from that response, not
    // from an arbitrary earlier load or a subframe.
    const off = this.connection.on(message => {
      if (message.method === 'Target.detachedFromTarget' && message.params?.sessionId === this.sessionId) {
        fail(cancelled)
        return
      }
      if (message.sessionId !== this.sessionId) return
      if (message.method === 'Inspector.targetCrashed') { fail(cancelled); return }
      if (message.method === 'Page.lifecycleEvent' && message.params?.name === 'load') {
        const candidate = key(message.params.frameId, message.params.loaderId)
        remember(loads, candidate)
        if (candidate === expected) markLoaded()
      } else if (message.method === 'Page.frameNavigated' && !message.params?.frame?.parentId) {
        const frame = message.params?.frame
        if (frame?.id && frame.loaderId) remember(commits, key(frame.id, frame.loaderId))
      } else if (message.method === 'Page.javascriptDialogOpening') {
        const type = ['beforeunload','alert','confirm','prompt'].includes(message.params?.type)
          ? message.params.type : 'unknown'
        const accept = allowBeforeUnload && type === 'beforeunload'
        // This context belongs to the test only. Declining an unexpected
        // dialog preserves the page/guard instead of silently losing work.
        // No dialog text, URL, or source content is included in diagnostics.
        if (dialogTask) {
          fail(new CdpError('Multiple dialogs during Page.navigate.', { method: 'Page.navigate' }))
          return
        }
        dialogTask = this.send('Page.handleJavaScriptDialog', { accept }, 5_000).then(
          () => {
            if (!accept) {
              dialogError = new CdpError(
                `Unexpected ${type} dialog during Page.navigate; declined navigation (check confirmed lesson and live readiness).`,
                { method: 'Page.navigate' },
              )
              fail(dialogError)
            }
          },
          () => {
            dialogError = new CdpError(
              `Could not settle ${type} dialog during Page.navigate.`, { method: 'Page.navigate' },
            )
            fail(dialogError)
          },
        )
      }
    })
    try {
      const result = await Promise.race([this.send('Page.navigate', { url }), aborted])
      // ErrorText can arrive as a successful protocol response. A declined
      // dialog can race that response, so first surface its scoped diagnostic.
      if (dialogTask) await Promise.race([dialogTask, aborted])
      if (dialogError) throw dialogError
      if (result?.errorText) {
        const errorCode = /^net::ERR_[A-Z0-9_]+$/.test(result.errorText) ? result.errorText : 'navigation error'
        throw new CdpError(`Page.navigate failed: ${errorCode}.`, { method: 'Page.navigate' })
      }
      if (!result?.frameId || result.isDownload) {
        throw new CdpError('Page.navigate did not return a page frame.', { method: 'Page.navigate' })
      }
      // CDP deliberately omits loaderId for same-document navigations. There
      // is no new load event to await; subsequent scenario readiness still
      // verifies the expected application page.
      if (!result.loaderId) return
      expected = key(result.frameId, result.loaderId)
      if (loads.has(expected)) return
      stage = 'matching loader load'
      const outcome = await Promise.race([
        loaded.then(() => 'loaded'), aborted,
        new Promise(resolve => { loadTimer = setTimeout(() => resolve('deadline'), 15_000) }),
      ])
      if (dialogTask) await Promise.race([dialogTask, aborted])
      if (dialogError) throw dialogError
      if (outcome === 'deadline') {
        // On a slow development server the committed document can still be
        // loading assets. Preserve the existing bounded handoff to the
        // scenario's required readiness checks, but never treat an old
        // document as that navigation. A frame-tree read resolves races
        // where the frame event did not reach this listener.
        if (!commits.has(expected)) {
          stage = 'committed loader proof'
          const tree = await Promise.race([this.send('Page.getFrameTree', {}, 5_000), aborted])
          const frame = tree?.frameTree?.frame
          if (!frame || key(frame.id, frame.loaderId) !== expected) {
            throw new CdpError('Page.navigate did not commit its expected loader.', { method: 'Page.navigate' })
          }
        }
        console.warn('CDP navigation committed but its own load event exceeded 15s; awaiting required scenario readiness.')
      }
    } catch (error) {
      const elapsed = Date.now() - started
      throw new CdpError(`${error.message} (navigation stage: ${stage}; elapsed ${elapsed}ms; received ${loads.size} loader load events; ${commits.size} main-frame commits)`,
        { method: 'Page.navigate', code: error.code })
    } finally {
      clearTimeout(loadTimer)
      off()
      this.navigation = null
    }
  }

  /** Evaluate an expression in the page and return its JSON value. */
  async evaluate(expression, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const result = await this.send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      },
      timeoutMs,
    )
    if (result.exceptionDetails) {
      const description =
        result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        'evaluation failed'
      throw new CdpError(description)
    }
    return result.result?.value
  }

  /**
   * Wait for a page readiness expression.
   *
   * The budget is patience, not a threshold: every caller still has to see its
   * condition become true, and a hung runner is still stopped by the suite's
   * own time budget. It was 20 s, which the M8.P6 full runs showed is under this
   * checkout's page-load latency once the suite is loading the machine: the
   * classroom page's first request arrived 9–16 s after its navigation (dev
   * server compiles on the external disk), so the board and peer-card waits
   * expired while the page was still loading, with no assertion failing.
   */
  async waitFor(expression, { timeoutMs = 60_000, intervalMs = 100, label } = {}) {
    const deadline = Date.now() + timeoutMs
    let last
    while (Date.now() < deadline) {
      try {
        last = await this.evaluate(expression)
        if (last) return last
      } catch (error) {
        last = error.message
      }
      await sleep(intervalMs)
    }
    throw new CdpError(`Timed out waiting for ${label ?? expression} (last: ${last})`)
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    })
  }

  /**
   * Route downloads for *this* context into `directory`.
   *
   * The browser-level default does not apply to an isolated browser context, and
   * the export downloads through a `blob:` link, so without this the file is
   * written nowhere the harness can see it.
   */
  async setDownloads(directory) {
    await this.connection.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: directory,
      browserContextId: this.browserContextId,
      eventsEnabled: true,
    })
  }

  async key(key, { modifiers = 0, code, windowsVirtualKeyCode } = {}) {
    const params = {
      type: 'keyDown',
      key,
      code: code ?? keyCodeName(key),
      windowsVirtualKeyCode: windowsVirtualKeyCode ?? virtualKey(key),
      modifiers,
    }
    await this.send('Input.dispatchKeyEvent', params)
    await this.send('Input.dispatchKeyEvent', { ...params, type: 'keyUp' })
  }

  async click(x, y) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
    })
  }

  async drag(from, to, steps = 8) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: from.x,
      y: from.y,
      button: 'left',
      clickCount: 1,
    })
    for (let index = 1; index <= steps; index += 1) {
      if (index === steps) {
        // Excalidraw 0.18.1 wraps pointermove in throttleRAF() without
        // trailing: true: the scheduled rAF closes over the first queued
        // event's args and clears lastArgs when it fires, dropping any later
        // move that arrived in the same frame. Draining pending frames before
        // the final move guarantees the target coordinates are delivered.
        await this.evaluate(
          'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
        )
      }
      const x = from.x + ((to.x - from.x) * index) / steps
      const y = from.y + ((to.y - from.y) * index) / steps
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x,
        y,
        button: 'left',
        buttons: 1,
      })
    }
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: to.x,
      y: to.y,
      button: 'left',
      clickCount: 1,
    })
  }

  /**
   * Scroll at a point. Negative `deltaY` scrolls up, which is the direction a
   * wheel-driven zoom-in listens for.
   */
  async wheel(x, y, deltaY, { deltaX = 0, modifiers = 0 } = {}) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX,
      deltaY,
      modifiers,
    })
  }

  async close() {
    this.navigation?.cancel()
    this.unsubscribe?.()
    this.unsubscribe = null
    try {
      await this.connection.send('Target.disposeBrowserContext', {
        browserContextId: this.browserContextId,
      })
    } catch {
      // Context already gone.
    }
  }
}

function keyCodeName(key) {
  if (key.length === 1) return `Key${key.toUpperCase()}`
  return key
}

function virtualKey(key) {
  const map = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27 }
  if (map[key]) return map[key]
  if (key.length === 1) return key.toUpperCase().charCodeAt(0)
  return 0
}

export const MODIFIER = { alt: 1, ctrl: 2, meta: 4, shift: 8 }
