import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {sceneAuthoringIssues,legacyNotationWarning} from '../../graph/authoring.ts'
import { ColourPicker } from '../ui/ColourPicker.tsx'
import { IconMenu } from '../ui/IconMenu.tsx'
import { HelpTip } from '../ui/HelpTip.tsx'
import { GRAPH3D_LIMITS, OBJECT_VARIABLES, type Object3DKind } from '../../graph3d/limits.ts'
import {
  KIND_LABEL,
  MAX_SLICES,
  addObject,
  addParameter,
  addSlice,
  changeObjectKind,
  createBlankScene,
  duplicateObject,
  moveObject,
  objectHasContent,
  removeObject,
  removeParameter,
  removeSlice,
  renameParameter,
  setAxes,
  setCurveInterval,
  setObjectExpression,
  setObjectStyle,
  setObjectVisible,
  setParameterValue,
  setRange,
  setRangeMode,
  setSampling,
  setSliceValue,
  setSurfaceDomain,
  updateParameter,
} from '../../graph3d/editorModel.ts'
import {
  DEFAULT_SCENE_CAMERA,
  isSampledSurface,
  validateScene,
  type Scene3DSpec,
  type SceneCamera,
  type SceneObject,
} from '../../graph3d/spec.ts'
import type { RangeMode } from '../../types/graph.ts'
import {
  OBJECT_KIND_CARDS,
  SCENE_TEMPLATES,
  type SceneTemplate,
} from '../../graph3d/templates.ts'
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts'
import { EditorSection } from '../Graph/EditorSection.tsx'
import {
  EyeIcon,
  EyeOffIcon,
  IconButton,
  NumberField,
  Toggle,
} from '../Graph/EditorControls.tsx'
import { Graph3DCanvas, type Graph3DControls } from './Graph3DCanvas.tsx'

interface Graph3DEditorProps {
  open: boolean
  canWrite?: boolean
  /** `null` creates a new scene. */
  initialSpec: Scene3DSpec | null
  nextIndex?: number
  newPlacement?: Record<string, number>
  onSave: (spec: Scene3DSpec) => void
  onClose: () => void
  /** Offered for unsaved scenes: returns to the 2D/3D picker. */
  onChangeType?: () => void
}

/**
 * The 3D scene editor.
 *
 * A new scene opens on a choice of *objects* — surface, curve, point, plane —
 * each drawn and explained, plus four named examples. Only after one is chosen
 * does the form appear, already valid, so a first-time user is never greeted by
 * "a scene needs at least one object" before touching anything.
 *
 * Everything the old editor could do is still here: expressions, labels,
 * colours, domains, sampling, parameters, slices, camera and projection. What
 * changed is where they live — the mathematics a teacher edits every lesson is
 * on the card, the rest is one disclosed section away.
 */
export function Graph3DEditor({ open, canWrite = true, initialSpec, nextIndex, newPlacement, onSave, onClose, onChangeType }: Graph3DEditorProps) {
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
        // draft, rather than resetting state in an effect and rendering one frame
        // of the previous scene.
        <Graph3DEditorForm
          key={initialSpec?.id ?? 'new'}
          initialSpec={initialSpec}
          canWrite={canWrite}
          nextIndex={nextIndex}
          newPlacement={newPlacement}
          onSave={onSave}
          onCancel={() => dialogRef.current?.close()}
          onChangeType={canWrite ? onChangeType : undefined}
        />
      ) : null}
    </dialog>
  )
}

interface Graph3DEditorFormProps {
  canWrite: boolean
  initialSpec: Scene3DSpec | null
  nextIndex?: number
  newPlacement?: Record<string, number>
  onSave: (spec: Scene3DSpec) => void
  onCancel: () => void
  onChangeType?: () => void
}

