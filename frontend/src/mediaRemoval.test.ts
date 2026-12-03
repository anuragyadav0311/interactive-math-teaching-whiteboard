import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Source guard for Milestone 3.
 *
 * The media UI was deleted, not hidden, so the usual "does it still render?"
 * test cannot prove its absence. These assertions read the source tree and fail
 * if any media-only identifier comes back — a cheaper and stricter check than
 * mounting the classroom (which needs a canvas-capable DOM).
 */

const SRC_ROOT = resolve(dirname(fileURLToPath(import.meta.url)))

/** Identifiers that only ever belonged to the removed media feature. */
const BANNED_TOKENS = [
  'AUDIO_STATE',
  'HOST_MUTE_USER',
  'HOST_MUTE_ALL',
  'HOST_MUTED',
  'RTC_OFFER',
  'RTC_ANSWER',
  'RTC_ICE_CANDIDATE',
  'getUserMedia',
  'RTCPeerConnection',
  'MediaStream',
  'sendRtcSignal',
  'sendAudioState',
  'sendHostMuteUser',
  'sendHostMuteAll',
  'audioRTC',
  'AudioSink',
  'audioStates',
  'micEnabled',
]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    if (!/\.(ts|tsx|css)$/.test(entry.name)) return []
    if (/\.test\.(ts|tsx)$/.test(entry.name)) return []
    return [full]
  })
}

describe('media removal', () => {
  it('has no media-only identifiers left in the source tree', () => {
    const offenders: string[] = []

    for (const file of sourceFiles(SRC_ROOT)) {
      const text = readFileSync(file, 'utf8')
      for (const token of BANNED_TOKENS) {
        if (text.includes(token)) {
          offenders.push(`${file.replace(SRC_ROOT, 'src')}: ${token}`)
        }
      }
    }

    expect(offenders).toEqual([])
  })

  it('deleted the media modules instead of leaving them orphaned', () => {
    expect(existsSync(join(SRC_ROOT, 'services/audioRTC.ts'))).toBe(false)
    expect(existsSync(join(SRC_ROOT, 'components/Classroom/AudioSink.tsx'))).toBe(false)
  })

  it('keeps the whiteboard and classroom modules that must survive', () => {
    for (const path of [
      'pages/ClassroomPage.tsx',
      'components/Whiteboard/ExcalidrawWrapper.tsx',
      'components/Whiteboard/whiteboardSync.ts',
      'components/Classroom/StudentList.tsx',
      'components/Classroom/PermissionPanel.tsx',
      'services/websocket.ts',
    ]) {
      expect(existsSync(join(SRC_ROOT, path))).toBe(true)
    }
  })
})
