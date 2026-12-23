/**
 * M8.Q3 — durability, collaborative images and session ending in a real browser.
 *
 * Runs on the disposable stack (throwaway SQLite database, backend, Vite
 * frontend, headless Chrome) with accounts created through the public API:
 *
 *   1. a saved lesson referencing an image is rendered after restore on the
 *      host's board and on an admitted viewer's board (room-scoped delivery);
 *   2. an outsider and a removed participant are refused the file bytes;
 *   3. the restored lesson exported to PDF contains the image (rendered pages
 *      checked for the image colour, not just a successful export call);
 *   4. the host ends the session through the dialog: prepare -> final save ->
 *      confirm, the room ends and the participant sees the ended state.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { PageSession } from './lib/cdp.mjs'
import { AUTHENTICATED_HEADER, BOARD_READY, PAGE_HELPERS, openRoomAction } from './lib/pageHelpers.mjs'
import { apiRequest } from './lib/stack.mjs'
import { holdEarlyImageSnapshot } from './lib/early-image-fixture.mjs'

const HOST = { name: 'Q3 Host', email: 'q3-host@example.com', password: 'Passw0rd!23' }
const VIEWER = { name: 'Q3 Viewer', email: 'q3-viewer@example.com', password: 'Passw0rd!23' }
const OUTSIDER = { name: 'Q3 Outsider', email: 'q3-outsider@example.com', password: 'Passw0rd!23' }
const REMOVED = { name: 'Q3 Removed', email: 'q3-removed@example.com', password: 'Passw0rd!23' }
const ROOM_NAME = 'Q3 durability room'
const IMAGE_ID = 'q3-image'
const IMAGE_ELEMENT_ID = 'q3-image-element'
const MAGENTA = [255, 0, 255]

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, crc])
}

/** A solid-colour RGBA PNG whose colour is recognisable after rasterising. */
function solidPng(width, height, [red, green, blue]) {
  const stride = width * 4 + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = y * stride + 1 + x * 4
      raw[offset] = red
      raw[offset + 1] = green
      raw[offset + 2] = blue
      raw[offset + 3] = 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function imageElement(fileId) {
  return {
    type: 'image',
    id: IMAGE_ELEMENT_ID,
    fileId,
    x: 120,
    y: 120,
    width: 300,
    height: 300,
    angle: 0,
    strokeColor: 'transparent',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: 424242,
    version: 1,
    versionNonce: 424242,
    isDeleted: false,
    boundElements: [],
    updated: 1_700_000_000_000,
    link: null,
    locked: false,
    status: 'saved',
    scale: [1, 1],
    crop: null,
  }
}

async function register(apiUrl, account) {
  return apiRequest(apiUrl, 'POST', '/auth/register', { body: account })
}

async function rawFile(apiUrl, roomCode, fileId, token) {
  const response = await fetch(
    `${apiUrl}/rooms/${encodeURIComponent(roomCode)}/lesson/files/${encodeURIComponent(fileId)}`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  )
  const bytes = Buffer.from(await response.arrayBuffer())
  return { status: response.status, bytes }
}

async function loginInBrowser(page, account, webUrl) {
  await page.navigate(`${webUrl}/login`)
  await page.evaluate(PAGE_HELPERS)
  await page.waitFor('document.querySelector("#auth-email") !== null', {
    label: 'the login form',
  })
  await page.evaluate(`window.__setValue('#auth-email', ${JSON.stringify(account.email)})`)
  await page.evaluate(`window.__setValue('#auth-password', ${JSON.stringify(account.password)})`)
  await page.evaluate(`document.querySelector('form button[type="submit"]').click()`)
  await page.waitFor('window.location.pathname === "/dashboard"', {
    label: 'the dashboard after signing in',
  })
}

async function countMagenta(page) {
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
  return page.evaluate(`(async () => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + ${JSON.stringify(data)}
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(image, 0, 0)
    const { data: px } = context.getImageData(0, 0, image.width, image.height)
    let count = 0
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] > 190 && px[i + 1] < 80 && px[i + 2] > 190) count += 1
    }
    return count
  })()`)
}

function countMagentaInPpm(path) {
  const source = readFileSync(path)
  const header = /^(P6\n(\d+) (\d+)\n255\n)/.exec(source.subarray(0, 120).toString('ascii'))
  if (!header) throw new Error('Poppler did not produce a binary PPM page.')
  const pixels = source.subarray(header[1].length)
  let count = 0
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    if (pixels[i] > 190 && pixels[i + 1] < 80 && pixels[i + 2] > 190) count += 1
  }
  return count
}