function Graph3DEditorForm({
  canWrite,
  initialSpec,
  nextIndex,
  newPlacement,
  onSave,
  onCancel,
  onChangeType,
}: Graph3DEditorFormProps) {
  const titleId = useId()
  const [draft, setDraft] = useState<Scene3DSpec>(() =>
    initialSpec ? structuredClone(initialSpec) : createBlankScene(nextIndex, newPlacement),
  )
  const [mode, setMode] = useState<'picker' | 'editor'>(
    initialSpec ? 'editor' : 'picker',
  )
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pendingKind, setPendingKind] = useState<{ objectId: string; kind: Object3DKind } | null>(null)
  const [kindMenuFor, setKindMenuFor] = useState<string | null>(null)
  const [camera, setCamera] = useState<SceneCamera>(() => ({ ...draft.definition.camera }))
  const [previewStatus, setPreviewStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const canvasRef = useRef<Graph3DControls | null>(null)

  // Compared by value against the scene as opened — the submit payload is the
  // same composition — so only a real edit earns the discard warning when
  // switching to the 2D editor.
  const [initialSnapshot] = useState(() =>
    JSON.stringify({ ...draft, definition: { ...draft.definition, camera } }),
  )
  const draftEdited = useMemo(
    () =>
      JSON.stringify({ ...draft, definition: { ...draft.definition, camera } }) !==
      initialSnapshot,
    [draft, camera, initialSnapshot],
  )
  const [confirmTypeChange, setConfirmTypeChange] = useState(false)
  const keepEditingRef = useRef<HTMLButtonElement>(null)

  // The confirmation is a choice, not a notification: focus goes to the button
  // that changes nothing, so a stray Enter cannot throw the scene away.
  useEffect(() => {
    if (confirmTypeChange) keepEditingRef.current?.focus()
  }, [confirmTypeChange])

  const requestTypeChange = () => {
    if (!onChangeType) return
    if (draftEdited) setConfirmTypeChange(true)
    else onChangeType()
  }

  const typeChangeConfirm = confirmTypeChange ? (
    <div className="editor-inline-confirm" role="status">
      <span>Changing the type opens the picker again and discards this scene.</span>
      <button type="button" className="btn btn-secondary btn-xs" onClick={onChangeType} disabled={!canWrite}>
        Switch and discard
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-xs"
        ref={keepEditingRef}
        onClick={() => setConfirmTypeChange(false)}
      >
        Keep editing
      </button>
    </div>
  ) : null

  const notationIssues=useMemo(()=>sceneAuthoringIssues(draft,initialSpec),[draft,initialSpec])
  const errors = useMemo(() => [...notationIssues.filter(issue=>!issue.legacy).map(issue=>issue.error as ReturnType<typeof validateScene>[number]),...validateScene(draft)], [draft,notationIssues])

  /** Errors whose path is exactly this field, or nested under it. */
  const errorsAt = (path: string) =>
    errors.filter((error) => error.path === path || error.path.startsWith(`${path}.`))

  const objectsError = errorsAt('scene.definition.objects')
  const parametersError = errorsAt('scene.definition.parameters')

  const objects = draft.definition.objects
  const objectCount = objects.length
  const surfaceCount = objects.filter((object) => isSampledSurface(object.kind)).length

  const canAddKind = (kind: Object3DKind) =>
    objectCount < GRAPH3D_LIMITS.maxObjectsPerScene &&
    (!isSampledSurface(kind) || surfaceCount < GRAPH3D_LIMITS.maxSurfacesPerScene)

  const addKind = (kind: Object3DKind) => {
    if (!canAddKind(kind)) return
    setDraft((current) => {
      const next = addObject(current, kind)
      return kind === 'implicit-surface' && !current.definition.objects.length ? setRangeMode(next, 'auto') : next
    })
    setMode('editor')
    setPickerOpen(false)
  }

  const addTemplate = (template: SceneTemplate) => {
    if (!canAddKind(template.kind)) return
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        ...(template.kind === 'implicit-surface' && !current.definition.objects.length ? { rangeMode: 'auto' as const } : {}),
        objects: [...current.definition.objects, template.build(current.definition.objects.length)],
      },
    }))
    setMode('editor')
    setPickerOpen(false)
  }

  const requestKindChange = (object: SceneObject, kind: Object3DKind) => {
    setKindMenuFor(null)
    if (object.kind === kind) return
    if (isSampledSurface(kind) && !isSampledSurface(object.kind) && surfaceCount >= GRAPH3D_LIMITS.maxSurfacesPerScene) return
    if (objectHasContent(object)) {
      setPendingKind({ objectId: object.id, kind })
      return
    }
    setDraft((current) => changeObjectKind(current, object.id, kind))
  }

  const confirmKindChange = () => {
    if (!pendingKind) return
    setDraft((current) => changeObjectKind(current, pendingKind.objectId, pendingKind.kind))
    setPendingKind(null)
  }

  // The preview follows typing after a short pause; inputs never wait. While the
  // delay is running the preview is labelled "Updating preview…" so a stale frame
  // is never read as the current expression.
  const previewDefinition = useDebouncedValue(draft.definition, 220)
  const previewPending = previewDefinition !== draft.definition
  const previewErrors = useMemo(() => [...sceneAuthoringIssues({...draft,definition:previewDefinition},initialSpec).filter(issue=>!issue.legacy),...validateScene({ ...draft, definition: previewDefinition })], [draft, previewDefinition,initialSpec])
  const previewValid = previewErrors.length === 0

  // Keep the last buildable definition on screen while an expression is half
  // typed, dimmed and labelled, instead of flashing an empty viewport.
  const lastValid = useRef(previewDefinition)
  const hasValidPreview = useRef(previewValid)
  useEffect(() => {
    if (previewValid) {
      lastValid.current = previewDefinition
      hasValidPreview.current = true
    }
  }, [previewDefinition, previewValid])
  const shownDefinition = previewValid ? previewDefinition : lastValid.current

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!canWrite || errors.length > 0) return
    // An untouched edit form can outlive a newer canonical graph/name. It
    // has nothing to publish, even if its old snapshot differs from today’s
    // graph. No speculative write or revert of somebody else’s content.
    if (initialSpec && !draftEdited) { onCancel(); return }
    onSave({ ...draft, definition: { ...draft.definition, camera } })
  }

  const setProjection = (projection: SceneCamera['projection']) => {
    setCamera((current) => ({ ...current, projection }))
    canvasRef.current?.setProjection(projection)
  }

  if (mode === 'picker') {
    return (
      <form
        className="dialog-surface graph-editor-surface"
        aria-labelledby={titleId}
        onSubmit={handleSubmit}
      >
        <div className="dialog-header">
          <div>
            <h2 id={titleId}>Add a 3D graph</h2>
            <p className="graph-editor-subtitle">
              Choose what to draw. Each one starts with a working example you can edit — no camera or
              sampling setup needed.
            </p>
          </div>
          {onChangeType && !confirmTypeChange ? (
            <button type="button" className="btn btn-ghost btn-xs" onClick={requestTypeChange}>
              ← Change graph type
            </button>
          ) : null}
        </div>

        {typeChangeConfirm}
        <fieldset className="graph-fieldset">
          <legend>What would you like to draw?</legend>
          <div className="editor-choice-grid">
            {OBJECT_KIND_CARDS.map((card) => (
              <button
                key={card.kind}
                type="button"
                className="editor-choice"
                onClick={() => addKind(card.kind)}
                disabled={!canAddKind(card.kind)}
              >
                <KindArt art={card.kind} />
                <span className="editor-choice-name">{card.label}</span>
                <span className="editor-choice-formula">{card.formula}</span>
                <span className="editor-choice-hint">{card.description}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="graph-fieldset">
          <legend>Start from an example</legend>
          <div className="editor-choice-grid">
            {SCENE_TEMPLATES.map((template) => (
              <button
                key={template.id}
                type="button"
                className="editor-choice"
                onClick={() => addTemplate(template)}
                disabled={!canAddKind(template.kind)}
              >
                <KindArt art={TEMPLATE_ART[template.id] ?? 'surface'} />
                <span className="editor-choice-name">{template.label}</span>
                <span className="editor-choice-formula">{template.description}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="dialog-actions">
          <p className="graph-type-note">Nothing is saved until you pick a type and add the graph.</p>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    )
  }

  return (
    <form
      className="dialog-surface graph-editor-surface"
      aria-labelledby={titleId}
      onSubmit={handleSubmit}
    >
      <div className="dialog-header">
        <div>
          <h2 id={titleId}>{initialSpec ? 'Edit 3D graph' : 'Add 3D graph'}</h2>
          <p className="graph-editor-subtitle">
            Write mathematics, not code: numbers,{' '}
            {OBJECT_VARIABLES.surface.join(', ')}, {OBJECT_VARIABLES.curve.join(', ')}, parameters,{' '}
            <code>pi</code>, <code>e</code> and the listed functions.
          </p>
        </div>
        {!initialSpec && !confirmTypeChange ? (
          <>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setMode('picker')}>
              ← Change object choice
            </button>
            {onChangeType ? (
              <button type="button" className="btn btn-ghost btn-xs" onClick={requestTypeChange}>
                ← Change graph type
              </button>
            ) : null}
          </>
        ) : null}
      </div>

      {typeChangeConfirm}
      {notationIssues.some(issue=>issue.legacy)?<p className="graph-type-note" role="status">{legacyNotationWarning}</p>:null}
      <div className="editor-layout">
        <div className="editor-main">
          <fieldset className="graph-fieldset">
            <legend>
              Objects
              <span className="graph-legend-add">
                {objectCount}/{GRAPH3D_LIMITS.maxObjectsPerScene}
              </span>
            </legend>
            <div className="editor-object-help">
              <HelpTip label="About scene objects">
                Every object is editable and independent. Hide one to check a result, duplicate one
                to compare two values. Objects share the camera and the range, so what you compare
                is comparable. Surface and plane expressions use x and y, parametric curves use t,
                and points use constants. Planes require an affine expression.
              </HelpTip>
            </div>

            {objects.map((object, index) => (
              <ObjectCard
                key={object.id}
                object={object}
                index={index}
                draft={draft}
                errorsAt={errorsAt}
                onChange={setDraft}
                kindMenuOpen={kindMenuFor === object.id}
                onOpenKindMenu={() =>
                  setKindMenuFor((current) => (current === object.id ? null : object.id))
                }
                onCloseKindMenu={() => setKindMenuFor(null)}
                onRequestKindChange={(kind) => requestKindChange(object, kind)}
                pendingKind={pendingKind?.objectId === object.id ? pendingKind.kind : null}
                onConfirmKindChange={confirmKindChange}
                onCancelKindChange={() => setPendingKind(null)}
                canDuplicate={canAddKind(object.kind)}
              />
            ))}

            {objectsError.map((error) => (
              <p className="graph-field-error" role="alert" key={error.code + error.message}>
                {error.message}
              </p>
            ))}

            {pickerOpen ? (
              <div className="editor-subpicker">
                <p className="graph-type-note">Add another object to this scene:</p>
                <div className="editor-choice-grid">
                  {OBJECT_KIND_CARDS.map((card) => (
                    <button
                      key={card.kind}
                      type="button"
                      className="editor-choice"
                      onClick={() => addKind(card.kind)}
                      disabled={!canAddKind(card.kind)}
                    >
                      <KindArt art={card.kind} />
                      <span className="editor-choice-name">{card.label}</span>
                      <span className="editor-choice-formula">{card.formula}</span>
                    </button>
                  ))}
                </div>
                <div className="editor-template-row" role="group" aria-label="Examples">
                  {SCENE_TEMPLATES.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      className="graph-template-chip"
                      title={`${template.label} — ${template.description}`}
                      onClick={() => addTemplate(template)}
                      disabled={!canAddKind(template.kind)}
                    >
                      {template.label}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn btn-ghost btn-xs" onClick={() => setPickerOpen(false)}>
                  Cancel adding
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setPickerOpen(true)}
                disabled={objectCount >= GRAPH3D_LIMITS.maxObjectsPerScene}
                title={
                  objectCount >= GRAPH3D_LIMITS.maxObjectsPerScene
                    ? `A scene holds at most ${GRAPH3D_LIMITS.maxObjectsPerScene} objects.`
                    : 'Add another surface, curve, point or plane'
                }
              >
                + Add another object
              </button>
            )}
          </fieldset>

          <EditorSection title="Domain and range" hint="Where objects are defined and what the camera may show">
            <p className="graph-type-note">
              A domain is the rectangle a surface is sampled over; a range is what the camera can
              see. Panning and zooming never change a domain.
            </p>

            <label className="graph-inline-field">
              <span>Range mode</span>
              <select
                className="graph-text-input"
                value={draft.definition.rangeMode ?? 'fixed'}
                onChange={(event) => setDraft(setRangeMode(draft, event.target.value as RangeMode))}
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
              <div className="graph-field-row" key={axis}>
                <NumberField
                  label={`${axis} minimum`}
                  compact
                  value={draft.definition.range[axis].min}
                  onChange={(min) =>
                    setDraft(setRange(draft, axis, { ...draft.definition.range[axis], min }))
                  }
                />
                <NumberField
                  label={`${axis} maximum`}
                  compact
                  value={draft.definition.range[axis].max}
                  onChange={(max) =>
                    setDraft(setRange(draft, axis, { ...draft.definition.range[axis], max }))
                  }
                />
              </div>
            ))}

            {objects.map((object, index) => {
              const base = `scene.definition.objects.${index}`
              if ('domain' in object) {
                const name = `${KIND_LABEL[object.kind].toLowerCase()} ${index + 1}`
                return (
                  <div className="graph-field-row" key={object.id}>
                    <span className="graph-field-label">
                      {object.label || `${KIND_LABEL[object.kind]} ${index + 1}`}
                    </span>
                    {(['x', 'y', 'z'] as const).map(axis => {
                      const interval = axis === 'z' ? object.kind === 'implicit-surface' && object.domain.z : object.domain[axis]
                      return interval && (['min', 'max'] as const).map(bound => (
                        <NumberField key={`${axis}-${bound}`} compact
                          label={`${axis} ${bound === 'min' ? 'minimum' : 'maximum'} for ${name}`}
                          value={interval[bound]}
                          onChange={(value) => setDraft(setSurfaceDomain(draft, object.id, axis, { ...interval, [bound]: value }))}
                        />
                      ))
                    })}
                    {errorsAt(`${base}.domain`).length > 0 ? (
                      <p className="graph-field-error" role="alert">
                        {errorsAt(`${base}.domain`)[0].message}
                      </p>
                    ) : null}
                  </div>
                )
              }
              if (object.kind === 'curve') {
                return (
                  <div className="graph-field-row" key={object.id}>
                    <span className="graph-field-label">
                      {object.label || `Curve ${index + 1}`} · t interval
                    </span>
                    <NumberField
                      label={`t minimum for curve ${index + 1}`}
                      compact
                      value={object.tRange.min}
                      onChange={(value) => setDraft(setCurveInterval(draft, object.id, { ...object.tRange, min: value }))}
                    />
                    <NumberField
                      label={`t maximum for curve ${index + 1}`}
                      compact
                      value={object.tRange.max}
                      onChange={(value) => setDraft(setCurveInterval(draft, object.id, { ...object.tRange, max: value }))}
                    />
                    {errorsAt(`${base}.tRange`).length > 0 ? (
                      <p className="graph-field-error" role="alert">
                        {errorsAt(`${base}.tRange`)[0].message}
                      </p>
                    ) : null}
                  </div>
                )
              }
              return null
            })}
          </EditorSection>

          <EditorSection title="Axes, grid and labels" hint="What the scene shows besides the objects">
            <div className="graph-checkbox-row" role="group" aria-label="Axes">
              <Toggle label="Axes" checked={draft.definition.axes.show} onChange={(show) => setDraft(setAxes(draft, { show }))} />
              <Toggle label="Grid" checked={draft.definition.axes.grid} onChange={(grid) => setDraft(setAxes(draft, { grid }))} />
              <Toggle label="Axis labels" checked={draft.definition.axes.labels} onChange={(labels) => setDraft(setAxes(draft, { labels }))} />
              <Toggle label="Tick marks" checked={draft.definition.axes.ticks} onChange={(ticks) => setDraft(setAxes(draft, { ticks }))} />
            </div>
          </EditorSection>

          <EditorSection
            title="Parameters and sliders"
            hint={`${draft.definition.parameters.length} declared`}
          >
            <p className="graph-type-note">
              Changing a parameter redraws the scene; it does not make it a different graph.
            </p>

            {draft.definition.parameters.map((parameter, index) => (
              <div className="graph-parameter-row" key={`${parameter.name}-${index}`}>
                <label className="graph-field-label">
                  <span className="sr-only">Parameter {index + 1} name</span>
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
                  onClick={() => setDraft(updateParameter(draft, index, { value: parameter.min ?? 1 }))}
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
              className="btn btn-ghost btn-sm"
              disabled={draft.definition.parameters.length >= GRAPH3D_LIMITS.maxParameters}
              onClick={() => setDraft(addParameter(draft))}
            >
              + Add a parameter
            </button>
          </EditorSection>

          <EditorSection title="Sampling quality" hint="How finely surfaces and curves are drawn">
            <p className="graph-type-note">
              A higher resolution can reveal finer detail. Implicit surfaces use a 3D grid and allow 8–40 samples per axis.
            </p>
            {objects.map((object, index) => {
              const base = `scene.definition.objects.${index}`
              if (object.kind === 'surface' || object.kind === 'implicit-surface') {
                const name = `${KIND_LABEL[object.kind]} ${index + 1}`
                return (
                  <div className="graph-field-row" key={object.id}>
                    <span className="graph-field-label">
                      {object.label || name} · resolution
                    </span>
                    <NumberField
                      label={`Resolution for ${name.toLowerCase()}`}
                      compact
                      value={object.resolution}
                      onChange={(value) => setDraft(setSampling(draft, object.id, value))}
                    />
                    {errorsAt(`${base}.resolution`).length > 0 ? (
                      <p className="graph-field-error" role="alert">
                        {errorsAt(`${base}.resolution`)[0].message}
                      </p>
                    ) : null}
                  </div>
                )
              }
              if (object.kind === 'curve') {
                return (
                  <div className="graph-field-row" key={object.id}>
                    <span className="graph-field-label">
                      {object.label || `Curve ${index + 1}`} · samples
                    </span>
                    <NumberField
                      label={`Samples for curve ${index + 1}`}
                      compact
                      value={object.samples}
                      onChange={(value) => setDraft(setSampling(draft, object.id, value))}
                    />
                    {errorsAt(`${base}.samples`).length > 0 ? (
                      <p className="graph-field-error" role="alert">
                        {errorsAt(`${base}.samples`)[0].message}
                      </p>
                    ) : null}
                  </div>
                )
              }
              return null
            })}
            {objects.every((object) => object.kind === 'point' || object.kind === 'plane') ? (
              <p className="graph-type-note">Points and planes need no sampling.</p>
            ) : null}
          </EditorSection>

          <EditorSection title="Camera and projection" hint="How the scene is seen and saved">
            <p className="graph-type-note">
              Orbiting the preview saves the camera with the scene, so the class opens on the view you
              set up.
            </p>
            <label className="graph-inline-field">
              <span>Projection</span>
              <select
                className="graph-text-input"
                value={camera.projection}
                onChange={(event) => setProjection(event.target.value as SceneCamera['projection'])}
              >
                <option value="perspective">Perspective — depth, like a photograph</option>
                <option value="orthographic">Orthographic — true lengths, like a technical drawing</option>
              </select>
            </label>
            <div className="editor-template-row">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => canvasRef.current?.fitToScene()}>
                Fit the scene
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setCamera({ ...DEFAULT_SCENE_CAMERA, projection: camera.projection })
                  canvasRef.current?.resetCamera()
                }}
              >
                Reset the camera
              </button>
            </div>
          </EditorSection>

          <EditorSection title="Cross-sections" hint="Where a plane meets a surface">
            <p className="graph-type-note">
              A slice shows where a plane meets the surface. <code>x = c</code> and <code>y = c</code>{' '}
              sample the expression directly. <code>z = c</code> is approximated from the sampled grid,
              so it is as accurate as the surface resolution.
            </p>

            {(draft.definition.slices ?? []).map((slice, index) => (
              <div className="graph-parameter-row" key={slice.id}>
                <span className="editor-object-kind">{slice.axis} = c</span>
                <label className="graph-field-label graph3d-slice-value">
                  <span className="sr-only">Slice {index + 1} value</span>
                  <input
                    type="range"
                    min={draft.definition.range[slice.axis].min}
                    max={draft.definition.range[slice.axis].max}
                    step={
                      (draft.definition.range[slice.axis].max - draft.definition.range[slice.axis].min) /
                      100
                    }
                    value={slice.value}
                    aria-label={`Slice ${index + 1} value`}
                    onChange={(event) => setDraft(setSliceValue(draft, slice.id, Number(event.target.value)))}
                  />
                </label>
                <NumberField
                  label={`Slice ${index + 1} exact value`}
                  compact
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

            <div className="editor-template-row" role="group" aria-label="Add a slice plane">
              {(['x', 'y', 'z'] as const).map((axis) => (
                <button
                  key={axis}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label={`Add slice ${axis} = c`}
                  disabled={(draft.definition.slices ?? []).length >= MAX_SLICES}
                  onClick={() => setDraft(addSlice(draft, axis))}
                >
                  + {axis} = c
                </button>
              ))}
            </div>
          </EditorSection>
        </div>

        <aside className="editor-preview" aria-label="3D preview">
          <div className="editor-preview-head">
            <h3>Preview</h3>
            <div className="editor-preview-controls" role="group" aria-label="Preview camera">
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => canvasRef.current?.zoomBy(1.25)}>
                Zoom out
              </button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => canvasRef.current?.zoomBy(0.8)}>
                Zoom in
              </button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => canvasRef.current?.fitToScene()}>
                Fit
              </button>
            </div>
          </div>
          <div className="editor-preview-frame is-scene" aria-busy={previewPending || previewStatus === 'loading'}>
            {previewPending || previewStatus === 'loading' ? (
              <span className="editor-preview-status" role="status">
                {previewStatus === 'loading' ? 'Building preview…' : 'Updating preview…'}
              </span>
            ) : !previewValid ? (
              // Only once the delay has elapsed: while the debounced definition is
              // still the previous scene, its errors describe what was on screen a
              // moment ago, and "fix the highlighted field" would be a lie about a
              // template that just arrived valid.
              <span className="editor-preview-status is-paused" role="status">
                Preview paused — fix the highlighted field
              </span>
            ) : null}
            {previewValid || hasValidPreview.current || draft.definition.objects.length > 0 ? (
              <Graph3DCanvas
                priority
                ref={canvasRef}
                definition={shownDefinition}
                camera={camera}
                onCameraChange={(next) => setCamera(next)}
                onPick={() => {}}
                onStatus={setPreviewStatus}
              />
            ) : (
              <p className="graph-editor-preview-empty" role="status">
                Add an object to see a preview.
              </p>
            )}
          </div>
          <p className="graph-type-note">Drag to orbit, pinch or scroll to zoom.</p>
        </aside>
      </div>

      <div className="dialog-actions">
        {!canWrite ? <p className="graph-field-error" role="status">Editing permission was removed. Your draft is kept until you close this editor.</p> : null}
        {errors.length > 0 ? (
          <p className="graph-field-error" role="status">
            Fix {errors.length === 1 ? 'the highlighted problem' : `${errors.length} problems`}{' '}
            before saving.
          </p>
        ) : null}
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={!canWrite || errors.length > 0}>
          {initialSpec ? 'Save changes' : 'Add to board'}
        </button>
      </div>
    </form>
  )
}

interface ObjectCardProps {
  object: SceneObject
  index: number
  draft: Scene3DSpec
  errorsAt: (path: string) => ReturnType<typeof validateScene>
  onChange: (next: Scene3DSpec) => void
  kindMenuOpen: boolean
  onOpenKindMenu: () => void
  onCloseKindMenu: () => void
  onRequestKindChange: (kind: Object3DKind) => void
  pendingKind: Object3DKind | null
  onConfirmKindChange: () => void
  onCancelKindChange: () => void
  canDuplicate: boolean
}

function ObjectCard({
  object,
  index,
  draft,
  errorsAt,
  onChange,
  kindMenuOpen,
  onOpenKindMenu,
  onCloseKindMenu,
  onRequestKindChange,
  pendingKind,
  onConfirmKindChange,
  onCancelKindChange,
  canDuplicate,
}: ObjectCardProps) {
  const base = `scene.definition.objects.${index}`
  const variables = OBJECT_VARIABLES[object.kind]
  const expressionErrors = errorsAt(`${base}.expression`)
  const hint = variables.length > 0 ? `in ${variables.join(', ')}` : 'a constant'
  const name = object.label || `${KIND_LABEL[object.kind]} ${index + 1}`
  const objects = draft.definition.objects
  const keepKindRef = useRef<HTMLButtonElement>(null)

  // The confirmation is a choice, not a notification: focus goes to the button
  // that changes nothing, so a stray Enter cannot replace the object's fields.
  useEffect(() => {
    if (pendingKind) keepKindRef.current?.focus()
  }, [pendingKind])

  return (
    <div className="editor-object-card" data-graph3d-object={object.id} onKeyDown={(event) => {
      if (event.key === 'Escape' && (kindMenuOpen || pendingKind)) {
        event.preventDefault()
        event.stopPropagation()
        if (pendingKind) onCancelKindChange()
        onCloseKindMenu()
        event.currentTarget.querySelector<HTMLButtonElement>('.icon-menu > button')?.focus()
      }
    }}>
      <div className="editor-object-head">
        <ColourPicker value={object.style.color} label={`Colour for ${name}`} colors={CURVE_COLOR_VALUES}
          onChange={(color) => onChange(setObjectStyle(draft, object.id, { color }))} />
        <span className="editor-object-kind">{KIND_LABEL[object.kind]}</span>
        <label className="graph-inline-field is-compact">
          <span className="sr-only">Label for {name}</span>
          <input
            className="graph-text-input graph-label-input"
            value={object.label ?? ''}
            placeholder={`${KIND_LABEL[object.kind]} ${index + 1}`}
            aria-label={`Label for ${name}`}
            onChange={(event) =>
              onChange({
                ...draft,
                definition: {
                  ...draft.definition,
                  objects: objects.map((entry) =>
                    entry.id === object.id ? { ...entry, label: event.target.value } : entry,
                  ),
                },
              })
            }
          />
        </label>

        <div className="editor-object-actions">

          <IconButton
            label={object.visible ? `Hide ${name}` : `Show ${name}`}
            pressed={object.visible}
            onClick={() => onChange(setObjectVisible(draft, object.id, !object.visible))}
          >
            {object.visible ? <EyeIcon /> : <EyeOffIcon />}
          </IconButton>

          <IconMenu
            triggerLabel={`More actions for ${name}`}
            items={[
              { id: 'duplicate', label: `Duplicate ${name}`, icon: 'copy', disabled: !canDuplicate },
              { id: 'move-up', label: `Move ${name} up`, icon: 'arrowUp', disabled: index === 0 },
              { id: 'move-down', label: `Move ${name} down`, icon: 'arrowDown', disabled: index === objects.length - 1 },
              { id: 'kind', label: `Change type of ${name}`, icon: 'pencil' },
              { id: 'remove', label: `Remove ${name}`, icon: 'trash', danger: true, disabled: objects.length <= 1, separatorBefore: true },
            ]}
            onSelect={(action) => {
              if (action === 'duplicate') onChange(duplicateObject(draft, object.id))
              else if (action === 'move-up' || action === 'move-down') onChange(moveObject(draft, object.id, action === 'move-up' ? -1 : 1))
              else if (action === 'kind') onOpenKindMenu()
              else if (action === 'remove') onChange(removeObject(draft, object.id))
            }}
          />
        </div>
      </div>

      {kindMenuOpen ? (
        <div className="editor-kind-menu" role="group" aria-label={`New type for ${name}`}>
          {OBJECT_KIND_CARDS.filter((card) => card.kind !== object.kind).map((card) => (
            <button
              key={card.kind}
              type="button"
              className="graph-template-chip"
              onClick={() => onRequestKindChange(card.kind)}
              disabled={isSampledSurface(card.kind) && !isSampledSurface(object.kind) &&
                objects.filter(entry => isSampledSurface(entry.kind)).length >= GRAPH3D_LIMITS.maxSurfacesPerScene}
            >
              {card.label}
            </button>
          ))}
          <button type="button" className="btn btn-ghost btn-xs" onClick={onCloseKindMenu}>
            Keep {KIND_LABEL[object.kind].toLowerCase()}
          </button>
        </div>
      ) : null}

      {pendingKind ? (
        <div className="editor-inline-confirm" role="status">
          <span>
            Change to {KIND_LABEL[pendingKind]}? Its expression, domain and sampling will be replaced
            with defaults. Other objects are untouched.
          </span>
          <button type="button" className="btn btn-secondary btn-xs" onClick={onConfirmKindChange}>
            Change to {KIND_LABEL[pendingKind].toLowerCase()}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            ref={keepKindRef}
            onClick={onCancelKindChange}
          >
            Keep current type
          </button>
        </div>
      ) : null}

      {'expression' in object ? (
        <ExpressionField
          label={object.kind === 'implicit-surface' ? `Equation for ${name} (${hint})` : `Expression for ${name} (${hint})`}
          prefix={object.kind === 'implicit-surface' ? undefined : 'z ='}
          value={object.expression}
          onChange={(value) => onChange(setObjectExpression(draft, object.id, 'expression', value))}
          errors={expressionErrors}
        />
      ) : (
        <div className="graph-field-pair">
          {(['x', 'y', 'z'] as const).map((axis) => (
            <ExpressionField
              key={axis}
              // A parametric curve is a function of t; a point is three constants,
              // and calling them x(t) invites the user to type a t that does not exist.
              label={
                object.kind === 'curve'
                  ? `${axis}(t) for ${name} (${hint})`
                  : `${axis} for ${name} (${hint})`
              }
              value={object[axis]}
              onChange={(value) => onChange(setObjectExpression(draft, object.id, axis, value))}
              errors={errorsAt(`${base}.${axis}`)}
            />
          ))}
        </div>
      )}

      {object.kind === 'plane' &&
      expressionErrors.some(({ code }) => code === 'NON_AFFINE_PLANE') ? (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() =>
            onChange({
              ...draft,
              definition: {
                ...draft.definition,
                objects: objects.map((entry) =>
                  entry.id === object.id
                    ? { ...object, kind: 'surface', resolution: GRAPH3D_LIMITS.defaultResolution }
                    : entry,
                ),
              },
            })
          }
        >
          Convert to surface
        </button>
      ) : null}

      <p className="graph-field-hint">
        {object.kind === 'implicit-surface' ? `Approximate mesh · x ${formatInterval(object.domain.x)}, y ${formatInterval(object.domain.y)}, z ${formatInterval(object.domain.z)}`
          : object.kind === 'point' ? 'Three constants locate the point.' : 'domain' in object
          ? `Domain x ${formatInterval(object.domain.x)}, y ${formatInterval(object.domain.y)}`
          : `t ${formatInterval(object.tRange)} · ${object.samples} samples`}
      </p>

      {isSampledSurface(object.kind) ? (
        <details className="editor-section">
          <summary className="editor-section-summary">
            <span className="editor-section-title">Surface style</span>
            <span className="editor-section-hint">
              {object.style.wireframe ? 'wireframe' : 'solid'} · {Math.round(object.style.opacity * 100)}% opaque
            </span>
          </summary>
          <div className="editor-section-body">
            <div className="graph-checkbox-row" role="group" aria-label={`Display for ${name}`}>
              <Toggle
                label="Wireframe"
                checked={object.style.wireframe}
                onChange={(wireframe) => onChange(setObjectStyle(draft, object.id, { wireframe }))}
              />
            </div>
            <label className="graph-field-label graph3d-opacity">
              <span>Opacity</span>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={object.style.opacity}
                aria-label={`Opacity for ${name}`}
                onChange={(event) =>
                  onChange(setObjectStyle(draft, object.id, { opacity: Number(event.target.value) }))
                }
              />
            </label>
          </div>
        </details>
      ) : null}
    </div>
  )
}

