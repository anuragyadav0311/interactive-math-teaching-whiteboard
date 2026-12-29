import {createJoinRecoveryGate} from '../../store/joinRecoveryGate.ts'
import {emptyScene,planLessonRecovery} from '../../store/lessonRecoveryPlan.ts'
import {createLessonIdentity} from '../../store/lessonIdentity.ts'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (path: string) => readFileSync(join(SRC_ROOT, path), 'utf8')

const fresh = {epoch:'test',observedRevision:1,lastClearRevision:null,revisions:{elements:0,equations:0,graphs:0,graphAnnotations:0},deleted:{equations:[],graphs:[],graphAnnotations:[]}}
const classroomPage = read('pages/ClassroomPage.tsx')
const dashboard = read('pages/Dashboard.tsx')
const hook = read('store/useLessonSync.ts')
const payloadModule = read('store/lessonPersistence.ts')
const banner = read('components/Classroom/LessonSaveBanner.tsx')
const lessonsPanel = read('components/Classroom/SavedLessonsPanel.tsx')

describe('durable lessons are owner-only in the UI', () => {
  it('gates the save workflow on the same rule the server enforces', () => {
    expect(classroomPage).toContain('canPersistLesson({')
    expect(classroomPage).toContain('enabled: canPersist')
  })

  it('never writes a lesson from the page itself', () => {
    // The page must not bypass the hook's revision and permission handling.
    expect(classroomPage).not.toContain('saveRoomLesson')
    expect(classroomPage).not.toContain('fetchRoomLesson')
  })

  it('only offers the save status and recovery banner to a room owner', () => {
    expect(classroomPage).toMatch(/canPersist && lessonSync\.loadStatus === 'ready'/)
    expect(classroomPage).toMatch(/\{canPersist \? \(\s*<LessonSaveBanner/)
  })

  it('decides restore only after the live board is known', () => {
    // Otherwise a second tab could push an older saved copy over a live room.
    expect(classroomPage).toContain('liveStateSettled')
    expect(classroomPage).toContain('enabled: canPersist && liveStateSettled')
    const pendingMeta = classroomPage.indexOf('pendingSnapshotMetaRef.current = {', classroomPage.indexOf('const lossOfMath'))
    expect(pendingMeta).toBeGreaterThan(0)
    expect(classroomPage.indexOf('applyEvidence(joinGate.snapshot(event.payload))')).toBeGreaterThan(pendingMeta)
    const gate = createJoinRecoveryGate()
    expect(gate.snapshot({joining:true, annotationLease:'this-tab', recovery:fresh})).toEqual({settled:false, proof:fresh})
    expect(gate.receipt({lease:'other-tab', recovery:fresh})).toBeUndefined()
    const changed = {...fresh, revisions:{...fresh.revisions, equations:1}}
    expect(gate.receipt({lease:'this-tab', recovery:changed})).toEqual({settled:true, proof:changed})
    expect(gate.receipt({lease:'this-tab', recovery:fresh})).toBeUndefined() // cannot revert the proof
    expect(classroomPage).not.toMatch(/setTimeout\([^)]*setSettledScope/)
  })

  it('handles an early matching receipt and preserves explicit/legacy snapshot semantics', () => {
    const gate = createJoinRecoveryGate()
    const changed = {...fresh, revisions:{...fresh.revisions, graphs:2}}
    expect(gate.receipt({lease:'second', recovery:changed})).toBeUndefined()
    expect(gate.snapshot({joining:true, annotationLease:'second', recovery:fresh})).toEqual({settled:true, proof:changed})
    expect(gate.snapshot({recovery:fresh})).toEqual({settled:true, proof:fresh})
    expect(gate.snapshot({annotationLease:'legacy', recovery:fresh})).toEqual({settled:true, proof:fresh})
    expect(gate.receipt({lease:'different', recovery:changed})).toBeUndefined()
    expect(gate.snapshot({joining:true, annotationLease:'third', recovery:fresh})).toEqual({settled:false, proof:fresh})
  })

  it('retiring a socket clears old early or completed receipts before another join', () => {
    const gate = createJoinRecoveryGate()
    gate.snapshot({joining:true,annotationLease:'old',recovery:fresh})
    gate.reset()
    expect(gate.receipt({lease:'old',recovery:fresh})).toBeUndefined()
    expect(gate.snapshot({joining:true,annotationLease:'new',recovery:fresh})).toEqual({settled:false,proof:fresh})
    expect(gate.receipt({lease:'old',recovery:fresh})).toBeUndefined()
    expect(gate.receipt({lease:'new',recovery:fresh})).toEqual({settled:true,proof:fresh})
    gate.reset()
    expect(gate.snapshot({joining:true,annotationLease:'third',recovery:fresh})).toEqual({settled:false,proof:fresh})
    expect(gate.receipt({lease:'new',recovery:fresh})).toBeUndefined()
  })

  it('offers the own-board list only to signed-in accounts', () => {
    expect(dashboard).toMatch(/!isAuthenticated[\s\S]*Sign in to see your work[\s\S]*<SavedLessonsPanel/)
    expect(lessonsPanel).toContain('fetchMyLessons()')
  })
})

describe('the save workflow is honest about failure', () => {
  it('waits for the server before it can say "Saved"', () => {
    // `saved` is only produced by the reducer, never by the request starting.
    expect(hook).toContain('markLessonSaved')
    expect(hook).toContain('markLessonSaving')
    expect(payloadModule).toContain("case 'saved':")
  })

  it('asks twice before discarding local work or overwriting a newer copy', () => {
    expect(banner).toContain('Confirm: discard my board')
    expect(banner).toContain('Confirm: overwrite saved copy')
    // A fresh failure cannot inherit a half-pressed confirmation.
    expect(banner).toContain('stateKey')
  })

  it('stops the autosave loop when the base revision is stale', () => {
    expect(hook).toContain('autosave.cancel()')
    expect(hook).toContain('markLessonConflict')
  })

  it('pauses autosave until the stored revision is known', () => {
    expect(hook).toContain("if (loadStatusRef.current !== 'ready') return")
  })
})

describe('restoring a saved lesson', () => {
  it('applies the canonical copy instead of waiting for an empty live snapshot', () => {
    expect(classroomPage).toContain('pendingLessonRestoreRef')
    expect(classroomPage).toContain('syncController.forceApply(api, scene.elements)')
  })

  it('ignores an empty live snapshot right after a restore', () => {
    expect(classroomPage).toContain('shouldIgnoreEmptySnapshot()')
    expect(classroomPage).toContain('noteSnapshotContent(')
  })

  it('re-seeds the live room from the restored board as an acknowledged replacement', () => {
    expect(classroomPage).toContain('syncController.requestReplacement(')
    expect(classroomPage).toContain("'restore'")
    expect(classroomPage).toContain('sendBoardUpdate([...elementsToSend], meta)')
  })

  it('adopts the restored signature so the restore is not saved again', () => {
    const sig=createLessonIdentity(),disk={...emptyScene(),elements:[{id:'a',type:'text',text:'A',version:1}]}
    const result=planLessonRecovery(emptyScene(),disk,1,fresh,(a,b)=>sig(a)===sig(b))
    expect(sig(result.scene)).toEqual(sig(disk));expect(result.restore).toEqual(['elements'])
  })

  it('updates the equations mirror before the scene is applied', () => {
    // `forceApply` fires Excalidraw's onChange synchronously. If the mirror still
    // held the pre-restore equations, that notification would schedule a save
    // without them — reopening a lesson used to write a board with 0 equations.
    const start = classroomPage.indexOf('const applyRestoredSceneToBoard')
    const body = classroomPage.slice(start, classroomPage.indexOf('const handleRestoredLesson', start))
    const mirror = body.indexOf('equationsRef.current =')
    const apply = body.indexOf('syncController.forceApply(')
    expect(mirror).toBeGreaterThan(-1)
    expect(apply).toBeGreaterThan(-1)
    expect(mirror).toBeLessThan(apply)
  })

  it('publishes restored equations to the live room', () => {
    // Equations are a separate server-side list. Pushing only the elements left
    // the live room equation-less, and the next "keep live board" save erased
    // them from the lesson.
    const start = classroomPage.indexOf('const applyRestoredSceneToBoard')
    const body = classroomPage.slice(start, classroomPage.indexOf('const handleRestoredLesson', start))
    expect(body).toContain('sendEquationCreated')

    const upload = classroomPage.slice(
      classroomPage.indexOf('const handleUploadLocalBoard'),
      classroomPage.indexOf('const handleRetrySync'),
    )
    expect(upload).toContain('sendEquationCreated')
  })

  it('adopts stored equations when the live board outlived the equation layer', () => {
    const sig=createLessonIdentity(),live={...emptyScene(),elements:[{id:'a',type:'text',text:'A',version:1}]}
    const disk={...live,equations:[{id:'e',type:'equation' as const,latex:'x',x:0,y:0,scale:1,rotation:0}]}
    const result=planLessonRecovery(live,disk,1,fresh,(a,b)=>sig(a)===sig(b))
    expect(result.restore).toEqual(['equations']);expect(result.scene).toEqual(disk)
  })

  it('does not start saving until the board itself is mounted', () => {
    // A restore queued behind an unmounted board would otherwise be preceded by
    // a save of the empty scene.
    expect(classroomPage).toContain('enabled: canPersist && liveStateSettled && excalidrawAPI !== null')
  })
})

describe('transient collaboration state stays out of the lesson', () => {
  it('builds the payload from board content only', () => {
    const start = payloadModule.indexOf('export function buildLessonPayload')
    const body = payloadModule.slice(start, payloadModule.indexOf('export type', start))
    expect(start).toBeGreaterThan(-1)
    expect(body).toContain('elements')
    expect(body).toContain('equations')
    expect(body).toContain('notes')
    expect(body).toContain('baseRevision')
    // No route for cursors, hand raises or presence into a stored lesson.
    expect(body).not.toMatch(/handRequests|cursors|presence|onlineUserIds/)
  })

  it('keeps the student laser-only default, still gated by the permission', () => {
    const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
    expect(wrapper).toContain('if (viewModeEnabled || canEdit) return')
    expect(wrapper).toContain("const nativeTool = canUseLaser && tool === 'laser' ? 'laser' : 'hand'")
    expect(read('pages/ClassroomPage.tsx')).toContain('canUseLaser={canViewerHighlight}')
  })
})

describe('the lessons list has every state', () => {
  it('covers loading, empty, error and retry', () => {
    expect(lessonsPanel).toContain("status === 'loading'")
    expect(lessonsPanel).toContain("status === 'error'")
    expect(lessonsPanel).toContain('lessons.length === 0')
    expect(lessonsPanel).toContain('Retry')
  })

  it('links each saved lesson to its classroom for reopening', () => {
    expect(lessonsPanel).toContain('/classroom/${encodeURIComponent(lesson.roomCode)}')
  })
})

describe('autosave is wired to real board changes', () => {
  it('notifies on scene changes even when the socket is down', () => {
    const sceneHandler = classroomPage.slice(
      classroomPage.indexOf('const handleSceneChange'),
      classroomPage.indexOf('const updateMyHighlights'),
    )
    const notifyIndex = sceneHandler.indexOf('notifyLessonChange()')
    const socketGuardIndex = sceneHandler.indexOf('!wsClientRef.current')
    expect(notifyIndex).toBeGreaterThan(-1)
    expect(notifyIndex).toBeLessThan(socketGuardIndex)
  })

  it('notifies when equations change', () => {
    expect(classroomPage).toContain('notifyLessonChange()')
    expect(classroomPage).toMatch(/\[equations, notifyLessonChange\]/)
  })

  it('flushes before deliberate navigation and before ending a session', () => {
    expect(classroomPage).toContain('flushLesson()')
    expect(classroomPage).toContain('await Promise.race([')
    expect(hook).toContain("window.addEventListener('pagehide'")
  })
})
