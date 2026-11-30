import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  getLesson,
  listRoomLessons,
  loadLessonIntoRoom,
  saveLesson,
  type LessonRecord,
  type LessonSummary,
} from '../../services/lessons.ts'
import type { EquationObject, Graph3DObject } from '../../types/board.ts'

interface LessonDialogProps {
  open: boolean
  roomCode: string
  roomName: string
  isAuthenticated: boolean
  canWrite: boolean
  getBoardElements: () => unknown[]
  equations: EquationObject[]
  graph3d: Graph3DObject
  hasGraph3d: boolean
  onApplyLesson: (lesson: LessonRecord) => void
  onClose: () => void
}

const DEMO_LESSONS_STORAGE_KEY = 'math-classroom-demo-lessons-v1'

function loadDemoLessons(roomCode: string): LessonRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(DEMO_LESSONS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as LessonRecord[]
    return Array.isArray(parsed)
      ? parsed.filter((item) => item.room_code === roomCode)
      : []
  } catch {
    return []
  }
}

function saveDemoLessonRecord(record: LessonRecord): void {
  if (typeof window === 'undefined') return
  try {
    const raw = window.localStorage.getItem(DEMO_LESSONS_STORAGE_KEY)
    const existing = raw ? (JSON.parse(raw) as LessonRecord[]) : []
    const next = [record, ...(Array.isArray(existing) ? existing : [])]
    window.localStorage.setItem(DEMO_LESSONS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota errors
  }
}

export function LessonDialog({
  open,
  roomCode,
  roomName,
  isAuthenticated,
  canWrite,
  getBoardElements,
  equations,
  graph3d,
  hasGraph3d,
  onApplyLesson,
  onClose,
}: LessonDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const titleInputId = useId()
  const notesInputId = useId()

  const [lessonTitle, setLessonTitle] = useState(`${roomName} — Lesson`)
  const [notes, setNotes] = useState('')
  const [lessons, setLessons] = useState<LessonSummary[]>([])
  const [isLoadingList, setIsLoadingList] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [loadingLessonId, setLoadingLessonId] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) {
        dialog.showModal()
      }
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleClose = () => {
      dialog.returnValue = ''
      setStatusMessage('')
      setErrorMessage('')
      onClose()
    }
    dialog.addEventListener('close', handleClose)

    let pressedOutside = false
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect()
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
    }

    const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype
    const onPointerDown = (event: PointerEvent) => {
      if (supportsClosedBy) return
      pressedOutside = isOutside(event)
    }
    const onPointerUp = (event: PointerEvent) => {
      if (supportsClosedBy) return
      if (pressedOutside && isOutside(event)) {
        dialog.close()
      }
      pressedOutside = false
    }

    dialog.addEventListener('pointerdown', onPointerDown)
    dialog.addEventListener('pointerup', onPointerUp)

    return () => {
      dialog.removeEventListener('close', handleClose)
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
    }
  }, [onClose])

  useEffect(() => {
    if (!open) return
    let active = true

    const loadList = async () => {
      setErrorMessage('')
      if (!isAuthenticated) {
        const demoRecords = loadDemoLessons(roomCode)
        if (active) {
          setLessons(
            demoRecords.map((r) => ({
              id: r.id,
              room_id: r.room_id,
              title: r.title,
              created_by: r.created_by,
              equation_count: r.equations.length,
              graph_count: r.graphs.length,
              element_count: r.board_state.length,
              notes: r.notes,
              created_at: r.created_at,
            })),
          )
        }
        return
      }

      setIsLoadingList(true)
      try {
        const list = await listRoomLessons(roomCode)
        if (active) setLessons(list)
      } catch (err) {
        if (active) {
          setErrorMessage(
            err instanceof Error ? err.message : 'Unable to load saved lessons.',
          )
        }
      } finally {
        if (active) setIsLoadingList(false)
      }
    }

    void loadList()
    return () => {
      active = false
    }
  }, [open, isAuthenticated, roomCode])

  const handleSaveSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!canWrite || isSaving) return

    const cleanTitle = lessonTitle.trim()
    if (!cleanTitle) {
      setErrorMessage('Please enter a lesson title.')
      return
    }

    const boardElements = getBoardElements()
    const graphsPayload = hasGraph3d ? [graph3d] : []

    setIsSaving(true)
    setErrorMessage('')
    setStatusMessage('')

    try {
      if (!isAuthenticated) {
        const demoRecord: LessonRecord = {
          id: crypto.randomUUID(),
          room_id: roomCode,
          room_code: roomCode,
          title: cleanTitle,
          created_by: 'demo',
          board_state: boardElements,
          equations,
          graphs: graphsPayload,
          notes: notes.trim(),
          created_at: new Date().toISOString(),
        }
        saveDemoLessonRecord(demoRecord)
        setLessons((prev) => [
          {
            id: demoRecord.id,
            room_id: demoRecord.room_id,
            title: demoRecord.title,
            created_by: demoRecord.created_by,
            equation_count: demoRecord.equations.length,
            graph_count: demoRecord.graphs.length,
            element_count: demoRecord.board_state.length,
            notes: demoRecord.notes,
            created_at: demoRecord.created_at,
          },
          ...prev,
        ])
        setStatusMessage(`Saved "${cleanTitle}" locally (Demo Mode).`)
        return
      }

      const saved = await saveLesson({
        room_id: roomCode,
        title: cleanTitle,
        board_state: boardElements,
        equations,
        graphs: graphsPayload,
        notes: notes.trim(),
      })

      setLessons((prev) => [
        {
          id: saved.id,
          room_id: saved.room_id,
          title: saved.title,
          created_by: saved.created_by,
          equation_count: saved.equations.length,
          graph_count: saved.graphs.length,
          element_count: saved.board_state.length,
          notes: saved.notes,
          created_at: saved.created_at,
        },
        ...prev,
      ])
      setStatusMessage(`Saved lesson "${saved.title}".`)
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to save lesson.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  const handleLoadLesson = async (lessonId: string) => {
    setLoadingLessonId(lessonId)
    setErrorMessage('')
    setStatusMessage('')
    try {
      let loaded: LessonRecord
      if (!isAuthenticated) {
        const found = loadDemoLessons(roomCode).find((item) => item.id === lessonId)
        if (!found) throw new Error('Saved lesson not found.')
        loaded = found
      } else if (canWrite) {
        loaded = await loadLessonIntoRoom(lessonId)
      } else {
        loaded = await getLesson(lessonId)
      }
      onApplyLesson(loaded)
      onClose()
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load lesson.',
      )
    } finally {
      setLoadingLessonId(null)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="classroom-dialog lesson-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-surface">
        <div className="dialog-header">
          <h1 id={titleId}>Lessons & Snapshots</h1>
          <p className="muted-copy">
            Save or reload Excalidraw strokes, equations, 3D graphs, and teaching notes.
          </p>
        </div>

        {canWrite ? (
          <form className="stacked-form" onSubmit={handleSaveSubmit}>
            <div className="field-group">
              <label htmlFor={titleInputId}>Lesson title</label>
              <input
                id={titleInputId}
                type="text"
                className="field-input"
                value={lessonTitle}
                onChange={(e) => setLessonTitle(e.target.value)}
                maxLength={160}
                autoFocus
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor={notesInputId}>Teacher notes</label>
              <textarea
                id={notesInputId}
                rows={2}
                className="field-input lesson-notes-input"
                placeholder="Key definitions, homework, or partial derivative takeaways…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={10000}
              />
            </div>

            <div className="lesson-save-row">
              <span className="field-hint">
                Includes {equations.length} equation(s)
                {hasGraph3d ? ' · 1 3D graph' : ''}
              </span>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={isSaving}
              >
                {isSaving ? 'Saving…' : 'Save Lesson'}
              </button>
            </div>
          </form>
        ) : null}

        {errorMessage ? (
          <p role="alert" className="error-banner">
            {errorMessage}
          </p>
        ) : null}

        {statusMessage ? (
          <p role="status" className="dialog-status-line">
            {statusMessage}
          </p>
        ) : null}

        <div className="lesson-list-section">
          <h2 className="roster-heading">Saved Lessons ({lessons.length})</h2>
          {isLoadingList ? (
            <p className="muted-copy">Loading saved lessons…</p>
          ) : lessons.length === 0 ? (
            <p className="empty-roster-copy">
              No lessons saved in this classroom yet.
            </p>
          ) : (
            <ul className="lesson-list">
              {lessons.map((item) => (
                <li key={item.id} className="lesson-list-item">
                  <div className="lesson-item-info">
                    <strong>{item.title}</strong>
                    <span className="lesson-item-meta">
                      {item.element_count} drawings · {item.equation_count} equations ·{' '}
                      {item.graph_count} 3D graph(s)
                    </span>
                    {item.notes ? (
                      <p className="lesson-item-notes">{item.notes}</p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    disabled={loadingLessonId === item.id}
                    onClick={() => void handleLoadLesson(item.id)}
                  >
                    {loadingLessonId === item.id ? 'Loading…' : 'Load'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form method="dialog" className="dialog-footer">
          <button type="submit" value="close" className="btn btn-secondary">
            Close
          </button>
        </form>
      </div>
    </dialog>
  )
}