const CURVE_COLOR_VALUES = [
  '#2563eb',
  '#dc2626',
  '#16a34a',
  '#7c3aed',
  '#ea580c',
  '#0f766e',
] as const

function formatInterval(interval: { min: number; max: number }): string {
  return `${interval.min}…${interval.max}`
}

function ExpressionField({
  label,
  prefix,
  value,
  onChange,
  errors,
}: {
  label: string
  prefix?: string
  value: string
  onChange: (value: string) => void
  errors: ReturnType<typeof validateScene>
}) {
  const id = useId()
  const errorId = `${id}-error`
  const prefixId = `${id}-prefix`
  const description = [prefix && prefixId, errors.length > 0 && errorId].filter(Boolean).join(' ')
  return (
    <div className={prefix ? 'graph-curve-main graph-prefixed-expression' : 'graph-curve-main'}>
      <label className="graph-field-label" htmlFor={id}>
        {label}
      </label>
      {prefix ? <span className="graph-expression-prefix" id={prefixId}>{prefix}</span> : null}
      <input
        id={id}
        className={errors.length > 0 ? 'graph-text-input has-error' : 'graph-text-input'}
        value={value}
        aria-invalid={errors.length > 0}
        aria-describedby={description || undefined}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        onChange={(event) => onChange(event.target.value)}
      />
      {errors.length > 0 ? (
        <p className="graph-field-error" id={errorId} role="alert">
          {errors[0].message}
        </p>
      ) : null}
    </div>
  )
}

