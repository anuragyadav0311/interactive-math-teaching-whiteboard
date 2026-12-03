import { useCallback, useEffect, useState } from 'react'
import { RouterLink } from '../../router/Link.tsx'
import { duplicateRoomLesson, fetchMyLessons } from '../../services/lessons.ts'
import type { LessonSummary } from '../../types/lesson.ts'

type PanelStatus = 'loading' | 'ready' | 'error'

function formatSavedAt(value: string | null): string {
  if (!value) return 'not saved yet'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'not saved yet'
  return date.toLocaleString()
}

/**
 * Saved lessons for the classrooms this teacher owns.
 *
 * The list is the entry point for reopening work: opening a lesson is just
 * opening its classroom, where the board is restored from the canonical copy.
 * Loading, empty, error and retry are all explicit — an empty list never looks
 * like a failure, and a failure never looks empty.
 */
export function SavedLessonsPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const [status, setStatus] = useState<PanelStatus>('loading')
  const [lessons, setLessons] = useState<LessonSummary[]>([])
  const [error, setError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [duplicating, setDuplicating] = useState<string | null>(null)
  const [duplicateError, setDuplicateError] = useState('')

  const load = useCallback(() => {
    // Status is set by the action that starts a load, not inside the effect:
    // the effect only reports the outcome.
    setStatus('loading')
    setError('')
    setReloadToken((token) => token + 1)
  }, [])

  useEffect(() => {
    let active = true
    void fetchMyLessons()
      .then((items) => {
        if (!active) return
        setLessons(items)
        setStatus('ready')
      })
      .catch((cause: unknown) => {
        if (!active) return
        setStatus('error')
        setError(
          cause instanceof Error && cause.message
            ? cause.message
            : 'Could not load your saved lessons.',
        )
      })
    return () => {
      active = false
    }
  }, [refreshKey, reloadToken])

  const duplicate = async (lesson: LessonSummary) => {
    setDuplicating(lesson.roomCode)
    setDuplicateError('')
    try {
      await duplicateRoomLesson(lesson.roomCode)
      // The copy is a new room, so the list is the honest way to show it.
      setReloadToken((token) => token + 1)
    } catch (cause) {
      setDuplicateError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'Could not copy this lesson.',
      )
    } finally {
      setDuplicating(null)
    }
  }

  return (
    <section className="saved-lessons" aria-labelledby="saved-lessons-heading">
      <div className="saved-lessons-header">
        <div>
          <h2 id="saved-lessons-heading">Saved lessons</h2>
          <p className="muted-copy">
            Boards are saved automatically while you teach. Open one to pick up
            where you left off.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-xs"
          onClick={load}
          disabled={status === 'loading'}
        >
          Refresh
        </button>
      </div>

      {status === 'loading' ? (
        <ul className="lesson-list" aria-hidden="true">
          {[0, 1].map((index) => (
            <li key={index} className="lesson-row lesson-row-skeleton">
              <span className="skeleton-line skeleton-line-sm" />
              <span className="skeleton-line" />
            </li>
          ))}
        </ul>
      ) : null}

      {status === 'error' ? (
        <div className="lesson-list-message" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn-secondary btn-xs" onClick={load}>
            Retry
          </button>
        </div>
      ) : null}

      {status === 'ready' && lessons.length === 0 ? (
        <div className="lesson-list-message">
          <p>
            No saved lessons yet. Open a classroom and draw — the board saves
            itself.
          </p>
        </div>
      ) : null}

      {duplicateError ? (
        <p className="lesson-list-error" role="alert">
          {duplicateError}
        </p>
      ) : null}

      {status === 'ready' && lessons.length > 0 ? (
        <ul className="lesson-list">
          {lessons.map((lesson) => (
            <li key={lesson.id} className="lesson-row">
              <div className="lesson-row-main">
                <h3 className="lesson-row-title">{lesson.title}</h3>
                <p className="lesson-row-meta">
                  Room {lesson.roomCode} · revision {lesson.revision} ·{' '}
                  {lesson.elementCount} element
                  {lesson.elementCount === 1 ? '' : 's'} · saved{' '}
                  {formatSavedAt(lesson.updatedAt)}
                </p>
              </div>
              <div className="lesson-row-actions">
                <RouterLink
                  to={`/classroom/${encodeURIComponent(lesson.roomCode)}`}
                  className="btn btn-secondary btn-xs"
                  aria-label={`Open saved lesson ${lesson.title}`}
                >
                  Open
                </RouterLink>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => void duplicate(lesson)}
                  disabled={duplicating !== null}
                  aria-busy={duplicating === lesson.roomCode}
                  aria-label={`Duplicate saved lesson ${lesson.title}`}
                >
                  {duplicating === lesson.roomCode ? 'Copying…' : 'Duplicate'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
