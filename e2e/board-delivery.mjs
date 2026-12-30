/** Board reliability on a disposable FastAPI classroom with actual socket loss. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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

// Test-only metadata for a failing, disposable partial-drawing fixture. This
// wrapper observes only this synthetic writer/room's already occurring storage
// calls; never modify their outcome or read/retain unrelated records.
function installPartialRecoveryDiagnostic({ ownerId, roomCode }) {
  const prefix = 'inkplot:recovery:v1:' + encodeURIComponent(ownerId) + ':' + encodeURIComponent(roomCode)
  const events = []
  Object.defineProperty(window, '__inkplotPartialRecoveryDiagnostic', { value: events })
  const matches = (storage, key) => storage === window.localStorage && typeof key === 'string' &&
    (key === prefix || key.startsWith(prefix + ':'))
  const shape = raw => {
    try {
      const row = JSON.parse(raw)
      return { ownerMatches: row.ownerId === ownerId, roomMatches: row.roomCode === roomCode,
        writer: !!row.writer, recordId: row.recordId, baseRevision: row.baseRevision,
        elements: (row.scene?.elements ?? []).filter(e => e.type === 'freedraw').slice(0,32)
          .map(e => ({ id: e.id, points: e.points?.length ?? null, version: e.version, isDeleted: !!e.isDeleted })) }
    } catch { return null }
  }
  const record = (kind, raw) => {
    if (events.length === 48) events.shift()
    events.push({ kind, monotonicMs: performance.now(), shape: shape(raw) })
  }
  const actualSet = Storage.prototype.setItem
  const actualRemove = Storage.prototype.removeItem
  const actualGet = Storage.prototype.getItem
  Storage.prototype.setItem = function(key, value) {
    const result = actualSet.call(this, key, value)
    try { if (matches(this, key)) record('set', value) } catch { /* diagnostics only */ }
    return result
  }
  Storage.prototype.removeItem = function(key) {
    let previous, matched = false
    try { if ((matched = matches(this, key))) previous = actualGet.call(this, key) } catch { /* diagnostics only */ }
    const result = actualRemove.call(this, key)
    try { if (matched) record('remove', previous) } catch { /* diagnostics only */ }
    return result
  }
}

