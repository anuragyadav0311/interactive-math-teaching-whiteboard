import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { GRAPH3D_LIMITS, OBJECT_VARIABLES } from '../../graph3d/limits.ts'
import {
  KIND_HINT,
  KIND_LABEL,
  OBJECT_KINDS,
  addObject,
  addParameter,
  removeObject,
  removeParameter,
  renameParameter,
  setAxes,
  setCurveInterval,
  setObjectExpression,
  setObjectStyle,
  setParameterValue,
  setRange,
  setRangeMode,
  setSampling,
  setSliceValue,
  addSlice,
  removeSlice,
  setSurfaceDomain,
  updateParameter,
} from '../../graph3d/editorModel.ts'
import {
  validateScene,
  type Scene3DSpec,
  type SceneObject,
  type ScenePlacement,
} from '../../graph3d/spec.ts'
import { createBlankScene } from '../../graph3d/editorModel.ts'
import type { RangeMode } from '../../types/graph.ts'
import { CURVE_COLORS } from '../../graph/spec.ts'
import { Graph3DCanvas } from './Graph3DCanvas.tsx'

/**
 * The 3D scene editor.
 *
 * One dialog for create and edit, owning a draft and nothing else — the same shape
 * as the 2D editor, and for the same reason: the board is updated by the caller on
 * save, so cancelling leaves no trace.
 *
 * **The preview is the same component the card uses.** There is no "preview mode"
 * renderer, so what the editor shows and what the board shows cannot diverge. The
 * preview only appears once the draft validates, because a WebGL context spent on a
 * scene the server would refuse is a context spent for nothing.
 *
 * **Errors are attached to fields, not listed at the bottom.** A teacher typing
 * `sin(x` needs the error under that input, with the server's own message, not a
 * summary that makes them hunt. The validator here is the client one — the server's
 * verdict still wins on save, and that is stated in the dialog rather than hidden.
 */

interface Graph3DEditorProps {
  open: boolean
  /** `null` creates a new scene. */
  initialSpec: Scene3DSpec | null
  /** How many cards are already on the board, so a new scene cascades clear of them. */
  nextIndex?: number
  /** Where a new scene should open, so it lands inside the visible board. */
  newPlacement?: Partial<ScenePlacement>
  onSave: (spec: Scene3DSpec) => void
  onClose: () => void
}

export function Graph3DEditor({
  open,
  initialSpec,
  nextIndex,
  newPlacement,
  onSave,
  onClose,
}: Graph3DEditorProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const handleClose = () => onCloseRef.current()
    dialog.addEventListener('close', handleClose)
    return () => dialog.removeEventListener('close', handleClose)
  }, [])

  return (
    <dialog ref={dialogRef} className="classroom-dialog graph-editor-dialog" closedby="any">
      {open ? (
        // Keyed so opening the dialog for a different scene remounts with a fresh
        // draft, rather than resetting state in an effect and rendering one frame of
        // the previous scene.
        <Graph3DEditorForm
          key={initialSpec?.id ?? 'new'}
          initialSpec={initialSpec}
          nextIndex={nextIndex}
          newPlacement={newPlacement}
          onSave={onSave}
          onCancel={() => dialogRef.current?.close()}
        />
      ) : null}
    </dialog>
  )
}

interface Graph3DEditorFormProps {
  initialSpec: Scene3DSpec | null
  nextIndex?: number
  newPlacement?: Partial<ScenePlacement>
  onSave: (spec: Scene3DSpec) => void
  onCancel: () => void
}

