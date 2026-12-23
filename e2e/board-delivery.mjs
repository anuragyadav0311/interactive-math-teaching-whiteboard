/** Board reliability on a disposable FastAPI classroom with actual socket loss. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

const viewport = { width: 1440, height: 900 }
const password = 'BoardDeliveryFixture!2026'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Read only this disposable classroom and owner; never read unrelated values.
async function draftRows(page, owner, room) {
  return page.evaluate(([ownerId, code]) => {
    const prefix = 'inkplot:recovery:v1:' + encodeURIComponent(ownerId) + ':' + encodeURIComponent(code)
    return Object.keys(localStorage).filter(key => key === prefix || key.startsWith(prefix + ':'))
      .map(key => JSON.parse(localStorage.getItem(key)))
  }, [owner.user.id, room.room_code])
}

function eventOf(raw) {
  try { return typeof raw === 'string' ? JSON.parse(raw) : null } catch { return null }
}

async function until(read, label, timeout = 15_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = await read()
    if (result) return result
    await sleep(70)
  }
  throw new Error('Could not verify ' + label)
}

async function createRoom(stack, owner, peer, label) {
  const token = owner.access_token
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token, body: { name: 'Board delivery: ' + label, subject: 'Mathematics' },
  })
  const invitation = await apiRequest(stack.apiUrl, 'POST', '/rooms/' + room.id + '/invitations', { token, body: {} })
  await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: peer.access_token, body: { token: invitation.token } })
  await apiRequest(stack.apiUrl, 'POST', '/rooms/' + room.id + '/members/' + peer.user.id + '/admit', { token, body: {} })
  return room
}

async function start(page, stack, room, account) {
  await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), account.access_token)
  await page.goto(stack.webUrl + '/classroom/' + room.room_code)
  await page.getByText('Live', { exact: true }).waitFor()
  await page.locator('canvas.excalidraw__canvas.interactive').waitFor()
}

async function drag(page, from, to, steps = 12) {
  const hit = await page.evaluate(({ x, y }) =>
    document.elementFromPoint(x, y)?.matches('canvas.excalidraw__canvas.interactive'), from)
  assert.ok(hit, 'pointer input hits the real board canvas')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps })
  await page.mouse.up()
}

async function pen(page) {
  await page.locator('label:has([data-testid="toolbar-freedraw"]):visible').first().click()
  await page.locator('.whiteboard[data-active-tool="pen"]').waitFor()
}

async function observeDelivery(page, stack, mode) {
  const transmitted = []
  const replies = []
  const observed = { sent: transmitted, replies, firstLost: null, connectionCount: 0, reconnectedSnapshot: false,
    disconnect: null, releaseJoin: null }
  let joinHold = mode !== 'timer'
  let heldJoinFrames = null
  const fixtureHost = new URL(stack.apiUrl).host
  await page.routeWebSocket(url => url.host === fixtureHost && url.pathname.startsWith('/ws/rooms/'), ws => {
    const connection = ++observed.connectionCount
    const server = ws.connectToServer()
    ws.onMessage(raw => {
      const message = eventOf(raw)
      if (message?.type === 'BOARD_UPDATE') transmitted.push({ payload: message.payload, connection })
      server.send(raw)
    })
    server.onMessage(raw => {
      const message = eventOf(raw)
      if (message?.type === 'ERROR' || message?.type === 'BOARD_ACK') replies.push({ message, connection })
      if (connection > 1 && joinHold && (heldJoinFrames || message?.payload?.joinReady)) {
        // Delay, but never fabricate, the rejoin receipt and subsequent server frames.
        // Let React observe the actual unsettled snapshot before it becomes ready.
        if (!heldJoinFrames) {
          const frames = []
          heldJoinFrames = frames
          observed.releaseJoin = () => {
            joinHold = false
            heldJoinFrames = null
            for (const frame of frames) ws.send(frame)
          }
        }
        heldJoinFrames.push(raw)
        return
      }
      if (message?.type === 'BOARD_SNAPSHOT' && connection > 1) observed.reconnectedSnapshot = true
      if (!observed.firstLost && message?.type === 'BOARD_ACK' && message.payload.mode === 'merge' &&
          message.payload.applied && message.payload.elements?.some(item => item.type === 'freedraw' && !item.isDeleted)) {
        // The server and peer still accepted a normal drawing. Only the
        // first acknowledgement for this disposable client is lost.
        observed.firstLost = { payload: message.payload, connection }
        if (mode !== 'timer') observed.disconnect = () => ws.close({ code: 1012, reason: 'Test connection interrupted' })
        return
      }
      ws.send(raw)
    })
  })
  return observed
}

async function waitLesson(page, stack, room, owner, predicate, label) {
  return until(async () => {
    const result = await page.request.get(stack.apiUrl + '/rooms/' + room.id + '/lesson', {
      headers: { Authorization: 'Bearer ' + owner.access_token },
    })
    if (!result.ok()) return false
    return predicate(await result.json())
  }, label)
}

async function verify({ stack, browser, owner, peer, mode }) {
  const room = await createRoom(stack, owner, peer, mode)
  const writer = await browser.newPage({ viewport })
  const observer = await browser.newPage({ viewport })
  const errors = []
  const peerBoards = []
  for (const page of [writer, observer]) page.on('pageerror', error => errors.push(error.message))
  observer.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    const message = eventOf(payload)
    if (message?.type === 'BOARD_UPDATE' || message?.type === 'BOARD_SNAPSHOT') peerBoards.push(message.payload.elements)
  }))
  let allowWrite
  const writeBarrier = new Promise(resolve => { allowWrite = resolve })
  try {
    const delivery = await observeDelivery(writer, stack, mode)
    let sawWrite = false
    if (mode !== 'timer') {
      const fixtureHost = new URL(stack.apiUrl).host
      await writer.route(url => url.host === fixtureHost && url.pathname.endsWith('/lesson'), async route => {
        if (route.request().method() === 'PUT') {
          sawWrite = true
          await writeBarrier
        }
        await route.continue()
      })
    }
    const initialRead = writer.waitForResponse(r => new URL(r.url()).pathname.endsWith('/lesson') && r.request().method() === 'GET')
    await Promise.all([start(writer, stack, room, owner), start(observer, stack, room, peer), initialRead])
    await pen(writer)
    let captured
    const partial = mode === 'reconnect-partial'
    if (partial) {
      const penHit = await writer.evaluate(() => document.elementFromPoint(620,405)?.matches('canvas.excalidraw__canvas.interactive'))
      assert.ok(penHit, 'held pen starts on the real board')
      await writer.mouse.move(620,405); await writer.mouse.down(); await writer.mouse.move(665,416,{steps:4})
    } else {
      await drag(writer, { x: 620, y: 405 }, { x: 802, y: 446 })
    }
    const firstLost = await until(() => delivery.firstLost, 'server accepted the first pen update and only its ack was lost')
    const id = firstLost.payload.elements.find(element => element.type === 'freedraw' && !element.isDeleted).id
    if (mode !== 'timer') {
      await delivery.disconnect()
      await until(() => delivery.releaseJoin, 'the actual rejoin receipt is awaiting delivery')
      captured = await until(async () => (await draftRows(writer,owner,room)).find(d =>
        d.writer && d.recordId && d.scene.elements.some(e => e.id === id && e.points?.length > 1)), 'the interrupted writer retained a private stroke')
      assert.equal(captured.ownerId, owner.user.id)
      assert.equal(captured.roomCode, room.room_code)
      assert.equal(captured.baseRevision, 0)
      if (partial) {
        await writer.mouse.move(802,446,{steps:10}); await writer.mouse.up()
      }
      delivery.releaseJoin()
      await writer.getByRole('dialog', { name: 'Compare private recovery draft' }).waitFor()
      await until(() => sawWrite, 'a genuine lesson write is ready after the private comparison opens')
      allowWrite()
    }
    const operationId = firstLost.payload.operationId
    const frames = () => delivery.sent.filter(frame => frame.payload.operationId === operationId)
    await until(() => peerBoards.some(board => board?.some(element => element.id === id && !element.isDeleted)),
      'true peer received live ink before retransmission')

    if (mode === 'timer') {
      assert.equal(frames().length, 1, 'the initial acknowledgement is still outstanding when pressing Eraser')
      await writer.keyboard.press('e')
      await writer.locator('.whiteboard[data-active-tool="eraser"]').waitFor()
      await drag(writer, { x: 710, y: 380 }, { x: 710, y: 480 }, 10)
      // Only the acknowledged initial operation may precede the queued erasure.
      await until(() => delivery.sent.find(frame => frame.payload.elements.some(element => element.id === id && element.isDeleted)),
        'the erasure leaves the original pending queue')
    }

    const second = await until(() => frames()[1], 'the original operation is retransmitted')
    const result = await until(() => delivery.replies.find(({ message, connection }) =>
      connection === second.connection && message.payload.operationId === operationId &&
      (message.type === 'ERROR' || message.payload.duplicate)), 'the actual server answers the replay')
    assert.equal(result.message.type, 'BOARD_ACK',
      'the server must acknowledge the same operation, not reject it: ' + (result.message.payload.code ?? ''))
    assert.equal(result.message.payload.duplicate, true)
    assert.equal(result.message.payload.applied, true)
    assert.deepEqual(second.payload, frames()[0].payload, 'every field in the original drawing replay is preserved')
    if (mode !== 'timer') {
      assert.ok(second.connection > firstLost.connection && delivery.reconnectedSnapshot,
        'the exact retry is after a real new socket and snapshot')
    } else {
      assert.equal(second.connection, firstLost.connection)
    }

    if (mode === 'timer') {
      const erase = await until(() => delivery.sent.find(frame => frame.payload.elements.some(element => element.id === id && element.isDeleted)),
        'queued erasure sent')
      assert.notEqual(erase.payload.operationId, operationId)
      assert.ok(erase.payload.changedElementIds.includes(id))
      await until(() => peerBoards.some(board => board?.some(element => element.id === id && element.isDeleted)),
        'actual peer sees the authoritative erasure, not stale ink')
      await waitLesson(writer, stack, room, owner, data => data.elements.some(element => element.id === id && element.isDeleted),
        'the lesson contains the confirmed erasure')
      console.log('PASS one missing live drawing ack retries the same operation and drains the queued erasure to peer and storage')
    } else {
      await writer.getByText('Live', { exact: true }).waitFor()
      // The lost ACK may describe the middle of this gesture. Check the
      // longest actual stroke that left the writer (resending an earlier
      // operation cannot shorten it) against both true peer and durable data.
      const points = el => JSON.stringify(el?.points)
      const storedStroke = await waitLesson(writer, stack, room, owner, data => {
        const sent = delivery.sent.flatMap(f => f.payload.elements).filter(el => el.id === id && !el.isDeleted)
        const longest = sent.reduce((a,b) => a.points.length >= b.points.length ? a : b)
        const latestPeer = peerBoards.flatMap(board => board ?? []).findLast(el => el.id === id)
        const stored = data.elements.find(el => el.id === id)
        return longest.points.length > 1 && stored && !stored.isDeleted && latestPeer && !latestPeer.isDeleted &&
          data.revision > captured.baseRevision && points(latestPeer) === points(longest) && points(stored) === points(longest) && stored
      }, 'completed stroke matches the writer, peer, and durable lesson')
      const review = writer.getByRole('dialog', { name: 'Compare private recovery draft' })
      const original = captured.scene.elements.find(e => e.id === id)
      if (partial) {
        assert.ok(original.points.length < storedStroke.points.length, 'the retained record is genuinely a different partial gesture')
        assert.deepEqual(storedStroke.points.slice(0,original.points.length), original.points)
        await review.waitFor()
        await review.getByText('Board objects: 1 → 1 (1 changed)', { exact: true }).waitFor()
        await review.getByRole('button',{name:'Keep saved',exact:true}).click()
        assert.deepEqual((await draftRows(writer,owner,room)).find(d=>d.recordId===captured.recordId),captured,
          'explicit Keep saved closes the comparison but preserves the precise private record')
      } else {
        // Transport clocks are not editable lesson contents (see lessonIdentity.nativeIdentity).
        const content = element => Object.fromEntries(Object.entries(element)
          .filter(([field]) => !['version', 'versionNonce', 'updated'].includes(field)))
        assert.deepEqual(content(original), content(storedStroke), 'this private gesture was already complete')
        await until(async () => !(await draftRows(writer,owner,room)).some(d=>d.recordId===captured.recordId),
          'only the exact complete same-writer record retires on its durable receipt')
      }
      await review.waitFor({ state: 'hidden' })
      await pen(writer)
      await drag(writer, { x: 610, y: 530 }, { x: 800, y: 570 })
      await until(() => peerBoards.some(board => board?.filter(element => element.type === 'freedraw' && !element.isDeleted).length === 2),
        'the connected peer has the original ink and a subsequent new stroke')
      await waitLesson(writer, stack, room, owner,
        data => data.elements.filter(element => element.type === 'freedraw' && !element.isDeleted).length === 2,
        'both real strokes are saved after reconnect')
      assert.equal(await writer.getByText('Another participant edited the same drawing.', { exact: false }).count(), 0)
      if (partial) assert.deepEqual((await draftRows(writer,owner,room)).find(d=>d.recordId===captured.recordId),captured,
        'a subsequent real save must not discard the separately retained private copy')
      console.log('PASS',mode, 'retained '+original.points.length+' points / saved '+storedStroke.points.length+
        '; duplicate ack, peer readback, correct comparison choice and subsequent durable ink')
    }
    assert.deepEqual(errors, [])
  } finally { allowWrite(); await Promise.all([writer.close(), observer.close()]) }
}

export async function runDrawingDelivery({ stack, browser }) {
  const account = (name, email) => apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name, email, password },
  })
  const [owner, peer] = await Promise.all([
    account('Drawing fixture writer', 'drawing-delivery-writer@example.com'),
    account('Drawing fixture observer', 'drawing-delivery-observer@example.com'),
  ])
  for (const mode of ['reconnect-complete', 'reconnect-partial', 'timer']) await verify({ stack, browser, owner, peer, mode })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
  let browser
  try {
    await stack.start({ frontendMode: 'fastapi' })
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome',
      headless: true, args: ['--disable-dev-shm-usage'],
    })
    await runDrawingDelivery({ stack, browser })
  } finally { await browser?.close(); await stack.stop() }
}
