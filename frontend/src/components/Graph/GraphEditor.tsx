import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  createGraphSpec,
  CURVE_COLORS,
  DEFAULT_VIEW,
  EXPRESSION_TEMPLATES,
  FUNCTION_HELP,
  validateGraphSpec,
  viewRangeMode,
} from '../../graph/spec.ts'
import { GRAPH_LIMITS } from '../../graph/limits.ts'
import { frameNewGraph } from '../../graph/frame.ts'
import { fitViewToSpec } from '../../graph/fit.ts'
import { appendCurve, duplicateCurve, moveCurve, setCurveVisible } from '../../graph/editorModel.ts'
import { useDebouncedValue } from '../../hooks/useDebouncedValue.ts'
import { useElementWidth } from '../../hooks/useElementWidth.ts'
import type {
  GraphCurve,
  GraphParameter,
  GraphPlacement,
  GraphSpec,
  RangeMode,
} from '../../types/graph.ts'
import { GraphCanvas } from './GraphCanvas.tsx'
import { EditorSection } from './EditorSection.tsx'
import { HelpTip } from '../ui/HelpTip.tsx'
import { Icon } from '../ui/Icon.tsx'
import { IconMenu } from '../ui/IconMenu.tsx'
import {
  EyeIcon,
  EyeOffIcon,
  IconButton,
  NumberField,
  Toggle,
} from './EditorControls.tsx'

interface GraphEditorProps {
  open: boolean
  /** `null` creates a new graph. */
  initialSpec: GraphSpec | null
  /** How many cards are already on the board, so a new graph cascades clear of them. */
  nextIndex?: number
  /** Where a new graph should open, so it lands inside the visible board. */
  newPlacement?: Partial<GraphPlacement>
  onSave: (spec: GraphSpec) => void
  onClose: () => void
  /**
   * Reopens the type picker. Absent when there is nothing to go back to, which
   * is why the control only appears for a graph that has never been saved.
   */
  onChangeType?: () => void
}

/**
 * The graph editor.
 *
 * One dialog for create and edit. It owns a draft and nothing else: the live
 * board is updated by the caller on save, so cancelling leaves no trace. The
 * preview inside the dialog is the same `GraphCanvas` the board uses — there is
 * no second renderer for "preview mode", which is what keeps a template and a
 * hand-typed expression on exactly the same path.
 *
 * M8.U3 split the screen into what a first-time user needs — type, expression,
 * colour, a preview they can pan, Add to board — and everything else, which now
 * lives in collapsed sections. Nothing was removed: every range, display,
 * parameter and domain control is still here, one click away.
 */
export function GraphEditor({
  open,
  initialSpec,
  nextIndex,
  newPlacement,
  onSave,
  onClose,
  onChangeType,
}: GraphEditorProps) {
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
    <dialog
      ref={dialogRef}
      className="classroom-dialog graph-editor-dialog"
      closedby="any"
    >
      {open ? (
        // Keyed so opening the dialog for a different graph remounts the form
        // with a fresh draft. That is what removes the "reset state in an
        // effect" pattern, which renders one frame with the previous graph.
        <GraphEditorForm
          key={initialSpec?.id ?? 'new'}
          initialSpec={initialSpec}
          nextIndex={nextIndex}
          newPlacement={newPlacement}
          onSave={onSave}
          onCancel={() => dialogRef.current?.close()}
          onChangeType={onChangeType}
        />
      ) : null}
    </dialog>
  )
}

interface GraphEditorFormProps {
  initialSpec: GraphSpec | null
  nextIndex?: number
  newPlacement?: Partial<GraphPlacement>
  onSave: (spec: GraphSpec) => void
  onCancel: () => void
  onChangeType?: () => void
}

/**
 * The curve's colour, as one chip that opens the whole palette.
 *
 * The eight swatches used to sit inline in the row head, where they wrapped into
 * a vertical stack that pushed the expression field down and made four rows of
 * colour look like four different controls.
 */