function Graph3DEditorForm({
  initialSpec,
  nextIndex,
  newPlacement,
  onSave,
  onCancel,
}: Graph3DEditorFormProps) {
  const [draft, setDraft] = useState<Scene3DSpec>(() =>
    initialSpec ? structuredClone(initialSpec) : createBlankScene(nextIndex, newPlacement),
  )
  const errors = useMemo(() => validateScene(draft), [draft])
  const previewable = errors.length === 0

  /** Errors whose path is exactly this field, or nested under it. */
  const errorsAt = (path: string) =>
    errors.filter((error) => error.path === path || error.path.startsWith(`${path}.`))

  const objectsError = errorsAt('scene.definition.objects')
  const parametersError = errorsAt('scene.definition.parameters')

  return (
    <form
      className="graph-editor-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (errors.length === 0) onSave(draft)
      }}
    >
      <header className="graph-editor-header">
        <h2>{initialSpec ? 'Edit 3D graph' : 'Add 3D graph'}</h2>
        <p className="graph-editor-subtitle">
          Write mathematics, not code. Only numbers, {OBJECT_VARIABLES.surface.join(', ')},{' '}
          {OBJECT_VARIABLES.curve.join(', ')}, declared parameters, <code>pi</code>, <code>e</code>{' '}
          and the listed functions are allowed.
        </p>
      </header>

      <div className="graph-editor-body">
        <div className="graph-editor-fields">
          {/* ---------------------------------------------------- objects */}
          <fieldset className="graph-fieldset">
            <legend>Objects</legend>

            {draft.definition.objects.map((object, index) => (
              <ObjectFields
                key={object.id}
                object={object}
                index={index}
                errorsAt={errorsAt}
                onChange={(next) => setDraft(next)}
                draft={draft}
              />
            ))}

            {objectsError.map((error) => (
              <p className="graph-field-error" role="alert" key={error.code + error.message}>
                {error.message}
              </p>
            ))}

            <div className="graph-template-row" role="group" aria-label="Add an object">
              {OBJECT_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className="btn btn-ghost btn-xs"
                  aria-label={`Add ${KIND_LABEL[kind].toLowerCase()}`}
                  disabled={
                    draft.definition.objects.length >= GRAPH3D_LIMITS.maxObjectsPerScene ||
                    (kind === 'surface' &&
                      draft.definition.objects.filter((entry) => entry.kind === 'surface').length >=
                        GRAPH3D_LIMITS.maxSurfacesPerScene)
                  }
                  onClick={() => setDraft(addObject(draft, kind))}
                >
                  + {KIND_LABEL[kind]}
                </button>
              ))}
            </div>
          </fieldset>

          {/* ------------------------------------------------------ range */}
          <fieldset className="graph-fieldset">
            <legend>Visible range</legend>
            <p className="graph-editor-note">
              The range is what you can see, not what the function is. Panning and zooming
              change the camera; they never change a domain.
            </p>
            <label className="graph-inline-field">
              <span>Range mode</span>
              <select
                className="graph-text-input"
                value={draft.definition.rangeMode ?? 'fixed'}
                onChange={(event) =>
                  setDraft(setRangeMode(draft, event.target.value as RangeMode))
                }
              >
                <option value="auto">Auto — frame the objects</option>
                <option value="fixed">Fixed — these bounds are the view</option>
                <option value="explore">Explore — resample as the camera moves</option>
              </select>
            </label>
            <p className="graph-field-hint">
              {draft.definition.rangeMode === 'explore'
                ? 'The camera follows where you go and the surfaces are resampled over what it can see, still inside each object’s declared domain.'
                : draft.definition.rangeMode === 'auto'
                  ? 'Cards open fitted to the objects that are defined; these bounds are the starting point.'
                  : 'The camera never leaves these bounds; the declared range is the sampled domain.'}
            </p>
            {(['x', 'y', 'z'] as const).map((axis) => (
              <div className="graph-field-pair" key={axis}>
                <NumberField
                  label={`${axis.toUpperCase()} minimum`}
                  value={draft.definition.range[axis].min}
                  onChange={(value) =>
                    setDraft(
                      setRange(draft, axis, { ...draft.definition.range[axis], min: value }),
                    )
                  }
                  error={errorsAt(`scene.definition.range.${axis}`)[0]}
                />
                <NumberField
                  label={`${axis.toUpperCase()} maximum`}
                  value={draft.definition.range[axis].max}
                  onChange={(value) =>
                    setDraft(
                      setRange(draft, axis, { ...draft.definition.range[axis], max: value }),
                    )
                  }
                />
              </div>
            ))}

            <div className="graph-checkbox-row" role="group" aria-label="Axes">
              <Checkbox
                label="Axes"
                checked={draft.definition.axes.show}
                onChange={(checked) => setDraft(setAxes(draft, { show: checked }))}
              />
              <Checkbox
                label="Grid"
                checked={draft.definition.axes.grid}
                onChange={(checked) => setDraft(setAxes(draft, { grid: checked }))}
              />
              <Checkbox
                label="Axis labels"
                checked={draft.definition.axes.labels}
                onChange={(checked) => setDraft(setAxes(draft, { labels: checked }))}
              />
              <Checkbox
                label="Tick marks"
                checked={draft.definition.axes.ticks}
                onChange={(checked) => setDraft(setAxes(draft, { ticks: checked }))}
              />
            </div>
          </fieldset>

          {/* ------------------------------------------------- parameters */}
          <fieldset className="graph-fieldset">
            <legend>Parameters</legend>
            <p className="graph-editor-note">
              A parameter is a named number. Changing one redraws the surface without making
              this a different graph.
            </p>

            {draft.definition.parameters.map((parameter, index) => (
              <div className="graph-parameter-row" key={`${parameter.name}-${index}`}>
                <label className="graph-field-label">
                  <span className="visually-hidden">Parameter {index + 1} name</span>
                  <input
                    className="graph-text-input"
                    value={parameter.name}
                    aria-label={`Parameter ${index + 1} name`}
                    onChange={(event) =>
                      setDraft(renameParameter(draft, index, event.target.value.trim()))
                    }
                  />
                </label>
                <NumberField
                  label={`Parameter ${parameter.name || index + 1} value`}
                  value={parameter.value}
                  step={parameter.step}
                  onChange={(value) => setDraft(setParameterValue(draft, parameter.name, value))}
                />
                <button
                  type="button"
                  className="graph-mini-btn"
                  aria-label={`Reset parameter ${parameter.name}`}
                  onClick={() =>
                    setDraft(
                      updateParameter(draft, index, { value: parameter.min ?? 1 }),
                    )
                  }
                >
                  Reset
                </button>
                <button
                  type="button"
                  className="graph-mini-btn is-danger"
                  aria-label={`Remove parameter ${parameter.name}`}
                  onClick={() => setDraft(removeParameter(draft, parameter.name))}
                >
                  ✕
                </button>
              </div>
            ))}

            {parametersError.map((error) => (
              <p className="graph-field-error" role="alert" key={error.code + error.message}>
                {error.message}
              </p>
            ))}

            <button
              type="button"
              className="btn btn-ghost btn-xs"
              disabled={draft.definition.parameters.length >= GRAPH3D_LIMITS.maxParameters}
              onClick={() => setDraft(addParameter(draft))}
            >
              + Parameter
            </button>
          </fieldset>

          {/* ------------------------------------------------------ slices */}
          <fieldset className="graph-fieldset">
            <legend>Slice planes</legend>
            <p className="graph-editor-note">
              A slice shows where a plane meets the surface. <code>x = c</code> and{' '}
              <code>y = c</code> sample the expression directly. <code>z = c</code> is approximated from the
              sampled grid, so it is as accurate as the surface resolution.
            </p>

            {(draft.definition.slices ?? []).map((slice, index) => (
              <div className="graph-parameter-row" key={slice.id}>
                <span className="graph3d-object-kind">{slice.axis} = c</span>
                <label className="graph-field-label graph3d-slice-value">
                  <span className="visually-hidden">Slice {index + 1} value</span>
                  <input
                    type="range"
                    min={draft.definition.range[slice.axis].min}
                    max={draft.definition.range[slice.axis].max}
                    step={(draft.definition.range[slice.axis].max - draft.definition.range[slice.axis].min) / 100}
                    value={slice.value}
                    aria-label={`Slice ${index + 1} value`}
                    onChange={(event) =>
                      setDraft(setSliceValue(draft, slice.id, Number(event.target.value)))
                    }
                  />
                </label>
                <NumberField
                  label={`Slice ${index + 1} exact value`}
                  value={slice.value}
                  onChange={(value) => setDraft(setSliceValue(draft, slice.id, value))}
                />
                <button
                  type="button"
                  className="graph-mini-btn is-danger"
                  aria-label={`Remove slice ${index + 1}`}
                  onClick={() => setDraft(removeSlice(draft, slice.id))}
                >
                  ✕
                </button>
              </div>
            ))}

            <div className="graph-template-row" role="group" aria-label="Add a slice plane">
              {(['x', 'y', 'z'] as const).map((axis) => (
                <button
                  key={axis}
                  type="button"
                  className="btn btn-ghost btn-xs"
                  aria-label={`Add slice ${axis} = c`}
                  disabled={(draft.definition.slices ?? []).length >= 4}
                  onClick={() => setDraft(addSlice(draft, axis))}
                >
                  + {axis} = c
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        <aside className="graph-editor-preview" aria-label="3D preview">
          {previewable ? (
            <Graph3DCanvas
              definition={draft.definition}
              camera={draft.definition.camera}
              onCameraChange={() => {}}
              onPick={() => {}}
            />
          ) : (
            <p className="graph-editor-preview-empty" role="status">
              Fix the errors below to see a preview.
            </p>
          )}
        </aside>
      </div>

      <footer className="graph-editor-actions">
        <p className="graph-editor-note" role="status">
          {errors.length === 0
            ? 'The server validates this scene again when it is saved.'
            : `${errors.length} problem${errors.length === 1 ? '' : 's'} to fix.`}
        </p>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={errors.length > 0}>
          {initialSpec ? 'Save changes' : 'Add graph'}
        </button>
      </footer>
    </form>
  )
}

// ---------------------------------------------------------------------------

interface ObjectFieldsProps {
  object: SceneObject
  index: number
  draft: Scene3DSpec
  errorsAt: (path: string) => ReturnType<typeof validateScene>
  onChange: (next: Scene3DSpec) => void
}

function ObjectFields({ object, index, draft, errorsAt, onChange }: ObjectFieldsProps) {
  const base = `scene.definition.objects.${index}`
  const variables = OBJECT_VARIABLES[object.kind]
  const expressionErrors = errorsAt(`${base}.expression`)
  const hint = variables.length > 0 ? `in ${variables.join(', ')}` : 'a constant'

  return (
    <div className="graph3d-object" data-graph3d-object={object.id}>
      <div className="graph3d-object-head">
        <span className="graph3d-object-kind">{KIND_LABEL[object.kind]}</span>
        <span className="graph3d-object-hint">{KIND_HINT[object.kind]}</span>
        <label className="graph-field-label">
          <span className="visually-hidden">Label for {KIND_LABEL[object.kind].toLowerCase()} {index + 1}</span>
          <input
            className="graph-text-input"
            value={object.label ?? ''}
            placeholder="Label"
            aria-label={`Label for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`}
            onChange={(event) =>
              onChange({ ...draft, definition: { ...draft.definition, objects: draft.definition.objects.map((entry) => entry.id === object.id ? { ...entry, label: event.target.value } : entry) } })
            }
          />
        </label>
        <button
          type="button"
          className="graph-mini-btn is-danger"
          aria-label={`Remove ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`}
          onClick={() => onChange(removeObject(draft, object.id))}
        >
          ✕
        </button>
      </div>

      {object.kind === 'surface' || object.kind === 'plane' ? (
        <ExpressionField
          label={`Expression for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1} (${hint})`}
          value={object.expression}
          onChange={(value) => onChange(setObjectExpression(draft, object.id, 'expression', value))}
          errors={expressionErrors}
        />
      ) : (
        <div className="graph-field-pair">
          {(['x', 'y', 'z'] as const).map((axis) => (
            <ExpressionField
              key={axis}
              label={`${axis}(t) for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1} (${hint})`}
              value={object[axis]}
              onChange={(value) => onChange(setObjectExpression(draft, object.id, axis, value))}
              errors={errorsAt(`${base}.${axis}`)}
            />
          ))}
        </div>
      )}

      {object.kind === 'plane' && expressionErrors.some(({ code }) => code === 'NON_AFFINE_PLANE') && (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => onChange({
            ...draft,
            definition: {
              ...draft.definition,
              objects: draft.definition.objects.map((entry) => entry.id === object.id
                ? { ...object, kind: 'surface', resolution: GRAPH3D_LIMITS.defaultResolution }
                : entry),
            },
          })}
        >
          Convert to surface
        </button>
      )}

      {object.kind === 'surface' || object.kind === 'plane' ? (
        <div className="graph-field-pair">
          <NumberField
            label={`X minimum for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`}
            value={object.domain.x.min}
            onChange={(value) =>
              onChange(setSurfaceDomain(draft, object.id, 'x', { ...object.domain.x, min: value }))
            }
            error={errorsAt(`${base}.domain.x`)[0]}
          />
          <NumberField
            label={`X maximum for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`}
            value={object.domain.x.max}
            onChange={(value) =>
              onChange(setSurfaceDomain(draft, object.id, 'x', { ...object.domain.x, max: value }))
            }
          />
          <NumberField
            label={`Y minimum for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`}
            value={object.domain.y.min}
            onChange={(value) =>
              onChange(setSurfaceDomain(draft, object.id, 'y', { ...object.domain.y, min: value }))
            }
            error={errorsAt(`${base}.domain.y`)[0]}
          />
          <NumberField
            label={`Y maximum for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`}
            value={object.domain.y.max}
            onChange={(value) =>
              onChange(setSurfaceDomain(draft, object.id, 'y', { ...object.domain.y, max: value }))
            }
          />
        </div>
      ) : null}

      {object.kind === 'curve' ? (
        <div className="graph-field-pair">
          <NumberField
            label={`t minimum for curve ${index + 1}`}
            value={object.tRange.min}
            onChange={(value) =>
              onChange(setCurveInterval(draft, object.id, { ...object.tRange, min: value }))
            }
            error={errorsAt(`${base}.tRange`)[0]}
          />
          <NumberField
            label={`t maximum for curve ${index + 1}`}
            value={object.tRange.max}
            onChange={(value) =>
              onChange(setCurveInterval(draft, object.id, { ...object.tRange, max: value }))
            }
          />
        </div>
      ) : null}

      {object.kind === 'surface' || object.kind === 'curve' ? (
        <div className="graph-field-pair">
          <NumberField
            label={`${object.kind === 'surface' ? 'Resolution' : 'Samples'} for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`}
            value={object.kind === 'surface' ? object.resolution : object.samples}
            onChange={(value) => onChange(setSampling(draft, object.id, value))}
            error={errorsAt(`${base}.${object.kind === 'surface' ? 'resolution' : 'samples'}`)[0]}
          />
          <div className="graph-colour-row" role="group" aria-label={`Colour for ${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`}>
            {CURVE_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={`graph-colour-swatch${object.style.color === color ? ' is-current' : ''}`}
                style={{ background: color }}
                aria-label={`Use colour ${color}`}
                aria-pressed={object.style.color === color}
                onClick={() => onChange(setObjectStyle(draft, object.id, { color }))}
              />
            ))}
          </div>
        </div>
      ) : null}

      {object.kind === 'surface' ? (
        <div className="graph-checkbox-row" role="group" aria-label={`Display for surface ${index + 1}`}>
          <Checkbox
            label="Wireframe"
            checked={object.style.wireframe}
            onChange={(checked) => onChange(setObjectStyle(draft, object.id, { wireframe: checked }))}
          />
          <label className="graph-field-label graph3d-opacity">
            <span>Opacity</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={object.style.opacity}
              aria-label={`Opacity for surface ${index + 1}`}
              onChange={(event) =>
                onChange(setObjectStyle(draft, object.id, { opacity: Number(event.target.value) }))
              }
            />
          </label>
        </div>
      ) : null}
    </div>
  )
}