const syntheticIdDigest = value => typeof value === 'string' ? createHash('sha256').update(value).digest('hex') : null
function partialInkMetadata(elements, pointsAreCounts = false) {
  return (Array.isArray(elements) ? elements : []).filter(e => e &&
    (pointsAreCounts || e.type === 'freedraw')).slice(0,32).map(e => ({
    idDigest: syntheticIdDigest(e.id),
    points: pointsAreCounts ? (Number.isSafeInteger(e.points) ? e.points : null) : Array.isArray(e.points) ? e.points.length : null,
    version: Number.isSafeInteger(e.version) ? e.version : null, deleted: !!e.isDeleted
  }))
}
function partialRowMetadata(row, owner, room, projected = false) {
  if (!row) return null
  return { ownerMatches: projected ? row.ownerMatches === true : row.ownerId === owner.user.id,
    roomMatches: projected ? row.roomMatches === true : row.roomCode === room.room_code,
    writer: !!row.writer, recordDigest: syntheticIdDigest(row.recordId),
    baseRevision: Number.isSafeInteger(row.baseRevision) ? row.baseRevision : null,
    elements: partialInkMetadata(projected ? row.elements : row.scene?.elements, projected) }
}
async function partialRecoveryFailureEvidence({writer,delivery,owner,room,stack,peerBoards}) {
  // A diagnostic can never replace the original test failure or retain a raw
  // scene, account ID, invitation, credential or other localStorage entry.
  const bounded = async read => {
    let timer
    try {
      return await Promise.race([read(),new Promise(resolve => {timer=setTimeout(()=>resolve(null),2500)})])
    } catch { return null } finally { clearTimeout(timer) }
  }
  const rows = await bounded(async () => (await draftRows(writer,owner,room)).slice(0,16)
    .map(row=>partialRowMetadata(row,owner,room)))
  const browser = await bounded(() => writer.evaluate(() => ({
    events: window.__inkplotPartialRecoveryDiagnostic ?? [],
    status: document.body.innerText.split('\n').map(line => line.trim()).filter(line => ['Not saved yet','Unsaved changes','Saving…','Saved',
      'Save conflict','Live','Reconnecting…','Compare your private draft','A newer saved copy exists'].includes(line))
  })))
  const durable = await bounded(async () => {
    const response = await writer.request.get(stack.apiUrl + '/rooms/' + room.id + '/lesson', {
      headers: { Authorization: 'Bearer ' + owner.access_token }, timeout: 2000
    })
    if (!response.ok()) return { status: response.status() }
    const data = await response.json()
    return { status: response.status(), revision: data.revision, elements: partialInkMetadata(data.elements) }
  })
  return { firstLost: delivery.firstLost ? { connection: delivery.firstLost.connection,
      elements: partialInkMetadata(delivery.firstLost.payload.elements) } : null,
    sent: delivery.sent.slice(0,32).map(frame=>({ connection: frame.connection, elements: partialInkMetadata(frame.payload.elements) })),
    lastPeer: peerBoards.slice(-3).map(board=>partialInkMetadata(board)),
    heldJoinReceipt: (() => {
      const received = delivery.trace.findLast(event => event.kind === 'join-ready-received' && event.connection > 1)
      return !!received && !delivery.trace.some(event => event.kind === 'join-ready-forwarded' &&
        event.connection === received.connection && event.sequence > received.sequence)
    })(),
    realJoinTrace: delivery.trace.filter(e => /join-ready|snapshot|close/.test(e.kind)),
    scopedDrafts: rows,
    scopedStorageEvents: browser?.events?.slice(-48).map(e=>({kind:e.kind,monotonicMs:e.monotonicMs,
      shape:partialRowMetadata(e.shape,owner,room,true)})) ?? null,
    visibleStatus: browser?.status ?? null, authorizedDurable: durable }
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

async function observeDelivery(page, stack, mode, auditMetadata = false, forceOlderWrite = false) {
  const transmitted = []
  const replies = []
  const trace = []
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const record = (kind, connection, message, detail = {}) => {
    const p = message?.payload
    const event = { sequence: trace.length + 1, monotonicMs: Math.round(performance.now() * 1000) / 1000,
      kind, connection, ...detail, ...(p?.operationId ? { operation: hash(p.operationId), payloadDigest: hash(p) } : {}),
      ...(message?.type === 'BOARD_ACK' ? { duplicate: !!p.duplicate, applied: !!p.applied } : {}),
      ...(auditMetadata && p ? { boardRevision:Number.isSafeInteger(p.version)?p.version:Number.isSafeInteger(p.revision)?p.revision:null,
        epoch:syntheticIdDigest(p.epoch), lease:syntheticIdDigest(p.annotationLease??p.joinReady?.lease),
        recoveryRevisions:p.recovery?.revisions??p.joinReady?.recovery?.revisions??null,
        ink:partialInkMetadata(p.elements) } : {}) }
    trace.push(event)
    return event
  }
  const observed = { sent: transmitted, replies, trace, record, firstLost: null, connectionCount: 0, reconnectedSnapshots: new Set(),
    disconnect: null, releaseJoin: null, disconnectUnready: null, releaseTimerAck: null }
  let timerAckReleased = false
  let joinHold = mode !== 'timer'
  let heldJoinFrames = null
  const fixtureHost = new URL(stack.apiUrl).host
  await page.routeWebSocket(url => url.host === fixtureHost && url.pathname.startsWith('/ws/rooms/'), ws => {
    const connection = ++observed.connectionCount
    // Another physical close before ready invalidates that socket's held
    // frames; they must never be delivered to the next client generation.
    if (heldJoinFrames) {
      heldJoinFrames = null
      observed.releaseJoin = null
      observed.disconnectUnready = null
    }
    const server = ws.connectToServer()
    record('socket-open', connection)
    const forward = raw => {
      const message = eventOf(raw)
      if (message?.type === 'BOARD_SNAPSHOT') {
        record('snapshot-forwarded', connection, message)
        if (connection > 1) observed.reconnectedSnapshots.add(connection)
      }
      if (message?.payload?.joinReady) record('join-ready-forwarded', connection, message)
      if (message?.type === 'BOARD_ACK') record('ack-forwarded', connection, message)
      ws.send(raw)
    }
    ws.onMessage(raw => {
      const message = eventOf(raw)
      if (message?.type === 'BOARD_UPDATE') transmitted.push({ payload: message.payload, connection,
        event: record('update-sent', connection, message) })
      server.send(raw)
    })
    server.onMessage(raw => {
      const message = eventOf(raw)
      if (message?.type === 'BOARD_SNAPSHOT') record('snapshot-received', connection, message)
      if (message?.payload?.joinReady) record('join-ready-received', connection, message)
      if (message?.type === 'ERROR' || message?.type === 'BOARD_ACK') replies.push({ message, connection,
        event: record(message.type === 'BOARD_ACK' ? 'ack-received' : 'rejection-received', connection, message) })
      if (connection > 1 && joinHold && (mode === 'offline-durable' || heldJoinFrames || message?.payload?.joinReady)) {
        // Delay, but never fabricate, the rejoin receipt and subsequent server frames.
        // Let React observe the actual unsettled snapshot before it becomes ready.
        if (!heldJoinFrames) {
          const frames = []
          heldJoinFrames = frames
          observed.releaseJoin = () => {
            assert.equal(observed.connectionCount, connection, 'only the current join generation can be released')
            joinHold = false
            heldJoinFrames = null
            for (const frame of frames) forward(frame)
          }
          observed.disconnectUnready = () => {
            record('close-before-join-ready', connection)
            return ws.close({ code: 1012, reason: 'Test interrupted joining socket' })
          }
        }
        heldJoinFrames.push(raw)
        return
      }
      if (!observed.firstLost && message?.type === 'BOARD_ACK' && message.payload.mode === 'merge' &&
          message.payload.applied && message.payload.elements?.some(item => item.type === 'freedraw' && !item.isDeleted)) {
        // The server and peer still accepted a normal drawing. Only the
        // first acknowledgement for this disposable client is lost.
        observed.firstLost = { payload: message.payload, connection }
        record('ack-suppressed', connection, message)
        if (mode !== 'timer') {
          let closePromise
          observed.disconnect = () => {
            if (!closePromise) {
              record('close-requested', connection)
              closePromise = ws.close({ code: 1012, reason: 'Test connection interrupted' })
            }
            return closePromise
          }
          if (mode === 'reconnect-partial' && !forceOlderWrite) void observed.disconnect()
        }
        return
      }
      // The timer-only case must test an actually outstanding client ACK,
      // not assume the test reaches Eraser inside the real retry interval.
      // Hold the matching genuine duplicate until the actual queued gesture
      // completes; any further matching receipts stay held as well.
      if (mode === 'timer' && !timerAckReleased && observed.firstLost?.connection === connection &&
          message?.type === 'BOARD_ACK' &&
          message.payload.operationId === observed.firstLost.payload.operationId) {
        record('ack-suppressed', connection, message)
        if (!observed.releaseTimerAck && message.payload.duplicate && message.payload.applied) {
          observed.releaseTimerAck = () => {
            assert.equal(observed.connectionCount, connection, 'timer ACK belongs to the original socket')
            timerAckReleased = true
            observed.releaseTimerAck = null
            record('timer-ack-release-requested', connection, message)
            forward(raw)
          }
        }
        return
      }
      // A slow gesture or test scheduler can let the legitimate 2s timer
      // retry on the original socket before we explicitly interrupt it.
      // Keep that operation's ACK lost on this socket too: this scenario
      // must exercise recovery of outstanding ink across a real reconnect,
      // not accidentally settle it first.
      if (mode !== 'timer' && observed.firstLost?.connection === connection &&
          message?.type === 'BOARD_ACK' &&
          message.payload.operationId === observed.firstLost.payload.operationId) {
        record('ack-suppressed', connection, message)
        return
      }
      forward(raw)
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

export async function verify({ stack, browser, owner, peer, mode, iteration = 1, throttle = 1, audit = null, forceOlderWrite = false }) {
  assert.ok(!forceOlderWrite || (mode === 'reconnect-partial' && ['continuation','divergence'].includes(forceOlderWrite)) || (mode==='reconnect-complete' && forceOlderWrite==='equality'))
  const room = await createRoom(stack, owner, peer, mode)
  const writer = await browser.newPage({ viewport })
  const observer = await browser.newPage({ viewport })
  if (mode === 'reconnect-partial') await writer.addInitScript(installPartialRecoveryDiagnostic, { ownerId:owner.user.id, roomCode:room.room_code })
  const errors = []
  const peerBoards = []
  for (const page of [writer, observer]) page.on('pageerror', error => errors.push(error.message))
  observer.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    const message = eventOf(payload)
    if (message?.type === 'BOARD_UPDATE' || message?.type === 'BOARD_SNAPSHOT') peerBoards.push(message.payload.elements)
  }))
  let delivery
  let throttleSession
  let allowWrite, allowReadback
  const writeBarrier = new Promise(resolve => { allowWrite = resolve })
  const readbackBarrier = new Promise(resolve => { allowReadback = resolve })
  try {
    delivery = await observeDelivery(writer, stack, mode, Boolean(audit), Boolean(forceOlderWrite))
    if (throttle > 1) {
      throttleSession = await writer.context().newCDPSession(writer)
      await throttleSession.send('Emulation.setCPUThrottlingRate', { rate: throttle })
    }
    let sawWrite = false, oldBody, old200 = false, readbackHeld = false
    const actualReplies=[]
    const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v
    const content=x=>JSON.stringify(canonical([x.elements.map(el=>Object.fromEntries(Object.entries(el).filter(([k])=>!["version","versionNonce","updated"].includes(k)))),x.equations,x.graphs,x.graphAnnotations??x.graph_annotations]))
    const exactDigest=x=>syntheticIdDigest(content(x))
    const responseFacts=async response=>{const x=await response.json();if(response.status()===200&&Array.isArray(x.elements))actualReplies.push({method:response.request().method(),base:response.request().method()==="PUT"?response.request().postDataJSON().base_revision:null,revision:x.revision,record:syntheticIdDigest(x.id),digest:exactDigest(x),points:partialInkMetadata(x.elements),schema:x.schema_version,missingFiles:x.missing_file_ids?.length});}

    writer.on('response', response => {
      if (!new URL(response.url()).pathname.endsWith('/lesson')) return
      const request = response.request(), method = request.method()
      if (method === 'GET' || method === 'PUT') delivery.record('lesson-response', 0, undefined, {
        method, status: response.status(), baseRevision: method === 'PUT' ? request.postDataJSON().base_revision : null,
      })
      if (forceOlderWrite==='equality'&&response.status()===200) void responseFacts(response).catch(()=>{})
      if (forceOlderWrite && method === 'PUT' && response.status() === 200 && request.postDataJSON().base_revision === 0) old200 = true
    })
    if (mode !== 'timer') {
      const fixtureHost = new URL(stack.apiUrl).host
      await writer.route(url => url.host === fixtureHost && url.pathname.endsWith('/lesson'), async route => {
        if (route.request().method() === 'PUT') {
          sawWrite = true
          if (forceOlderWrite && !oldBody) oldBody=route.request().postDataJSON()
          delivery.record('lesson-put-held', 0, undefined, forceOlderWrite?{baseRevision:route.request().postDataJSON().base_revision,ink:partialInkMetadata(route.request().postDataJSON().elements)}:{})
          await writeBarrier
          delivery.record('lesson-put-released', 0)
        } else if(forceOlderWrite==='divergence'&&route.request().method()==='GET'&&old200&&!readbackHeld){
          readbackHeld=true;delivery.record('predecessor-readback-held',0);await readbackBarrier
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
    if(audit)audit.firstAck={connection:firstLost.connection,ink:partialInkMetadata(firstLost.payload.elements),boardRevision:firstLost.payload.version??null}
    if (mode !== 'timer') {
      if (mode === 'reconnect-complete') {
        // Reproduce the ordering that previously raced the original test:
        // let the real ACK timer retry on the first socket before closing it.
        // Both server ACKs remain lost only to this disposable writer.
        const sameSocket = await until(() => delivery.sent.filter(frame =>
          frame.payload.operationId === firstLost.payload.operationId &&
          frame.connection === firstLost.connection)[1], 'the original socket timer retransmitted the lost operation')
        const initial = delivery.sent.find(frame => frame.payload.operationId === firstLost.payload.operationId)
        assert.deepEqual(sameSocket.payload, initial.payload, 'the pre-disconnect timer preserves the complete original envelope')
        const heldDuplicate = await until(() => delivery.replies.find(({ message, connection }) =>
          connection === firstLost.connection && message.type === 'BOARD_ACK' &&
          message.payload.operationId === firstLost.payload.operationId &&
          message.payload.duplicate), 'the actual server already answered the original-socket replay')
        assert.equal(heldDuplicate.message.payload.applied, true)
        console.log('PASS real timer retry on original socket received a duplicate ACK which remains lost before interruption')
      }
      if(forceOlderWrite){
        // Separate deterministic control: genuine first ACK remains unsent and
        // pointer remains down while the original debounce sends a real partial
        // write. Do not modify the ordinary immediate-loss cohort.
        await until(()=>sawWrite&&oldBody,'actual original pending partial HTTP write before interruption',1800)
        assert.equal(oldBody.base_revision,0)
        assert.ok(oldBody.elements.some(e=>e.id===id&&e.type==='freedraw'&&e.points.length>1))
        delivery.record('actual-original-partial-write-before-close',firstLost.connection,undefined,{ink:partialInkMetadata(oldBody.elements)})
      }
      await delivery.disconnect()
      if (partial) {
        assert.equal(delivery.sent.filter(frame => frame.payload.operationId === firstLost.payload.operationId &&
          frame.connection === firstLost.connection).length, 1,
        'immediate loss closes on the first intercepted ack before the old timer can replay')
      }
      await until(() => delivery.releaseJoin, 'the actual rejoin receipt is awaiting delivery')
      captured = await until(async () => (await draftRows(writer,owner,room)).find(d =>
        d.writer && d.recordId && d.scene.elements.some(e => e.id === id && e.points?.length > 1)), 'the interrupted writer retained a private stroke')
      assert.equal(captured.ownerId, owner.user.id)
      assert.equal(captured.roomCode, room.room_code)
      assert.equal(captured.baseRevision, 0)
      if(audit)audit.beforeOutageMovement=await partialRecoveryFailureEvidence({writer,delivery,owner,room,stack,peerBoards})
      if (partial) {
        if (iteration % 5 === 0) {
          const interrupted = delivery.connectionCount
          await delivery.disconnectUnready()
          await until(() => delivery.connectionCount > interrupted && delivery.releaseJoin,
            'an independent new generation reaches its own held join receipt')
          assert.ok(!delivery.sent.some(frame => frame.connection === interrupted),
            'a socket that closed before join-ready never transmits native ink')
        }
        await writer.mouse.move(802,446,{steps:10}); await writer.mouse.up()
        // Keep the readiness receipt held beyond the old socket's ACK timer.
        // Unconfirmed local ink stays private through the entire gate.
        await sleep(2200)
        assert.ok(!delivery.sent.some(frame => frame.connection > firstLost.connection),
          'neither the obsolete ACK timer nor new local edits send before join-ready')
      }
      if(audit)audit.heldBeforeReady=await partialRecoveryFailureEvidence({writer,delivery,owner,room,stack,peerBoards})
      delivery.releaseJoin()
      await writer.getByRole('dialog', { name: 'Compare private recovery draft' }).waitFor()
      await until(() => sawWrite, 'a genuine lesson write is ready after the private comparison opens')
      if(forceOlderWrite){
        assert.ok(!old200,'old partial remains uncommitted before real rejoin read')
        assert.ok(delivery.trace.some(e=>e.kind==='lesson-response'&&e.method==='GET'&&e.status===404&&e.sequence>delivery.trace.find(x=>x.kind==='join-ready-forwarded'&&x.connection>1).sequence),'new real GET precedes original stale save')
      }
      allowWrite()
    }
    const operationId = firstLost.payload.operationId
    const frames = () => delivery.sent.filter(frame => frame.payload.operationId === operationId)
    await until(() => peerBoards.some(board => board?.some(element => element.id === id && !element.isDeleted)),
      'true peer received live ink before retransmission')

    let timerForwardedAck
    if (mode === 'timer') {
      // Deliberately exercise the slow scheduler that previously raced this
      // fixture: the real same-socket retry has already happened, but its
      // genuine matching ACK is still withheld from the writer.
      const releaseAck = await until(() => delivery.releaseTimerAck,
        'the genuine duplicate timer acknowledgement is awaiting delivery')
      assert.ok(frames().length >= 2, 'a real timer retransmission occurred before pressing Eraser')
      for (const frame of frames()) {
        assert.equal(frame.connection, firstLost.connection, 'every pending timer retry stays on the original socket')
        assert.deepEqual(frame.payload, frames()[0].payload, 'every pending timer retry preserves the exact operation payload')
      }
      const forwarded = () => delivery.trace.find(event => event.kind === 'ack-forwarded' &&
        event.connection === firstLost.connection && event.operation === frames()[0].event.operation)
      const sentErasure = () => delivery.sent.find(frame =>
        frame.payload.elements.some(element => element.id === id && element.isDeleted))
      assert.equal(forwarded(), undefined, 'no matching acknowledgement has settled the original drawing')
      assert.equal(sentErasure(), undefined, 'no initial outbound erasure')
      await writer.keyboard.press('e')
      await writer.locator('.whiteboard[data-active-tool="eraser"]').waitFor()
      await drag(writer, { x: 710, y: 380 }, { x: 710, y: 480 }, 10)
      const gesture = delivery.record('timer-eraser-gesture-completed', firstLost.connection)
      assert.equal(forwarded(), undefined, 'the matching ACK stays outstanding through the actual eraser gesture')
      assert.equal(sentErasure(), undefined, 'the erasure stays queued behind the still outstanding operation')
      releaseAck()
      timerForwardedAck = forwarded()
      assert.ok(timerForwardedAck && timerForwardedAck.duplicate && timerForwardedAck.applied &&
        gesture.sequence < timerForwardedAck.sequence, 'the actual duplicate ACK is forwarded only after the trusted eraser gesture')
      await until(sentErasure, 'the erasure leaves the original pending queue after the genuine ACK')
    }

    // A timer replay can be the second frame without being the reconnect
    // replay. Require the exact operation on the actual new socket instead.
    const second = await until(() => mode === 'timer' ? frames()[1] :
      frames().find(frame => frame.connection > firstLost.connection),
    'the original operation is retransmitted on the expected socket')
    const result = await until(() => delivery.replies.find(({ message, connection }) =>
      connection === second.connection && message.payload.operationId === operationId &&
      (message.type === 'ERROR' || message.payload.duplicate)), 'the actual server answers the replay')
    assert.equal(result.message.type, 'BOARD_ACK',
      'the server must acknowledge the same operation, not reject it: ' + (result.message.payload.code ?? ''))
    assert.equal(result.message.payload.duplicate, true)
    assert.equal(result.message.payload.applied, true)
    assert.deepEqual(second.payload, frames()[0].payload, 'every field in the original drawing replay is preserved')
    if (mode !== 'timer') {
      assert.ok(second.connection > firstLost.connection && delivery.reconnectedSnapshots.has(second.connection),
        'the exact retry is after a real new socket and its snapshot')
      const beforeReplay = kind => delivery.trace.some(event => event.kind === kind &&
        event.connection === second.connection && event.sequence < second.event.sequence)
      assert.ok(beforeReplay('snapshot-forwarded'), 'the replay follows the live snapshot on that socket')
      assert.ok(beforeReplay('join-ready-forwarded'), 'the replay follows matching join readiness on that socket')
      const close = delivery.trace.find(event => event.kind === 'close-requested' && event.connection === firstLost.connection)
      assert.ok(close && close.sequence < second.event.sequence && second.event.sequence < result.event.sequence,
        'close, exact retry and actual duplicate ACK have monotonic order')
    } else {
      assert.equal(second.connection, firstLost.connection)
    }

    if (mode === 'timer') {
      const erase = await until(() => delivery.sent.find(frame => frame.payload.elements.some(element => element.id === id && element.isDeleted)),
        'queued erasure sent')
      assert.notEqual(erase.payload.operationId, operationId)
      assert.ok(erase.payload.changedElementIds.includes(id))
      assert.ok(timerForwardedAck && timerForwardedAck.sequence < erase.event.sequence,
        'the genuine matching ACK precedes transmission of the exact queued erasure')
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
      if(forceOlderWrite==='divergence'){
        await until(()=>old200&&readbackHeld,'actual old partial PUT200 and current authorized readback awaiting release')
        const original=oldBody.elements.find(e=>e.id===id)
        const competing=await apiRequest(stack.apiUrl,'PUT','/rooms/'+room.id+'/lesson',{token:owner.access_token,body:{...oldBody,base_revision:1,elements:oldBody.elements.map(e=>e.id===id?{...e,strokeColor:'#0000ff',version:e.version+1}:e)}})
        assert.equal(competing.revision,2);delivery.record('synthetic-competing-write-committed',0)
        allowReadback()
        await writer.getByText('Save conflict',{exact:true}).waitFor()
        const durable=await apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token})
        const full=delivery.sent.flatMap(f=>f.payload.elements).filter(e=>e.id===id&&!e.isDeleted).reduce((a,b)=>a.points.length>=b.points.length?a:b)
        assert.ok(full.points.length>original.points.length)
        assert.equal(durable.revision,2)
        assert.equal(durable.elements.find(e=>e.id===id).strokeColor,'#0000ff')
        assert.ok((await draftRows(writer,owner,room)).some(row=>row.scene.elements.some(e=>e.id===id&&points(e)===points(full))))
        assert.ok(!delivery.trace.some(e=>e.kind==='lesson-put-held'&&e.baseRevision===2),'never overwrite different competing revision')
        assert.deepEqual(errors,[])
        if(audit){audit.final=await partialRecoveryFailureEvidence({writer,delivery,owner,room,stack,peerBoards});audit.trace=delivery.trace}
        console.log('PASS actual divergence remains explicit conflict; competing durable content and full private stroke retained')
        return
      }
      const storedStroke = await waitLesson(writer, stack, room, owner, data => {
        const sent = delivery.sent.flatMap(f => f.payload.elements).filter(el => el.id === id && !el.isDeleted)
        const longest = sent.reduce((a,b) => a.points.length >= b.points.length ? a : b)
        const latestPeer = peerBoards.flatMap(board => board ?? []).findLast(el => el.id === id)
        const stored = data.elements.find(el => el.id === id)
        return longest.points.length > 1 && stored && !stored.isDeleted && latestPeer && !latestPeer.isDeleted &&
          data.revision > captured.baseRevision && points(latestPeer) === points(longest) && points(stored) === points(longest) && stored
      }, 'completed stroke matches the writer, peer, and durable lesson')
      if(forceOlderWrite==='continuation'){
        const writes=delivery.trace.filter(e=>e.kind==='lesson-response'&&e.method==='PUT')
        assert.equal(writes.length,2)
        assert.deepEqual(writes.map(e=>[e.status,e.baseRevision]),[[200,0],[200,1]],'new CAS uses exact proven prior base, never retries a rejected CAS')
        const old=oldBody.elements.find(e=>e.id===id)
        assert.ok(storedStroke.points.length>old.points.length&&points({points:storedStroke.points.slice(0,old.points.length)})===points(old),'actual durable stroke is the longer original native stroke')
        console.log('PASS actual partial predecessor readback authorizes exact successor CAS')
      }
      const review = writer.getByRole('dialog', { name: 'Compare private recovery draft' })
      const original = captured.scene.elements.find(e => e.id === id)
      if(audit){
        audit.completedDurable=await partialRecoveryFailureEvidence({writer,delivery,owner,room,stack,peerBoards})
        if(forceOlderWrite==='equality'){
          await until(()=>actualReplies.some(x=>x.method==='PUT')&&actualReplies.some(x=>x.method==='GET'),
            'actual complete predecessor PUT receipt and fresh authorized GET received')
          audit.equality={initialCaptured:syntheticIdDigest(captured.recordId),capturedDigest:exactDigest(captured.scene),oldRequestDigest:exactDigest(oldBody),actualReplies}
          const [put,get]=[actualReplies.find(x=>x.method==='PUT'),actualReplies.find(x=>x.method==='GET')]
          assert.equal(put.base,0);assert.equal(put.revision,1);assert.equal(get.revision,1);assert.equal(put.record,get.record)
          assert.equal(put.schema,3);assert.equal(get.schema,3);assert.equal(put.missingFiles,0);assert.equal(get.missingFiles,0)
          assert.equal(audit.equality.capturedDigest,audit.equality.oldRequestDigest,'actual held pre-rejoin PUT exact full captured scene')
          assert.equal(put.digest,audit.equality.capturedDigest);assert.equal(get.digest,put.digest)
        }
      }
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
      if (!partial) {
        assert.equal(delivery.trace.filter(event=>event.kind==='lesson-response'&&event.method==='PUT'&&event.status===200).length,1,
          'the complete recovered stroke commits exactly one durable write before new work')
        assert.equal((await draftRows(writer,owner,room)).filter(d=>d.writer===captured.writer).length,0,
          'the exact same-writer complete draft is retired, not silently replaced')
      }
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
    // A fresh observer must receive the exact durable scene, not a duplicate
    // operation that happened to be hidden by the currently mounted UI.
    const cold = await browser.newPage({viewport})
    const coldBoards = []
    cold.on('websocket', socket => socket.on('framereceived', ({payload}) => {
      const message = eventOf(payload)
      if (message?.type === 'BOARD_SNAPSHOT') coldBoards.push(message.payload.elements)
    }))
    try {
      await start(cold,stack,room,peer)
      await until(() => coldBoards.some(board => {
        const marks = (board ?? []).filter(e => e.type === 'freedraw' && !e.isDeleted)
        return mode === 'timer' ? marks.length === 0 && board?.some(e => e.id === id && e.isDeleted) :
          marks.length === 2 && new Set(marks.map(e=>e.id)).size === 2 && marks.some(e=>e.id===id)
      }), 'cold new observer context confirms the unique persisted drawing effect')
      delivery.record('cold-reload-confirmed', 0)
      if(audit){
        const durable=await apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token})
        const ink=elements=>(elements??[]).filter(e=>e.type==='freedraw').map(e=>[e.id,Boolean(e.isDeleted),e.points]).sort((a,b)=>a[0].localeCompare(b[0]))
        const snapshot=coldBoards.findLast(b=>ink(b).length===ink(durable.elements).length)
        assert.ok(snapshot,'P06 actual cold snapshot includes the exact durable native rows')
        assert.deepEqual(ink(snapshot),ink(durable.elements),'P06 exact cold coordinates equal durable native content, not merely unique IDs')
        audit.cold=partialInkMetadata(snapshot);audit.coldDurableRevision=durable.revision
      }
    } finally { await cold.close() }
    if(audit){audit.final=await partialRecoveryFailureEvidence({writer,delivery,owner,room,stack,peerBoards});audit.trace=delivery.trace}
    if (process.env.INKPLOT_DRAWING_TRACE === '1') console.log('DRAWING_TRACE', JSON.stringify({mode,iteration,throttle,trace:delivery.trace}))
  } catch (error) {
    if (delivery) console.log('DRAWING_FAILURE_TRACE', JSON.stringify({mode,iteration,throttle,trace:delivery.trace}))
    if (delivery && (mode === 'reconnect-partial' || forceOlderWrite==='equality')) {
      try { const evidence=await partialRecoveryFailureEvidence({writer,delivery,owner,room,stack,peerBoards});if(audit){audit.firstFailure=evidence;audit.trace=delivery.trace}console.log('DRAWING_PARTIAL_PRIVATE_FAILURE_EVIDENCE', JSON.stringify(evidence)) }
      catch { console.log('DRAWING_PARTIAL_PRIVATE_FAILURE_EVIDENCE_UNAVAILABLE') }
    }
    throw error
  } finally { allowWrite(); allowReadback(); await throttleSession?.detach().catch(()=>{}); await Promise.all([writer.close(), observer.close()]) }
}

export async function verifyOfflineDurable({stack,browser,owner,peer}) {
  const room=await createRoom(stack,owner,peer,'authorized HTTP while WS interrupted')
  const writer=await browser.newPage({viewport}), observer=await browser.newPage({viewport})
  const peerBoards=[], httpWrites=[]
  let delivery
  observer.on('websocket', socket=>socket.on('framereceived',({payload})=>{
    const message=eventOf(payload)
    if(message?.type==='BOARD_UPDATE'||message?.type==='BOARD_SNAPSHOT')peerBoards.push(message.payload.elements)
  }))
  writer.on('response', response=>{
    if(new URL(response.url()).pathname.endsWith('/lesson')&&response.request().method()==='PUT')
      httpWrites.push(response.status())
  })
  const marks=board=>(board??[]).filter(e=>e.type==='freedraw'&&!e.isDeleted)
  try {
    delivery=await observeDelivery(writer,stack,'offline-durable')
    const initial=writer.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/lesson')&&r.request().method()==='GET')
    await Promise.all([start(writer,stack,room,owner),start(observer,stack,room,peer),initial])
    await pen(writer)
    await drag(writer,{x:620,y:405},{x:802,y:446})
    const lost=await until(()=>delivery.firstLost,'initial accepted drawing ACK deliberately lost')
    const first=lost.payload.elements.find(e=>e.type==='freedraw'&&!e.isDeleted).id
    await until(()=>peerBoards.some(board=>marks(board).some(e=>e.id===first)),'peer has initial live ink')
    await delivery.disconnect()
    await until(()=>delivery.releaseJoin,'the new socket is awaiting its withheld snapshot')
    assert.equal(delivery.reconnectedSnapshots.size,0)
    // HTTP is independently authorized after the previous settled join.
    // Draw another local stroke while the new socket cannot publish anything.
    await pen(writer)
    await drag(writer,{x:610,y:530},{x:800,y:570})
    const stored=await waitLesson(writer,stack,room,owner, data=>{
      const ink=marks(data.elements)
      return ink.length===2&&new Set(ink.map(e=>e.id)).size===2&&ink.every(e=>e.points.length>1)&&data
    },'authorized real HTTP save includes fresh ink before any new WS snapshot')
    const second=marks(stored.elements).find(e=>e.id!==first).id
    assert.ok(httpWrites.includes(200),'an authenticated actual HTTP PUT succeeded')
    assert.equal(delivery.reconnectedSnapshots.size,0,'no new snapshot was forwarded before durable receipt')
    assert.ok(!delivery.sent.some(f=>f.connection>lost.connection),'no new-socket native publish while handshake is held')
    assert.ok(!peerBoards.some(b=>marks(b).some(e=>e.id===second)),'the new offline drawing has not been sent to peer')
    delivery.record('authorized-offline-http-confirmed',0,undefined,{revision:stored.revision,inkCount:2})
    delivery.releaseJoin()
    await until(()=>peerBoards.some(b=>{
      const ink=marks(b)
      return ink.length===2&&new Set(ink.map(e=>e.id)).size===2&&ink.some(e=>e.id===first)&&ink.some(e=>e.id===second)
    }),'after actual join both original and offline native strokes reach true peer without duplicates')
    const confirmed=await waitLesson(writer,stack,room,owner,data=>{
      const ink=marks(data.elements)
      return ink.length===2&&ink.some(e=>e.id===first)&&ink.some(e=>e.id===second)&&data
    },'durable contents remain exactly the two strokes after reconnect')
    assert.deepEqual(marks(confirmed.elements).map(e=>[e.id,e.points]).sort(),marks(stored.elements).map(e=>[e.id,e.points]).sort())
    if(process.env.INKPLOT_DRAWING_TRACE==='1')console.log('DRAWING_OFFLINE_TRACE',JSON.stringify(delivery.trace))
    console.log('PASS real authorized HTTP saves newly drawn ink while WS snapshot is withheld, then exact joined recovery publishes both unique strokes')
  } catch(error) {
    if(delivery)console.log('DRAWING_OFFLINE_FAILURE_TRACE',JSON.stringify(delivery.trace))
    throw error
  } finally { await Promise.all([writer.close(),observer.close()]) }
}

export {createRoom,start,pen,drag,eventOf,until,draftRows,installPartialRecoveryDiagnostic,partialInkMetadata,partialRowMetadata,syntheticIdDigest}

export async function runDrawingDelivery({ stack, browser }) {
  const account = (name, email) => apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name, email, password },
  })
  const [owner, peer] = await Promise.all([
    account('Drawing fixture writer', 'drawing-delivery-writer@example.com'),
    account('Drawing fixture observer', 'drawing-delivery-observer@example.com'),
  ])
  const repetitions = Number(process.env.INKPLOT_DRAWING_DELIVERY_REPETITIONS ?? '1')
  assert.ok(Number.isSafeInteger(repetitions) && repetitions >= 1 && repetitions <= 20, 'bounded drawing repetitions')
  for (let iteration=1; iteration<=repetitions; iteration++) {
    const throttle = repetitions > 1 && iteration%5===0 ? 2 : 1
    for (const mode of ['reconnect-complete', 'reconnect-partial', 'timer']) {
      await verify({ stack, browser, owner, peer, mode, iteration, throttle })
    }
    if (repetitions > 1) console.log('DRAWING_REPETITION',iteration,'/',repetitions,'CPU throttle',throttle)
  }
  await verifyOfflineDurable({stack,browser,owner,peer})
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
