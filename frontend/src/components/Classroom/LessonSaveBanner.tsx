import { useState } from 'react'
import type { LessonSaveState } from '../../store/lessonPersistence.ts'

interface LessonSaveBannerProps {
  state: LessonSaveState
  /** Set when the stored copy could not be read at all. */
  loadError?: { message: string; onRetry: () => void } | null
  onRetrySave: () => void
  onReloadSaved: () => void
  onOverwriteSaved: () => void
}

type ArmedAction = 'reload' | 'overwrite' | null

/**
 * Failure and conflict recovery for the durable copy.
 *
 * Both destructive choices are two-step, and neither runs automatically: the
 * local board is never discarded on the user's behalf, and a newer stored copy
 * is never overwritten without an explicit second click.
 */
export function LessonSaveBanner({
  state,
  loadError = null,
  onRetrySave,
  onReloadSaved,
  onOverwriteSaved,
}: LessonSaveBannerProps) {
  // Arming is keyed to the exact failure being shown, so a new banner can never
  // inherit a stale confirmation. Derived during render — no effect needed.
  const stateKey = `${state.status}:${state.conflictRevision}:${state.message}`
  const [armedState, setArmedState] = useState<{
    key: string
    action: Exclude<ArmedAction, null>
  } | null>(null)
  const armed = armedState && armedState.key === stateKey ? armedState.action : null
  const arm = (action: Exclude<ArmedAction, null>) =>
    setArmedState({ key: stateKey, action })

  if (loadError) {
    return (
      <div className="lesson-save-banner tone-warn" role="alert">
        <strong>Could not check for a saved lesson</strong>
        <p>
          {loadError.message} Autosave stays paused until this succeeds, so nothing
          can overwrite a copy this page has not seen.
        </p>
        <div className="board-desync-actions">
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={loadError.onRetry}
          >
            Try again
          </button>
        </div>
      </div>
    )
  }

  if (state.status === 'failed') {
    return (
      <div className="lesson-save-banner tone-danger" role="alert">
        <strong>Your latest changes are not saved</strong>
        <p>
          {state.message} Your board is still here — nothing was erased. Retry the
          save, or replace this board with the saved copy.
        </p>
        <div className="board-desync-actions">
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={onRetrySave}
          >
            Retry save
          </button>
          <button
            type="button"
            className={
              armed === 'reload' ? 'btn btn-danger btn-xs' : 'btn btn-secondary btn-xs'
            }
            onClick={() => {
              if (armed !== 'reload') {
                arm('reload')
                return
              }
              setArmedState(null)
              onReloadSaved()
            }}
          >
            {armed === 'reload'
              ? 'Confirm: discard my board'
              : 'Reload saved copy'}
          </button>
        </div>
      </div>
    )
  }

  if (state.status === 'conflict') {
    return (
      <div className="lesson-save-banner tone-danger" role="alert">
        <strong>A newer saved copy exists</strong>
        <p>
          Revision {state.conflictRevision} was saved elsewhere, so this board can
          no longer be written over it silently. Your board is still here. Choose
          which copy to keep.
        </p>
        <div className="board-desync-actions">
          <button
            type="button"
            className={
              armed === 'overwrite' ? 'btn btn-danger btn-xs' : 'btn btn-primary btn-xs'
            }
            onClick={() => {
              if (armed !== 'overwrite') {
                arm('overwrite')
                return
              }
              setArmedState(null)
              onOverwriteSaved()
            }}
          >
            {armed === 'overwrite'
              ? 'Confirm: overwrite saved copy'
              : 'Keep my board'}
          </button>
          <button
            type="button"
            className={
              armed === 'reload' ? 'btn btn-danger btn-xs' : 'btn btn-secondary btn-xs'
            }
            onClick={() => {
              if (armed !== 'reload') {
                arm('reload')
                return
              }
              setArmedState(null)
              onReloadSaved()
            }}
          >
            {armed === 'reload'
              ? 'Confirm: discard my board'
              : 'Reload saved copy'}
          </button>
        </div>
      </div>
    )
  }

  return null
}