function ExpressionField({
  label,
  value,
  onChange,
  errors,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  errors: ReturnType<typeof validateScene>
}) {
  const id = useId()
  const error = errors[0]
  return (
    <div className="graph-field">
      <label className="graph-field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={`graph-text-input graph-text-input-mono${error ? ' has-error' : ''}`}
        value={value}
        spellCheck={false}
        autoComplete="off"
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <p className="graph-field-error" id={`${id}-error`} role="alert">
          {error.message}
        </p>
      ) : null}
    </div>
  )
}

function NumberField({
  label,
  value,
  onChange,
  error,
  step,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  error?: { message: string; code: string }
  step?: number
}) {
  const id = useId()
  return (
    <div className="graph-field">
      <label className="graph-field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="number"
        className={`graph-text-input${error ? ' has-error' : ''}`}
        value={Number.isFinite(value) ? value : ''}
        step={step ?? 'any'}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        onChange={(event) => {
          const parsed = Number(event.target.value)
          // An empty or half-typed field must not become NaN in the draft, which
          // would fail validation for a reason the teacher cannot see.
          onChange(Number.isFinite(parsed) ? parsed : 0)
        }}
      />
      {error ? (
        <p className="graph-field-error" role="alert">
          {error.message}
        </p>
      ) : null}
    </div>
  )
}

function Checkbox({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="graph-checkbox">
      <input
        type="checkbox"
        checked={checked}
        aria-label={label}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  )
}

/**
 * A blank scene for the "Add" dialog is created by `createBlankScene` in
 * `graph3d/editorModel.ts`, where it can be tested without a dialog.
 */
