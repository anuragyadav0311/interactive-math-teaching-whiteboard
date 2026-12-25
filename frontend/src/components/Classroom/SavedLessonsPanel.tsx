import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { RouterLink } from '../../router/Link.tsx'
import { duplicateRoomLesson, fetchMyLessons } from '../../services/lessons.ts'
import type { LessonSummary } from '../../types/lesson.ts'

const SavedPracticeAction=import.meta.env.VITE_INKPLOT_ASSISTANCE_UI==='1'?lazy(()=>import('../../assistance/SavedPracticeAction.tsx')):null

function formatSavedAt(value: string | null): string {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : `Saved ${date.toLocaleDateString()}`
}

export function SavedLessonsPanel({ query, onDuplicate }: { query: string; onDuplicate: () => void }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [lessons, setLessons] = useState<LessonSummary[]>([])
  const [reload, setReload] = useState(0)
  const [duplicating, setDuplicating] = useState<string | null>(null)
  const [duplicateError, setDuplicateError] = useState('')
  const ongoing = useRef(false)

  useEffect(() => {
    let active = true
    void fetchMyLessons().then((items) => {
      if (active) { setLessons(items); setStatus('ready') }
    }, () => {
      if (active) setStatus('error')
    })
    return () => { active = false }
  }, [reload])

  const duplicate = async (lesson: LessonSummary) => {
    if (ongoing.current) return
    ongoing.current = true
    setDuplicating(lesson.roomCode)
    setDuplicateError('')
    try {
      await duplicateRoomLesson(lesson.roomCode)
      setReload((value) => value + 1)
      onDuplicate()
    } catch (cause) {
      setDuplicateError(cause instanceof Error ? cause.message : 'Could not duplicate this board.')
    } finally {
      ongoing.current = false
      setDuplicating(null)
    }
  }

  const matches = lessons.filter((lesson) =>
    [lesson.title, lesson.roomCode].some((value) => value.toLowerCase().includes(query)),
  )

  return (
    <section aria-label="Saved boards">
      {status === 'loading' ? <p className="product-state" role="status">Loading saved boards…</p> : null}
      {status === 'error' ? <div className="product-state">
        <p role="alert">Could not load saved boards.</p>
        <button type="button" className="btn btn-secondary"
          onClick={() => { setStatus('loading'); setReload((value) => value + 1) }}>Retry</button>
      </div> : null}
      {duplicateError ? <p className="error-banner" role="alert">{duplicateError}</p> : null}
      {status === 'ready' && matches.length === 0 ? <div className="product-state">
        <h2>{lessons.length === 0 ? 'No saved boards yet' : 'No matching boards'}</h2>
        <p className="muted-copy">{lessons.length === 0
          ? 'Your board saves as you work in a room you host.'
          : 'Try a different search.'}</p>
      </div> : null}
      {status === 'ready' && matches.length > 0 ? <ul className="product-list">
        {matches.map((lesson) => <li key={lesson.id} className="product-list-row saved-board-row">
          <div className="product-row-main">
            <h3>{lesson.title}</h3>
            <p className="muted-copy">{formatSavedAt(lesson.updatedAt)} · {lesson.roomCode}</p>
          </div>
          {/* Keep the ordinary action row byte-equivalent when the private build flag is off. */}
          {SavedPracticeAction ? <div className="product-row-actions">
            <RouterLink to={`/classroom/${encodeURIComponent(lesson.roomCode)}`}
              className="btn btn-secondary" aria-label={`Open saved board ${lesson.title}`}>Open board</RouterLink>
            <button type="button" className="btn btn-ghost" onClick={() => void duplicate(lesson)}
              disabled={duplicating !== null} aria-busy={duplicating === lesson.roomCode}
              aria-label={`Duplicate saved board ${lesson.title}`}>
              {duplicating === lesson.roomCode ? 'Copying…' : 'Duplicate'}
            </button>
            <Suspense fallback={null}><SavedPracticeAction roomId={lesson.roomCode}/></Suspense>
          </div> : <div className="product-row-actions">
            <RouterLink to={`/classroom/${encodeURIComponent(lesson.roomCode)}`}
              className="btn btn-secondary" aria-label={`Open saved board ${lesson.title}`}>Open board</RouterLink>
            <button type="button" className="btn btn-ghost" onClick={() => void duplicate(lesson)}
              disabled={duplicating !== null} aria-busy={duplicating === lesson.roomCode}
              aria-label={`Duplicate saved board ${lesson.title}`}>
              {duplicating === lesson.roomCode ? 'Copying…' : 'Duplicate'}
            </button>
          </div>}
        </li>)}
      </ul> : null}
    </section>
  )
}
