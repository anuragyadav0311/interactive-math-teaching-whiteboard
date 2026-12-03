import {
  describeLessonSave,
  type LessonSaveState,
} from '../../store/lessonPersistence.ts'

interface LessonSaveStatusProps {
  state: LessonSaveState
  onSaveNow: () => void
}

/**
 * The teacher's "is my work saved?" answer.
 *
 * The wording comes from `describeLessonSave`, so "Saved" is only ever shown
 * after a confirmed write. The pill is a polite live region: the label changes
 * from "Saving…" to "Saved" without stealing focus from the board.
 */
export function LessonSaveStatus({ state, onSaveNow }: LessonSaveStatusProps) {
  const description = describeLessonSave(state)

  return (
    <div className="lesson-save">
      <span
        className={`lesson-save-pill tone-${description.tone}`}
        role="status"
        aria-live="polite"
        title={description.detail}
      >
        <span
          className={`status-dot lesson-save-dot dot-${state.status}`}
          aria-hidden="true"
        />
        <span className="lesson-save-label">{description.label}</span>
      </span>
      {description.canSaveNow ? (
        <button
          type="button"
          className="btn btn-secondary btn-xs lesson-save-now"
          onClick={onSaveNow}
        >
          Save now
        </button>
      ) : null}
    </div>
  )
}
