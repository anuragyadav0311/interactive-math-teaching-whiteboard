import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { GRAPH3D_LIMITS, OBJECT_VARIABLES, type Object3DKind } from '../../graph3d/limits.ts'
import {
  KIND_HINT,
  KIND_LABEL,
  OBJECT_KINDS,
  SCENE_TEMPLATES,
  addObject,
  addTemplateObject,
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
  setSampling,
  setSliceValue,
  addSlice,
  removeSlice,
  setSurfaceDomain,
  updateParameter,
} from '../../graph3d/editorModel.ts'
import {
  DEFAULT_SCENE_AXES,
  DEFAULT_SCENE_CAMERA,
  newScene3DId,
  validateScene,
  type Scene3DSpec,
  type SceneObject,
} from '../../graph3d/spec.ts'
import { CURVE_COLORS } from '../../graph/spec.ts'
import { fitToRange } from '../../graph3d/camera.ts'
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
  /**
   * The object kind to start a new scene with.
   *
   * The chooser already asked what the user is adding, so the editor opens with
   * that object present and valid. Opening on an empty scene meant the first
   * thing a newcomer saw was "A scene needs at least one object" — an error
   * about a mistake they had not made.
   */
  initialKind?: Object3DKind | null
  onSave: (spec: Scene3DSpec) => void
  onClose: () => void
}

export function Graph3DEditor({
  open,
  initialSpec,
  initialKind = null,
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
          key={`${initialSpec?.id ?? 'new'}:${initialKind ?? ''}`}
          initialSpec={initialSpec}
          initialKind={initialKind}
          onSave={onSave}
          onCancel={() => dialogRef.current?.close()}
        />
      ) : null}
    </dialog>
  )
}

interface Graph3DEditorFormProps {
  initialSpec: Scene3DSpec | null
  initialKind: Object3DKind | null
  onSave: (spec: Scene3DSpec) => void
  onCancel: () => void
}

function Graph3DEditorForm({ initialSpec, initialKind, onSave, onCancel }: Graph3DEditorFormProps) {
  const [draft, setDraft] = useState<Scene3DSpec>(() => {
    if (initialSpec) return structuredClone(initialSpec)
    const blank = createBlankScene()
    // A new scene starts with the object the chooser asked for, already valid.
    return initialKind ? addObject(blank, initialKind) : blank
  })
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

            {draft.definition.objects.length === 0 ? (
              <div className="graph-examples" role="group" aria-label="Start from an example">
                <p className="graph-editor-note">
                  Nothing here yet. Start from an example, or add an empty object below.
                </p>
                <div className="graph-template-row">
                  {SCENE_TEMPLATES.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      className="graph-template-chip"
                      title={template.note}
                      onClick={() => setDraft(addTemplateObject(draft, template))}
                    >
                      {template.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="graph-examples" role="group" aria-label="Add another object">
                <p className="graph-editor-note">Add another object to this scene:</p>
                <div className="graph-template-row">
                  {SCENE_TEMPLATES.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      className="graph-template-chip"
                      title={template.note}
                      onClick={() => setDraft(addTemplateObject(draft, template))}
                    >
                      + {template.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="graph-template-row" role="group" aria-label="Add an empty object">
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
          <details className="graph-advanced">
            <summary>Range and axes</summary>
          <fieldset className="graph-fieldset">
            <legend>Visible range</legend>
            <p className="graph-editor-note">
              The range is what you can see, not what the function is. Panning and zooming
              change the camera; they never change a domain.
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
          </details>

          {/* ------------------------------------------------- parameters */}
          <details className="graph-advanced">
            <summary>Parameters and sliders</summary>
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
          </details>

          {/* ------------------------------------------------------ slices */}
          <details className="graph-advanced">
            <summary>Cross-sections</summary>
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
          </details>
        </div>

        <aside className="graph-editor-preview" aria-label="3D preview">
          {previewable ? (
            // The viewport positions itself absolutely inside its parent, which
            // is what lets the card fill its body. Without a sized frame here it
            // collapsed to zero height and the preview was invisible — hidden
            // until now because the "fix the errors" message was what gave the
            // panel its height.
            <div className="graph-editor-preview-frame">
              <Graph3DCanvas
                definition={draft.definition}
                // Framed to the scene's range, not to the saved camera: a
                // preview that opens cropped shows a fragment of the object
                // rather than the object. The saved camera is untouched — this
                // is what the preview looks through, not what the card will.
                camera={fitToRange(draft.definition.range, draft.definition.camera)}
                onCameraChange={() => {}}
                onPick={() => {}}
              />
            </div>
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
 * A blank scene for the "Add" dialog.
 *
 * It starts with no objects on purpose: the dialog asks the teacher what to draw
 * rather than opening with a canned paraboloid they would then have to replace. The
 * id comes from the same helper the board uses, so the server's id pattern is
 * satisfied by construction.
 */
function createBlankScene(): Scene3DSpec {
  return {
    id: newScene3DId(),
    schemaVersion: 1,
    kind: 'scene-3d',
    definition: {
      range: { x: { min: -3, max: 3 }, y: { min: -3, max: 3 }, z: { min: -2, max: 10 } },
      parameters: [],
      objects: [],
      camera: { ...DEFAULT_SCENE_CAMERA },
      axes: { ...DEFAULT_SCENE_AXES },
      slices: [],
    },
    placement: { x: 80, y: 80, width: 520, height: 420, zIndex: 10 },
  }
}