/** Small drawings for the object picker — shape first, name second. */
type ChoiceArt = Object3DKind | 'bowl' | 'wave' | 'helix'

/** A template is a named shape, so it gets that shape's drawing. */
const TEMPLATE_ART: Record<string, ChoiceArt> = {
  paraboloid: 'bowl',
  sphere: 'implicit-surface',
  wave: 'wave',
  helix: 'helix',
  plane: 'plane',
}

/**
 * Each surface is drawn as itself: a bowl for a paraboloid, a rippled sheet for
 * a wave, a spring for a helix. Templates used to share one generic surface
 * picture, which asked the reader to trust the label instead of the shape.
 */
function KindArt({ art }: { art: ChoiceArt }) {
  if (art === 'implicit-surface') {
    return <svg className="editor-choice-art" viewBox="0 0 200 56" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor">
        <circle cx="100" cy="28" r="23" />
        <ellipse cx="100" cy="28" rx="10" ry="23" opacity="0.5" />
        <ellipse cx="100" cy="28" rx="23" ry="8" opacity="0.5" />
      </g>
    </svg>
  }
  if (art === 'bowl') {
    return (
      <svg className="editor-choice-art" viewBox="0 0 200 56" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="0.9">
          <path d="M38 40h124M100 52V6M60 46 140 18" />
        </g>
        <g fill="none" stroke="currentColor" strokeWidth="1.5">
          <ellipse cx="100" cy="19" rx="42" ry="11" />
          <ellipse cx="100" cy="25" rx="29" ry="7.5" strokeOpacity="0.65" />
          <ellipse cx="100" cy="30" rx="15" ry="4" strokeOpacity="0.65" />
          <path d="M58 19c0 12 19 21 42 21s42-9 42-21" strokeOpacity="0.85" />
          <path d="M100 34v5" strokeOpacity="0.5" />
        </g>
      </svg>
    )
  }
  if (art === 'wave') {
    return (
      <svg className="editor-choice-art" viewBox="0 0 200 56" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M44 33c10-13 20-13 30 0s20 13 30 0 20-13 30 0 20 13 22 4" />
          <path d="M46 42c10-13 20-13 30 0s20 13 30 0 20-13 30 0 18 12 20 3" strokeOpacity="0.5" />
          <path d="M48 24c10-13 20-13 30 0s20 13 30 0 20-13 30 0 18 12 20 3" strokeOpacity="0.32" />
          <g strokeOpacity="0.18" strokeWidth="1">
            <path d="M48 24 46 42M78 24 74 41M108 24 108 42M138 24 140 41" />
          </g>
        </g>
      </svg>
    )
  }
  if (art === 'helix') {
    return (
      <svg className="editor-choice-art" viewBox="0 0 200 56" aria-hidden="true" focusable="false">
        <path d="M100 52V5" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" />
        <g fill="none" stroke="currentColor" strokeWidth="1.5">
          <ellipse cx="100" cy="44" rx="28" ry="7" />
          <ellipse cx="100" cy="34" rx="24" ry="6" strokeOpacity="0.85" />
          <ellipse cx="100" cy="24" rx="20" ry="5" strokeOpacity="0.7" />
          <ellipse cx="100" cy="15" rx="16" ry="4" strokeOpacity="0.55" />
          <path d="M124 41c7-8 7-16 0-24" strokeOpacity="0.4" />
        </g>
      </svg>
    )
  }
  if (art === 'surface') {
    return (
      <svg className="editor-choice-art" viewBox="0 0 200 56" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="0.8">
          <path d="M40 44h120M40 44 100 50M40 44 70 38M70 38l30 6M100 44l30-6M70 38l30-30M100 38l30-30" />
        </g>
        <path d="M60 40c8-6 14-16 22-16s14 10 22 16 18-2 24-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M82 24c6 0 10 4 14 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.6" />
      </svg>
    )
  }
  if (art === 'curve') {
    return (
      <svg className="editor-choice-art" viewBox="0 0 200 56" aria-hidden="true" focusable="false">
        <g stroke="currentColor" strokeOpacity="0.25" strokeWidth="0.9" fill="none">
          <path d="M100 50V8M40 34l140 0M60 44 140 20" />
        </g>
        <path
          d="M64 44c4-16 22-22 36-18s12 18 26 14 14-20 10-28"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  if (art === 'point') {
    return (
      <svg className="editor-choice-art" viewBox="0 0 200 56" aria-hidden="true" focusable="false">
        <g stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" fill="none">
          <path d="M100 50V8M50 36l100-0M66 46 152 18" />
        </g>
        <circle cx="124" cy="26" r="4" fill="currentColor" />
        <path d="M124 26 100 38" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" />
      </svg>
    )
  }
  // The plane, drawn last so an unknown kind still gets a picture.
  return (
    <svg className="editor-choice-art" viewBox="0 0 200 56" aria-hidden="true" focusable="false">
      <path d="M56 38 96 18l48 10-40 20Z" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.6" />
      <g stroke="currentColor" strokeOpacity="0.35" strokeWidth="0.9">
        <path d="M66 38 106 20M76 40 116 22M86 42 126 24" />
        <path d="M72 33l40 10M84 29l40 10" />
      </g>
    </svg>
  )
}