function CurveColourPicker({
  value,
  label,
  onChange,
}: {
  value: string
  label: string
  onChange: (color: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div className="curve-colour" ref={rootRef}>
      <button
        type="button"
        className="colour-trigger"
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="colour-dot" style={{ background: value }} aria-hidden="true" />
      </button>
      {open ? (
        <div className="colour-popover" role="group" aria-label={`${label}: palette`}>
          {CURVE_COLORS.map((color, colourIndex) => {
            const selected = value === color
            return (
              <button
                key={color}
                type="button"
                className={selected ? 'color-swatch-btn is-selected' : 'color-swatch-btn'}
                style={{ background: color }}
                aria-label={`Colour ${colourIndex + 1}`}
                aria-pressed={selected}
                onClick={() => {
                  onChange(color)
                  setOpen(false)
                }}
              >
                {selected ? <Icon name="check" size={12} /> : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

function GraphEditorForm({
  initialSpec,
  nextIndex,
  newPlacement,
  onSave,
  onCancel,
  onChangeType,
}: GraphEditorFormProps) {
  const titleId = useId()
  const [initialDraft] = useState<GraphSpec>(
    () =>
      initialSpec ??
      frameNewGraph(createGraphSpec({ index: nextIndex, placement: newPlacement })),
  )
  const [draft, setDraft] = useState<GraphSpec>(initialDraft)
  const [activeCurveId, setActiveCurveId] = useState<string>(() => draft.definition.curves[0]?.id ?? '')

  // Compared by value, not identity: the preview writes its own view back into
  // the draft, so a plain "has the state object changed" flag would call an
  // untouched graph edited. Only a real difference earns the discard warning.
  const draftEdited = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(initialDraft),
    [draft, initialDraft],
  )
  const [confirmTypeChange, setConfirmTypeChange] = useState(false)
  const keepEditingRef = useRef<HTMLButtonElement>(null)

  // The confirmation is a choice, not a notification: focus goes to the button
  // that changes nothing, so a stray Enter cannot throw the draft away.
  useEffect(() => {
    if (confirmTypeChange) keepEditingRef.current?.focus()
  }, [confirmTypeChange])

  const requestTypeChange = () => {
    if (!onChangeType) return
    if (draftEdited) setConfirmTypeChange(true)
    else onChangeType()
  }

  const errors = useMemo(() => validateGraphSpec(draft), [draft])
  const errorsFor = (path: string) => errors.filter((error) => error.path === path)

  // The preview follows typing after a short pause; inputs never wait. While the
  // delay is running the preview is labelled "Updating preview…" so the frame on
  // screen is never mistaken for the expression being typed.
  const previewDraft = useDebouncedValue(draft, 220)
  const previewPending = previewDraft !== draft
  const [previewHost, previewWidth] = useElementWidth<HTMLDivElement>(340)
  const previewHeight = Math.max(220, Math.min(340, Math.round(previewWidth * 0.74)))

  const patchCurve = (id: string, patch: Partial<GraphCurve> | ((curve: GraphCurve) => Partial<GraphCurve>)) => {
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        curves: current.definition.curves.map((curve) =>
          curve.id === id
            ? { ...curve, ...(typeof patch === 'function' ? patch(curve) : patch) }
            : curve,
        ),
      },
    }))
  }

  const addCurve = () => {
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        curves: appendCurve(current.definition.curves),
      },
    }))
  }

  const removeCurve = (id: string) => {
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        curves: current.definition.curves.filter((curve) => curve.id !== id),
      },
    }))
    if (activeCurveId === id) setActiveCurveId('')
  }

  const applyTemplate = (template: (typeof EXPRESSION_TEMPLATES)[number]) => {
    const target = activeCurveId || draft.definition.curves[0]?.id
    if (!target) return
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        parameters: template.parameters
          ? template.parameters.map((parameter) => ({ ...parameter }))
          : current.definition.parameters,
        curves: current.definition.curves.map((curve) =>
          curve.id === target
            ? { ...curve, expression: template.expression, visible: true }
            : curve,
        ),
      },
    }))
  }

  const addParameter = () => {
    const used = new Set(draft.definition.parameters.map((item) => item.name))
    const candidate = ['a', 'b', 'c', 'k', 'm', 'n', 'p', 'q'].find((name) => !used.has(name))
    if (!candidate) return
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        parameters: [
          ...current.definition.parameters,
          { name: candidate, value: 1, min: -5, max: 5, step: 0.1 },
        ],
      },
    }))
  }

  const patchParameter = (index: number, patch: Partial<GraphParameter>) => {
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        parameters: current.definition.parameters.map((parameter, i) =>
          i === index ? { ...parameter, ...patch } : parameter,
        ),
      },
    }))
  }

  const removeParameter = (index: number) => {
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        parameters: current.definition.parameters.filter((_, i) => i !== index),
      },
    }))
  }

  const setView = (patch: Partial<GraphSpec['view']>) => {
    setDraft((current) => ({ ...current, view: { ...current.view, ...patch } }))
  }

  /** Pan/zoom in the preview is written back into the draft, so Add saves it. */
  const handlePreviewView = (view: GraphSpec['view']) => {
    setDraft((current) => ({ ...current, view }))
  }

  const zoomPreview = (factor: number) => {
    const { xMin, xMax, yMin, yMax } = draft.view
    const centreX = (xMin + xMax) / 2
    const centreY = (yMin + yMax) / 2
    const halfX = ((xMax - xMin) / 2) * factor
    const halfY = ((yMax - yMin) / 2) * factor
    setView({ xMin: centreX - halfX, xMax: centreX + halfX, yMin: centreY - halfY, yMax: centreY + halfY })
  }

  const fitPreview = () => {
    const fitted = fitViewToSpec(draft, { width: previewWidth, height: previewHeight })
    setView(fitted ?? { ...DEFAULT_VIEW })
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (errors.length > 0) return
    onSave(draft)
  }

  return (
    <form
      className="dialog-surface graph-editor-surface"
      aria-labelledby={titleId}
      onSubmit={handleSubmit}
    >
      <div className="dialog-header">
        <div>
          <h2 id={titleId}>{initialSpec ? 'Edit graph' : 'Add graph'}</h2>
          <p className="graph-editor-subtitle">
            A 2D graph of y = f(x). Angles are in radians, so <code>sin(x)</code> behaves as students
            expect.
          </p>
        </div>
        {!initialSpec && onChangeType && !confirmTypeChange ? (
          <button type="button" className="btn btn-ghost btn-xs" onClick={requestTypeChange}>
            ← Change graph type
          </button>
        ) : null}
      </div>

      {confirmTypeChange ? (
        <div className="editor-inline-confirm" role="status">
          <span>
            Changing the type opens the picker again and discards this graph.
          </span>
          <button type="button" className="btn btn-secondary btn-xs" onClick={onChangeType}>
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
      ) : null}

      <div className="editor-layout">
        <div className="editor-main">
          <fieldset className="graph-fieldset">
            <legend>
              Graph type
            </legend>
            <div className="editor-object-head">
              <span className="editor-object-kind">2D graph</span>
              <HelpTip label="About the 2D graph type">
                {onChangeType
                  ? 'Functions on x and y axes — one plot, up to six curves. Need a surface instead? Change the graph type.'
                  : 'Functions on x and y axes — one plot, up to six curves. A saved graph keeps the type it was created with.'}
              </HelpTip>
            </div>
          </fieldset>

          <fieldset className="graph-fieldset" aria-describedby="graph-functions-help">
            <legend>
              Functions
              <span className="graph-legend-add">
                {draft.definition.curves.length}/{GRAPH_LIMITS.maxCurves}
              </span>
            </legend>
            <p className="graph-type-note" id="graph-functions-help">
              Every curve shares the same axes.
            </p>

            <details className="editor-section graph-examples">
              <summary className="editor-section-summary">
                <span className="editor-section-chevron" aria-hidden="true">
                  <svg width="10" height="10" viewBox="0 0 10 10" focusable="false">
                    <path d="M3 1.5 7 5l-4 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                  </svg>
                </span>
                <span className="editor-section-title">Examples</span>
                <span className="editor-section-hint">
                  {EXPRESSION_TEMPLATES.length} functions to start from
                </span>
              </summary>
              <div className="graph-template-row" role="group" aria-label="Examples">
                {EXPRESSION_TEMPLATES.map((template) => (
                  <button
                    key={template.label}
                    type="button"
                    className="graph-template-chip"
                    title={template.title}
                    onClick={() => applyTemplate(template)}
                  >
                    {template.label}
                  </button>
                ))}
              </div>
            </details>

            {draft.definition.curves.map((curve, index) => {
              const inputId = `graph-expression-${curve.id}`
              const errorId = `${inputId}-error`
              const expressionErrors = errorsFor(`definition.curves.${index}.expression`)
              const restrictionErrors = errorsFor(`definition.curves.${index}.restriction`)
              const labelErrors = errorsFor(`definition.curves.${index}.label`)
              const canRemove = draft.definition.curves.length > 1
              return (
                <div
                  className="editor-object-card"
                  key={curve.id}
                  onFocus={() => setActiveCurveId(curve.id)}
                >
                  <div className="editor-object-head">
                    {/* The colour identifies the curve in the plot, so it leads
                        the row; the palette is a compact popover rather than
                        eight swatches that wrap into a vertical stack. */}
                    <CurveColourPicker
                      value={curve.style.color}
                      label={`Colour of ${curve.label || `curve ${index + 1}`}`}
                      onChange={(color) => patchCurve(curve.id, { style: { ...curve.style, color } })}
                    />
                    <label className="graph-field-label" htmlFor={`graph-label-${curve.id}`}>
                      Name
                      <input
                        id={`graph-label-${curve.id}`}
                        className="graph-text-input graph-label-input"
                        value={curve.label ?? ''}
                        placeholder={`f${index + 1}`}
                        onChange={(event) => patchCurve(curve.id, { label: event.target.value })}
                        aria-invalid={labelErrors.length > 0}
                      />
                    </label>

                    <div className="editor-object-actions">
                      <IconButton
                        label={curve.visible ? `Hide ${curve.label || `curve ${index + 1}`}` : `Show ${curve.label || `curve ${index + 1}`}`}
                        pressed={curve.visible}
                        onClick={() => setDraft((current) => ({
                          ...current,
                          definition: {
                            ...current.definition,
                            curves: setCurveVisible(current.definition.curves, curve.id, !curve.visible),
                          },
                        }))}
                      >
                        {curve.visible ? <EyeIcon /> : <EyeOffIcon />}
                      </IconButton>

                      {/* Duplicate, reorder and remove are one-off actions: they
                          live behind the overflow trigger so the row keeps its
                          colour, name and expression on one line. */}
                      <IconMenu
                        triggerLabel={`More actions for ${curve.label || `curve ${index + 1}`}`}
                        items={[
                          {
                            id: 'duplicate',
                            label: `Duplicate ${curve.label || `curve ${index + 1}`}`,
                            icon: 'copy',
                            disabled: draft.definition.curves.length >= GRAPH_LIMITS.maxCurves,
                          },
                          {
                            id: 'move-up',
                            label: `Move ${curve.label || `curve ${index + 1}`} up`,
                            icon: 'arrowUp',
                            disabled: index === 0,
                          },
                          {
                            id: 'move-down',
                            label: `Move ${curve.label || `curve ${index + 1}`} down`,
                            icon: 'arrowDown',
                            disabled: index === draft.definition.curves.length - 1,
                          },
                          {
                            id: 'remove',
                            label: `Remove ${curve.label || `curve ${index + 1}`}`,
                            icon: 'trash',
                            danger: true,
                            disabled: !canRemove,
                            separatorBefore: true,
                          },
                        ]}
                        onSelect={(action) => {
                          if (action === 'remove') {
                            removeCurve(curve.id)
                            return
                          }
                          setDraft((current) => ({
                            ...current,
                            definition: {
                              ...current.definition,
                              curves:
                                action === 'duplicate'
                                  ? duplicateCurve(current.definition.curves, curve.id)
                                  : moveCurve(
                                      current.definition.curves,
                                      curve.id,
                                      action === 'move-up' ? -1 : 1,
                                    ),
                            },
                          }))
                        }}
                      />
                    </div>
                  </div>

                  <div className="graph-curve-main">
                    <label className="graph-field-label" htmlFor={inputId}>
                      y =
                    </label>
                    <input
                      id={inputId}
                      className={
                        expressionErrors.length > 0
                          ? 'graph-text-input has-error'
                          : 'graph-text-input'
                      }
                      value={curve.expression}
                      onChange={(event) => patchCurve(curve.id, { expression: event.target.value })}
                      aria-invalid={expressionErrors.length > 0}
                      aria-describedby={expressionErrors.length > 0 ? errorId : undefined}
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="off"
                      placeholder="e.g. x^2 - 3"
                    />
                    {expressionErrors.length > 0 ? (
                      <p className="graph-field-error" id={errorId} role="alert">
                        {expressionErrors[0].message}
                        <span className="graph-field-hint"> {FUNCTION_HELP}</span>
                      </p>
                    ) : (
                      <p className="graph-field-hint">
                        {FUNCTION_HELP}. log is base 10; ln is natural.
                      </p>
                    )}
                  </div>

                  <details className="editor-section">
                    <summary className="editor-section-summary">
                      <span className="editor-section-chevron" aria-hidden="true">
                        <svg width="10" height="10" viewBox="0 0 10 10" focusable="false">
                          <path d="M3 1.5 7 5l-4 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                        </svg>
                      </span>
                      <span className="editor-section-title">Domain</span>
                      <span className="editor-section-hint">
                        {curve.restriction
                          ? `x between ${curve.restriction.min} and ${curve.restriction.max}`
                          : 'all real x'}
                      </span>
                    </summary>
                    <div className="editor-section-body">
                      <Toggle
                        label="Restrict this curve to an x interval"
                        checked={curve.restriction != null}
                        onChange={(enabled) =>
                          patchCurve(curve.id, {
                            restriction: enabled
                              ? { min: draft.definition.domain.min, max: draft.definition.domain.max }
                              : null,
                          })
                        }
                      />
                      {curve.restriction ? (
                        <div className="graph-field-row">
                          <NumberField
                            label="x from"
                            compact
                            value={curve.restriction.min}
                            onChange={(min) =>
                              patchCurve(curve.id, {
                                restriction: { ...curve.restriction!, min },
                              })
                            }
                          />
                          <NumberField
                            label="x to"
                            compact
                            value={curve.restriction.max}
                            onChange={(max) =>
                              patchCurve(curve.id, {
                                restriction: { ...curve.restriction!, max },
                              })
                            }
                          />
                        </div>
                      ) : null}
                      {restrictionErrors.length > 0 ? (
                        <p className="graph-field-error" role="alert">{restrictionErrors[0].message}</p>
                      ) : null}
                    </div>
                  </details>
                </div>
              )
            })}

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={draft.definition.curves.length >= GRAPH_LIMITS.maxCurves}
              onClick={addCurve}
              title={
                draft.definition.curves.length >= GRAPH_LIMITS.maxCurves
                  ? `A graph holds at most ${GRAPH_LIMITS.maxCurves} curves.`
                  : 'Add another function to the same axes'
              }
            >
              + Add another function
            </button>
          </fieldset>

          <EditorSection
            title="Domain and range"
            hint="Where the graph is defined and what the card shows"
          >
            <div className="graph-field-row">
              <NumberField
                label="Domain from"
                compact
                value={draft.definition.domain.min}
                onChange={(min) =>
                  setDraft((current) => ({
                    ...current,
                    definition: { ...current.definition, domain: { ...current.definition.domain, min } },
                  }))
                }
              />
              <NumberField
                label="to"
                compact
                value={draft.definition.domain.max}
                onChange={(max) =>
                  setDraft((current) => ({
                    ...current,
                    definition: {
                      ...current.definition,
                      domain: { ...current.definition.domain, max },
                    },
                  }))
                }
              />
            </div>
            {errorsFor('definition.domain').length > 0 ? (
              <p className="graph-field-error" role="alert">
                {errorsFor('definition.domain')[0].message}
              </p>
            ) : null}

            <label className="graph-inline-field">
              <span>Opening view</span>
              <select
                className="graph-text-input"
                value={viewRangeMode(draft.view)}
                onChange={(event) => setView({ rangeMode: event.target.value as RangeMode })}
              >
                <option value="auto">Auto — frame the curves</option>
                <option value="fixed">Fixed — these bounds are the lesson</option>
                <option value="explore">Explore — students may zoom out</option>
              </select>
            </label>

            <div className="graph-field-row">
              <NumberField label="x min" compact value={draft.view.xMin} onChange={(xMin) => setView({ xMin, rangeMode: 'fixed' })} />
              <NumberField label="x max" compact value={draft.view.xMax} onChange={(xMax) => setView({ xMax, rangeMode: 'fixed' })} />
            </div>
            <div className="graph-field-row">
              <NumberField label="y min" compact value={draft.view.yMin} onChange={(yMin) => setView({ yMin, rangeMode: 'fixed' })} />
              <NumberField label="y max" compact value={draft.view.yMax} onChange={(yMax) => setView({ yMax, rangeMode: 'fixed' })} />
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={fitPreview}
            >
              Fit to the curves
            </button>
          </EditorSection>

          <EditorSection title="Axes, grid and legend" hint="What the plot shows besides the curves">
            <div className="graph-checkbox-row" role="group" aria-label="Plot elements">
              <Toggle label="Axes" checked={draft.view.showAxes} onChange={(showAxes) => setView({ showAxes })} />
              <Toggle label="Grid" checked={draft.view.showGrid} onChange={(showGrid) => setView({ showGrid })} />
              <Toggle label="Axis labels" checked={draft.view.showAxisLabels} onChange={(showAxisLabels) => setView({ showAxisLabels })} />
              <Toggle label="Legend" checked={draft.view.showLegend} onChange={(showLegend) => setView({ showLegend })} />
              <Toggle label="Equal scale on both axes" checked={draft.view.lockAspect} onChange={(lockAspect) => setView({ lockAspect })} />
            </div>
            <p className="graph-type-note">
              Equal scale keeps a circle round and a 45° line at 45°. Turning it off lets the plot fill
              a wide card, which would distort apparent slopes and angles.
            </p>
          </EditorSection>

          <EditorSection
            title="Parameters and sliders"
            hint={`${draft.definition.parameters.length} declared`}
          >
            <p className="graph-type-note">
              A parameter is a letter such as <code>a</code> or <code>b</code> that the class can drag.
              Declare it here, then use it in an expression: <code>a*x^2 + b</code>.
            </p>
            {draft.definition.parameters.map((parameter, index) => (
              <div className="graph-parameter-row" key={`${parameter.name}-${index}`}>
                <label className="graph-inline-field is-compact">
                  <span>Name</span>
                  <input
                    className="graph-text-input"
                    value={parameter.name}
                    onChange={(event) => patchParameter(index, { name: event.target.value })}
                  />
                </label>
                <NumberField label="Start" compact value={parameter.value} onChange={(value) => patchParameter(index, { value })} />
                <NumberField label="Min" compact value={parameter.min ?? -5} onChange={(min) => patchParameter(index, { min })} />
                <NumberField label="Max" compact value={parameter.max ?? 5} onChange={(max) => patchParameter(index, { max })} />
                <NumberField label="Step" compact value={parameter.step ?? 0.1} onChange={(step) => patchParameter(index, { step })} />
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => removeParameter(index)}
                >
                  Remove
                </button>
              </div>
            ))}
            {errorsFor('definition.parameters').length > 0 ? (
              <p className="graph-field-error" role="alert">
                {errorsFor('definition.parameters')[0].message}
              </p>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={addParameter}
              disabled={draft.definition.parameters.length >= 8}
            >
              + Add a parameter
            </button>
          </EditorSection>
        </div>

        <aside className="editor-preview" aria-label="Preview">
          <div className="editor-preview-head">
            <h3>Preview</h3>
            <div className="editor-preview-controls" role="group" aria-label="Preview zoom">
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => zoomPreview(1.25)}>
                Zoom out
              </button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => zoomPreview(0.8)}>
                Zoom in
              </button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={fitPreview}>
                Fit
              </button>
            </div>
          </div>
          <div
            className="editor-preview-frame"
            ref={previewHost}
            aria-busy={previewPending}
            style={{ height: previewHeight }}
          >
            {previewPending ? (
              <span className="editor-preview-status" role="status">
                Updating preview…
              </span>
            ) : null}
            <GraphCanvas
              spec={previewDraft}
              width={Math.max(240, previewWidth)}
              height={previewHeight}
              interactive
              boardZoom={1}
              onViewPreview={handlePreviewView}
              onViewCommit={handlePreviewView}
            />
          </div>
          <p className="graph-type-note">Drag to pan, scroll to zoom.</p>
        </aside>
      </div>

      <div className="dialog-actions">
        {errors.length > 0 ? (
          <p className="graph-field-error" role="status">
            Fix {errors.length === 1 ? 'the highlighted problem' : `${errors.length} problems`}{' '}
            before saving.
          </p>
        ) : null}
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={errors.length > 0}>
          {initialSpec ? 'Save changes' : 'Add to board'}
        </button>
      </div>
    </form>
  )
}