export async function runQ3DurabilitySuite({ stack, report }) {
  const hostAuth = await register(stack.apiUrl, HOST)
  const viewerAuth = await register(stack.apiUrl, VIEWER)
  const outsiderAuth = await register(stack.apiUrl, OUTSIDER)
  const removedAuth = await register(stack.apiUrl, REMOVED)

  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: hostAuth.access_token,
    body: { name: ROOM_NAME, subject: 'Mathematics' },
  })
  const invitation = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/invitations`, {
    token: hostAuth.access_token,
    body: {},
  })
  await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
    token: viewerAuth.access_token,
    body: { token: invitation.token },
  })
  await apiRequest(
    stack.apiUrl,
    'POST',
    `/rooms/${room.id}/members/${viewerAuth.user.id}/admit`,
    { token: hostAuth.access_token, body: {} },
  )
  const removedInvite = await apiRequest(
    stack.apiUrl,
    'POST',
    `/rooms/${room.id}/invitations`,
    { token: hostAuth.access_token, body: {} },
  )
  await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
    token: removedAuth.access_token,
    body: { token: removedInvite.token },
  })
  await apiRequest(
    stack.apiUrl,
    'POST',
    `/rooms/${room.id}/members/${removedAuth.user.id}/admit`,
    { token: hostAuth.access_token, body: {} },
  )

  const png = solidPng(48, 48, MAGENTA)
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`
  const upload = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.room_code}/lesson/files`, {
    token: hostAuth.access_token,
    body: { file_id: IMAGE_ID, data_url: dataUrl },
  })
  report.check('host stages an image for the room', upload.file_id === IMAGE_ID, `byte_size ${upload.byte_size}`)

  const saved = await apiRequest(stack.apiUrl, 'PUT', `/rooms/${room.room_code}/lesson`, {
    token: hostAuth.access_token,
    body: {
      elements: [imageElement(IMAGE_ID)],
      equations: [],
      graphs: [],
      graph_annotations: [],
      notes: '',
      schema_version: 3,
      base_revision: 0,
    },
  })
  report.check(
    'lesson save with the stored image reports complete attachments',
    saved.revision === 1 && Array.isArray(saved.missing_file_ids) && saved.missing_file_ids.length === 0,
    `revision ${saved.revision}, missing ${JSON.stringify(saved.missing_file_ids)}`,
  )

  // ------------------------------------------------ B-08 access matrix (HTTP)
  const viewerFile = await rawFile(stack.apiUrl, room.room_code, IMAGE_ID, viewerAuth.access_token)
  report.check(
    'an admitted viewer receives the room image bytes',
    viewerFile.status === 200 && viewerFile.bytes.equals(png),
    `status ${viewerFile.status}, ${viewerFile.bytes.length} bytes`,
  )
  const outsiderFile = await rawFile(stack.apiUrl, room.room_code, IMAGE_ID, outsiderAuth.access_token)
  report.check(
    'an outsider is refused the room image bytes',
    outsiderFile.status === 403 || outsiderFile.status === 404,
    `status ${outsiderFile.status}`,
  )
  const removedBefore = await rawFile(
    stack.apiUrl,
    room.room_code,
    IMAGE_ID,
    removedAuth.access_token,
  )
  await apiRequest(
    stack.apiUrl,
    'DELETE',
    `/rooms/${room.id}/members/${removedAuth.user.id}`,
    { token: hostAuth.access_token, body: undefined },
  )
  const removedAfter = await rawFile(
    stack.apiUrl,
    room.room_code,
    IMAGE_ID,
    removedAuth.access_token,
  )
  report.check(
    'a removed participant loses access to future file requests',
    removedBefore.status === 200 && (removedAfter.status === 403 || removedAfter.status === 404),
    `before ${removedBefore.status}, after ${removedAfter.status}`,
  )

  // ------------------------------------------- browser: host restores the image
  const host = await PageSession.create(stack.browser)
  const viewer = await PageSession.create(stack.browser)
  const workDir = mkdtempSync(join(tmpdir(), 'q3-pdf-'))
  let earlyImage
  try {
    await host.setViewport(1440, 900)
    await viewer.setViewport(1440, 900)

    // The real join can deliver its authoritative saved image snapshot before
    // the vendor API callback. Exercise this ordering on every dev CI run,
    // not merely on a favorable machine where a later BOARD_ACK hydrates it.
    earlyImage = await holdEarlyImageSnapshot(host, stack.webUrl, room.room_code, IMAGE_ELEMENT_ID, IMAGE_ID)
    await loginInBrowser(host, HOST, stack.webUrl)
    await host.waitFor(AUTHENTICATED_HEADER, { label: 'the host session to rehydrate' })
    await host.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(BOARD_READY, { label: 'the host board' })
    await earlyImage.deliverAfterSnapshot()
    let hostInk = 0
    for (let attempt = 0; attempt < 40; attempt += 1) {
      hostInk = await countMagenta(host)
      if (hostInk > 2000) break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    const initialImage = await earlyImage.inspect()
    report.check(
      'the host board renders the restored lesson image',
      hostInk > 2000,
      `${hostInk} magenta pixels on screen; ${JSON.stringify(initialImage)}`,
    )
    report.check(
      'an early authoritative image snapshot hydrates the mounted local file cache independently of follow-up ACKs',
      initialImage.joined && initialImage.imageSnapshot && initialImage.delivered && !initialImage.ackReleased &&
        !initialImage.overflow && initialImage.cached && hostInk > 2000,
      `real queued snapshot, local bytes, ${hostInk} pixels; ${initialImage.heldAcks} actual image ACK(s) still held`,
    )
    await earlyImage.release()

    // ------------------------------------ browser: admitted viewer sees the image
    await loginInBrowser(viewer, VIEWER, stack.webUrl)
    await viewer.waitFor(AUTHENTICATED_HEADER, { label: 'the viewer session to rehydrate' })
    await viewer.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
    await viewer.evaluate(PAGE_HELPERS)
    await viewer.waitFor(BOARD_READY, { label: 'the viewer board' })
    let viewerInk = 0
    for (let attempt = 0; attempt < 40; attempt += 1) {
      viewerInk = await countMagenta(viewer)
      if (viewerInk > 2000) break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    report.check(
      'an admitted viewer renders the room image after restore',
      viewerInk > 2000,
      `${viewerInk} magenta pixels on screen`,
    )

    // --------------------------------------- PDF export from the restored lesson
    const pdf = await host.evaluate(`(async () => {
      const { fetchRoomLesson } = await import('/src/services/lessons.ts')
      const { fetchLessonFile } = await import('/src/services/lessonFiles.ts')
      const { countMissingImages, exportLessonToPdf } = await import('/src/services/exportLesson.ts')
      const lesson = await fetchRoomLesson(${JSON.stringify(room.room_code)})
      if (!lesson) return { error: 'the lesson did not load' }
      const file = await fetchLessonFile(${JSON.stringify(room.room_code)}, ${JSON.stringify(IMAGE_ID)})
      const files = file ? { [${JSON.stringify(IMAGE_ID)}]: file } : {}
      const result = await exportLessonToPdf({
        elements: lesson.elements,
        files,
        appState: {},
        equations: lesson.equations,
        graphs: lesson.graphs,
        graphAnnotations: lesson.graphAnnotations,
        title: lesson.title,
        roomCode: ${JSON.stringify(room.room_code)},
        exportedAt: new Date(),
        scope: 'board',
      })
      let binary = ''
      const bytes = result.bytes
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
      }
      return {
        base64: btoa(binary),
        pages: result.pageCount,
        missingImages: countMissingImages(lesson.elements, files),
        fileLoaded: Boolean(file),
      }
    })()`)
    if (pdf.error) {
      report.check('PDF export of the restored lesson includes the image', false, pdf.error)
    } else {
      const pdfPath = join(workDir, 'lesson.pdf')
      writeFileSync(pdfPath, Buffer.from(pdf.base64, 'base64'))
      execFileSync('pdftoppm', ['-r', '72', pdfPath, join(workDir, 'page')], { timeout: 30_000 })
      const magenta = countMagentaInPpm(join(workDir, 'page-1.ppm'))
      if (process.env.INKPLOT_S8_EVIDENCE) {
        writeFileSync(join(process.env.INKPLOT_S8_EVIDENCE, 'restored-image.pdf'), Buffer.from(pdf.base64, 'base64'))
      }
      report.check(
        'PDF export of the restored lesson includes the image',
        pdf.fileLoaded && pdf.missingImages === 0 && magenta > 2000,
        `pages ${pdf.pages}, missing images ${pdf.missingImages}, ${magenta} magenta pixels in page 1`,
      )
    }

    // ------------------------------------------ ending the session through the UI
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('document.querySelector(\'button[aria-label^="Room actions for"]\') !== null', {
      label: 'the dashboard room actions',
    })
    await openRoomAction(host, 'End session', { roomName: ROOM_NAME })
    await host.waitFor('document.querySelector("dialog[open]") !== null', {
      label: 'the end-session dialog',
    })
    await host.evaluate(`(() => {
      const dialog = document.querySelector('dialog[open]')
      const button = Array.from(dialog.querySelectorAll('button')).find(
        (candidate) => (candidate.textContent || '').trim() === 'End session',
      )
      if (button) button.click()
    })()`)
    await host.waitFor(`(() => {
      const dialog = document.querySelector('dialog[open]')
      if (!dialog) return true
      return Array.from(dialog.querySelectorAll('button')).some(
        (candidate) => (candidate.textContent || '').trim() === 'End and keep last saved board',
      )
    })()`, { timeoutMs: 30_000, label: 'the end-session outcome' })
    await host.evaluate(`(() => {
      const dialog = document.querySelector('dialog[open]')
      if (!dialog) return
      const button = Array.from(dialog.querySelectorAll('button')).find(
        (candidate) => (candidate.textContent || '').trim() === 'End and keep last saved board',
      )
      if (button) button.click()
    })()`)
    await host.waitFor('document.querySelector("dialog[open]") === null', {
      timeoutMs: 30_000,
      label: 'the end-session dialog to close',
    })
    await host.waitFor(`window.__text().includes('Session ended')`, {
      timeoutMs: 30_000,
      label: 'the ended notice on the dashboard',
    })
    await host.waitFor(`window.__text().includes('Ended')`, {
      label: 'the ended room status',
    })
    const endedRoom = await apiRequest(stack.apiUrl, 'GET', `/rooms/${room.id}`, {
      token: hostAuth.access_token,
    })
    report.check(
      'the host ends the session through prepare and confirm',
      endedRoom.active === false && endedRoom.status === 'ENDED',
      `active ${endedRoom.active}, status ${endedRoom.status}`,
    )
    await viewer.waitFor(
      `window.__text().toLowerCase().includes('ended by') || !document.body.innerText.includes('End session')`,
      { timeoutMs: 20_000, label: 'the viewer to see the ended session' },
    )
    const viewerEnded = await viewer.evaluate(
      `document.body.innerText.toLowerCase().includes('ended by')`,
    )
    report.check(
      'the participant sees the session ended state',
      Boolean(viewerEnded),
      'ended banner visible on the viewer board',
    )
  } finally {
    await earlyImage?.release().catch(()=>{})
    await host.close().catch(() => {})
    await viewer.close().catch(() => {})
    rmSync(workDir, { recursive: true, force: true })
  }
}
