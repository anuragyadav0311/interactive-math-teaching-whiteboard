import { independentVariable, dependentVariable } from '../../graph/orientation.ts'
import { graphAuthoringIssues,legacyNotationWarning } from '../../graph/authoring.ts'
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
import { ColourPicker } from '../ui/ColourPicker.tsx'
import { HelpTip } from '../ui/HelpTip.tsx'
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
  canWrite?: boolean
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
  canWrite = true,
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

interface GraphEditorFormProps {
  canWrite: boolean
  initialSpec: GraphSpec | null
  nextIndex?: number
  newPlacement?: Partial<GraphPlacement>
  onSave: (spec: GraphSpec) => void
  onCancel: () => void
  onChangeType?: () => void
}

function GraphEditorForm({
  canWrite,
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

  const notationIssues=useMemo(()=>graphAuthoringIssues(draft,initialSpec),[draft,initialSpec])
  const errors = useMemo(() => [...notationIssues.filter(issue=>!issue.legacy).map(issue=>issue.error),...validateGraphSpec(draft)], [draft,notationIssues])
  const errorsFor = (path: string) => errors.filter((error) => error.path === path)

  // The preview follows typing after a short pause; inputs never wait. While the
  // delay is running the preview is labelled "Updating preview…" so the frame on
  // screen is never mistaken for the expression being typed.
  const previewDraft = useDebouncedValue(draft, 220)
  const previewPending = previewDraft !== draft
  const previewAmbiguous=graphAuthoringIssues(previewDraft,initialSpec).some(issue=>!issue.legacy)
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
        curves: appendCurve(current.definition.curves, ''),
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
            ? { ...curve, expression: template.expression.replace(/x(?![a-z0-9_])/g, independentVariable(curve)), visible: true }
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
    if (!canWrite || errors.length > 0) return
    onSave(draft)
  }

  const activeCurve = draft.definition.curves.find(curve => curve.id === activeCurveId) ?? draft.definition.curves[0]
  const activeVariable = activeCurve ? independentVariable(activeCurve) : 'x'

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
            Plot y = f(x) and x = f(y) on shared Cartesian axes. Angles are in radians.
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
            <div className="editor-object-help" id="graph-functions-help">
              <span>Shared x–y axes</span>
              <HelpTip label="Expression syntax help">
                Enter an expression in {activeVariable}, such as {activeVariable}^2 or 2*sin({activeVariable}). Choose the independent variable using the equation prefix. Supported functions: {FUNCTION_HELP}. log is base 10; ln is natural. Angles are in radians.
              </HelpTip>
            </div>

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
                    title={activeVariable === 'x' ? template.title : `x = ${template.expression.replace(/x(?![a-z0-9_])/g, 'y')}`}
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
                  className="editor-object-card editor-curve-card"
                  key={curve.id}
                  onFocus={() => setActiveCurveId(curve.id)}
                >
                  <div className="editor-object-head">
                    {/* The colour identifies the curve in the plot, so it leads
                        the row; the palette is a compact popover rather than
                        eight swatches that wrap into a vertical stack. */}
                    <ColourPicker
                      colors={CURVE_COLORS}
                      value={curve.style.color}
                      label={`Colour of ${curve.label || `curve ${index + 1}`}`}
                      onChange={(color) => patchCurve(curve.id, { style: { ...curve.style, color } })}
                    />
                    <div className="graph-curve-main">
                      <label className="sr-only" htmlFor={inputId}>{dependentVariable(curve)} =</label>
                      <select className="graph-orientation-select graph-text-input"
                        aria-label={`Orientation of curve ${index + 1}`}
                        value={independentVariable(curve)}
                        onChange={(event) => patchCurve(curve.id, { independentVariable: event.target.value === 'y' ? 'y' : undefined })}>
                        <option value="x">y =</option>
                        <option value="y">x =</option>
                      </select>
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
                        placeholder={`e.g. ${independentVariable(curve)}^2 - 3`}
                      />
                      {expressionErrors.length > 0 ? (
                        <p className="graph-field-error" id={errorId} role="alert">
                          {expressionErrors[0].message} {expressionErrors[0].code === 'UNDECLARED_PARAMETER' ? `Use ${independentVariable(curve)} as the independent variable.` : ''}
                        </p>
                      ) : null}
                      {notationIssues.some(issue=>issue.legacy&&issue.error.path===`definition.curves.${index}.expression`)?<p className="graph-type-note" role="status">{legacyNotationWarning}</p>:null}
                    </div>
                    <label className="graph-field-label curve-name" htmlFor={`graph-label-${curve.id}`}>
                      <span className="sr-only">Name of curve {index + 1} (optional)</span>
                      <input
                        id={`graph-label-${curve.id}`}
                        className="graph-text-input graph-label-input"
                        value={curve.label ?? ''}
                        placeholder="Name (optional)"
                        onChange={(event) => patchCurve(curve.id, { label: event.target.value })}
                        aria-invalid={labelErrors.length > 0}
                        aria-describedby={labelErrors.length ? `graph-label-${curve.id}-error` : undefined}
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

                  {labelErrors.length > 0 ? (
                    <p className="graph-field-error" id={`graph-label-${curve.id}-error`} role="alert">{labelErrors[0].message}</p>
                  ) : null}

                  <details className="editor-section">
                    <summary className="editor-section-summary">
                      <span className="editor-section-chevron" aria-hidden="true">
                        <svg width="10" height="10" viewBox="0 0 10 10" focusable="false">
                          <path d="M3 1.5 7 5l-4 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                        </svg>
                      </span>
                      <span className="editor-section-title">Domain and appearance</span>
                      <span className="editor-section-hint">
                        {restrictionErrors.length ? 'Check domain' : curve.restriction
                          ? `${independentVariable(curve)} between ${curve.restriction.min} and ${curve.restriction.max}`
                          : `all real ${independentVariable(curve)}`}
                      </span>
                    </summary>
                    <div className="editor-section-body">
                      <Toggle
                        label={`Restrict this curve to ${independentVariable(curve) === 'y' ? 'a y' : 'an x'} interval`}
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
                            label={`${independentVariable(curve)} from`}
                            compact
                            value={curve.restriction.min}
                            onChange={(min) =>
                              patchCurve(curve.id, {
                                restriction: { ...curve.restriction!, min },
                              })
                            }
                          />
                          <NumberField
                            label={`${independentVariable(curve)} to`}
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
                      <div className="graph-field-row">
                        <label className="graph-inline-field is-compact">
                          <span>Line width</span>
                          <select className="graph-text-input" value={curve.style.width} onChange={(event) => patchCurve(curve.id, { style: { ...curve.style, width: Number(event.target.value) } })}>
                            {!Number.isInteger(curve.style.width) ? <option value={curve.style.width}>{curve.style.width}</option> : null}
                            {[1, 2, 3, 4, 5, 6, 7, 8].map((width) => <option key={width} value={width}>{width}</option>)}
                          </select>
                        </label>
                        <label className="graph-inline-field is-compact">
                          <span>Line style</span>
                          <select className="graph-text-input" value={curve.style.dash} onChange={(event) => patchCurve(curve.id, { style: { ...curve.style, dash: event.target.value as GraphCurve['style']['dash'] } })}>
                            <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
                          </select>
                        </label>
                      </div>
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
              Declare it here, then use it in an expression: <code>{`a*${activeVariable}^2 + b`}</code>.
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
            {previewAmbiguous?<p className="graph-field-error" role="status">Correct the notation before previewing a new expression.</p>:<GraphCanvas
              spec={previewDraft}
              width={Math.max(240, previewWidth)}
              height={previewHeight}
              interactive
              boardZoom={1}
              onViewPreview={handlePreviewView}
              onViewCommit={handlePreviewView}
            />}
          </div>
          <p className="graph-type-note">Drag to pan, scroll to zoom.</p>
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

