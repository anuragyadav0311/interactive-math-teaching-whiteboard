import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  createCurve,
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
import type {
  GraphCurve,
  GraphParameter,
  GraphPlacement,
  GraphSpec,
  RangeMode,
} from '../../types/graph.ts'
import { GraphCanvas } from './GraphCanvas.tsx'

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
}

/**
 * The graph editor.
 *
 * One dialog for create and edit. It owns a draft and nothing else: the live
 * board is updated by the caller on save, so cancelling leaves no trace. The
 * preview inside the dialog is the same `GraphCanvas` the board uses — there is
 * no second renderer for "preview mode", which is what keeps a template and a
 * hand-typed expression on exactly the same path.
 */
export function GraphEditor({ open, initialSpec, nextIndex, newPlacement, onSave, onClose }: GraphEditorProps) {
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
}

function GraphEditorForm({ initialSpec, nextIndex, newPlacement, onSave, onCancel }: GraphEditorFormProps) {
  const titleId = useId()
  const [draft, setDraft] = useState<GraphSpec>(
    () =>
      initialSpec ??
      frameNewGraph(createGraphSpec({ index: nextIndex, placement: newPlacement })),
  )
  const [activeCurveId, setActiveCurveId] = useState<string>(() => draft.definition.curves[0]?.id ?? '')
  const [showAdvanced, setShowAdvanced] = useState(false)

  const errors = useMemo(() => validateGraphSpec(draft), [draft])
  const errorsFor = (path: string) => errors.filter((error) => error.path === path)

  const patchCurve = (id: string, patch: Partial<GraphCurve> | ((curve: GraphCurve) => Partial<GraphCurve>)) => {
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        curves: current.definition.curves.map((curve) =>
          curve.id === id ? { ...curve, ...(typeof patch === 'function' ? patch(curve) : patch) } : curve,
        ),
      },
    }))
  }

  const applyTemplate = (expression: string, parameters?: readonly GraphParameter[]) => {
    const targetId = activeCurveId || draft.definition.curves[0]?.id
    if (!targetId) return
    setDraft((current) => {
      const existingNames = new Set(current.definition.parameters.map((item) => item.name))
      const additions = (parameters ?? []).filter((item) => !existingNames.has(item.name))
      return {
        ...current,
        definition: {
          ...current.definition,
          parameters: [...current.definition.parameters, ...additions],
          curves: current.definition.curves.map((curve) =>
            curve.id === targetId ? { ...curve, expression } : curve,
          ),
        },
      }
    })
  }

  const addCurve = () => {
    if (draft.definition.curves.length >= 6) return
    const curve = createCurve(draft.definition.curves.length, 'x')
    setDraft((current) => ({
      ...current,
      definition: { ...current.definition, curves: [...current.definition.curves, curve] },
    }))
    setActiveCurveId(curve.id)
  }

  const removeCurve = (id: string) => {
    if (draft.definition.curves.length <= 1) return
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        curves: current.definition.curves.filter((curve) => curve.id !== id),
      },
    }))
  }

  const addParameter = () => {
    if (draft.definition.parameters.length >= GRAPH_LIMITS.maxParameters) return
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
        parameters: current.definition.parameters.map((item, i) =>
          i === index ? { ...item, ...patch } : item,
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
              Cartesian function <code>y = f(x)</code>. Angles are in radians.
            </p>
          </div>
        </div>

        <div className="graph-editor-body">
          <div className="graph-editor-fields">
            <fieldset className="graph-fieldset">
              <legend>Graph type</legend>
              <p className="graph-type-note">
                <strong>y = f(x)</strong> — Cartesian function. Other graph types are not available
                yet.
              </p>
            </fieldset>

            <fieldset className="graph-fieldset">
              <legend>Functions</legend>

              <div className="graph-template-row" role="group" aria-label="Function templates">
                {EXPRESSION_TEMPLATES.map((template) => (
                  <button
                    key={template.label}
                    type="button"
                    className="graph-template-chip"
                    title={template.title}
                    onClick={() => applyTemplate(template.expression, template.parameters)}
                  >
                    {template.label}
                  </button>
                ))}
              </div>

              {draft.definition.curves.map((curve, index) => {
                const expressionErrors = errorsFor(`definition.curves.${index}.expression`)
                const restrictionErrors = errorsFor(`definition.curves.${index}.restriction`)
                const inputId = `graph-expression-${curve.id}`
                const errorId = `${inputId}-error`
                return (
                  <div className="graph-curve-row" key={curve.id}>
                    <div className="graph-curve-main">
                      <label className="graph-field-label" htmlFor={inputId}>
                        {index === 0 ? 'Expression' : `Function ${index + 1}`}
                      </label>
                      <div className="graph-expression-input">
                        <span aria-hidden="true" className="graph-y-prefix">
                          y =
                        </span>
                        <input
                          id={inputId}
                          className={
                            expressionErrors.length > 0
                              ? 'graph-text-input has-error'
                              : 'graph-text-input'
                          }
                          value={curve.expression}
                          spellCheck={false}
                          autoComplete="off"
                          autoFocus={index === 0}
                          onFocus={() => setActiveCurveId(curve.id)}
                          onChange={(event) => {
                            setActiveCurveId(curve.id)
                            patchCurve(curve.id, { expression: event.target.value })
                          }}
                          aria-invalid={expressionErrors.length > 0}
                          aria-describedby={expressionErrors.length > 0 ? errorId : undefined}
                        />
                      </div>
                      {expressionErrors.length > 0 ? (
                        <p className="graph-field-error" id={errorId} role="alert">
                          {expressionErrors[0].message}
                        </p>
                      ) : null}
                      <Toggle
                        label="Restrict x range"
                        checked={curve.restriction != null}
                        onChange={(enabled) => patchCurve(curve.id, {
                          restriction: enabled ? { ...draft.definition.domain } : undefined,
                        })}
                      />
                      {curve.restriction ? (
                        <div className="graph-domain-row" role="group" aria-label={`Restricted x range for function ${index + 1}`}>
                          <NumberField
                            label="Restricted x minimum"
                            value={curve.restriction.min}
                            onChange={(min) => patchCurve(curve.id, (current) => ({
                              restriction: current.restriction && { ...current.restriction, min },
                            }))}
                          />
                          <NumberField
                            label="Restricted x maximum"
                            value={curve.restriction.max}
                            onChange={(max) => patchCurve(curve.id, (current) => ({
                              restriction: current.restriction && { ...current.restriction, max },
                            }))}
                          />
                        </div>
                      ) : null}
                      {restrictionErrors.length > 0 ? (
                        <p className="graph-field-error" role="alert">{restrictionErrors[0].message}</p>
                      ) : null}
                    </div>

                    <div className="graph-curve-side">
                      <label className="graph-inline-field">
                        <span>Label</span>
                        <input
                          className="graph-text-input graph-label-input"
                          value={curve.label ?? ''}
                          maxLength={GRAPH_LIMITS.maxLabelChars}
                          onChange={(event) => patchCurve(curve.id, { label: event.target.value })}
                          aria-label={`Label for function ${index + 1}`}
                        />
                      </label>

                      <label className="graph-inline-field graph-inline-check">
                        <input
                          type="checkbox"
                          checked={curve.visible}
                          onChange={(event) =>
                            patchCurve(curve.id, { visible: event.target.checked })
                          }
                        />
                        <span>Visible</span>
                      </label>

                      <div className="graph-colour-row" role="group" aria-label="Line colour">
                        {CURVE_COLORS.map((color) => (
                          <button
                            key={color}
                            type="button"
                            className={
                              curve.style.color === color
                                ? 'graph-colour-dot is-selected'
                                : 'graph-colour-dot'
                            }
                            style={{ backgroundColor: color }}
                            aria-label={`Use colour ${color}`}
                            aria-pressed={curve.style.color === color}
                            onClick={() =>
                              patchCurve(curve.id, {
                                style: { ...curve.style, color },
                              })
                            }
                          />
                        ))}
                      </div>

                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={draft.definition.curves.length <= 1}
                        onClick={() => removeCurve(curve.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )
              })}

              <button
                type="button"
                className="btn btn-ghost btn-xs"
                disabled={draft.definition.curves.length >= 6}
                onClick={addCurve}
              >
                + Add function
              </button>

              <p className="graph-help">
                Operators <code>+ − * / ^</code>, parentheses, and <code>2x</code> for products.
                Functions: <code>{FUNCTION_HELP}</code>. Constants <code>pi</code> and{' '}
                <code>e</code>. <code>log</code> is base 10; <code>ln</code> is natural.
              </p>
            </fieldset>

            <fieldset className="graph-fieldset">
              <legend>Domain</legend>
              <div className="graph-domain-row">
                <NumberField
                  label="x minimum"
                  value={draft.definition.domain.min}
                  onChange={(min) =>
                    setDraft((current) => ({
                      ...current,
                      definition: {
                        ...current.definition,
                        domain: { ...current.definition.domain, min },
                      },
                    }))
                  }
                />
                <NumberField
                  label="x maximum"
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
              ) : (
                <p className="graph-help">
                  Sets the starting view and Fit range. To limit where a curve is drawn, use Restrict x range.
                </p>
              )}
            </fieldset>

            <fieldset className="graph-fieldset">
              <legend>
                Parameters
                <button
                  type="button"
                  className="btn btn-ghost btn-xs graph-legend-add"
                  disabled={
                    draft.definition.parameters.length >= GRAPH_LIMITS.maxParameters
                  }
                  onClick={addParameter}
                >
                  + Add
                </button>
              </legend>

              {draft.definition.parameters.length === 0 ? (
                <p className="graph-help">
                  Declare a parameter to make a graph adjustable — for example <code>a</code> in{' '}
                  <code>a*x^2</code>. Sliders appear on the graph card.
                </p>
              ) : (
                draft.definition.parameters.map((parameter, index) => (
                  <div className="graph-parameter-row" key={`${parameter.name}-${index}`}>
                    <input
                      className="graph-text-input graph-param-name"
                      value={parameter.name}
                      aria-label={`Parameter ${index + 1} name`}
                      maxLength={16}
                      onChange={(event) =>
                        patchParameter(index, { name: event.target.value.trim() })
                      }
                    />
                    <NumberField
                      label="Value"
                      compact
                      value={parameter.value}
                      onChange={(value) => patchParameter(index, { value })}
                    />
                    <NumberField
                      label="Min"
                      compact
                      value={parameter.min ?? -5}
                      onChange={(min) => patchParameter(index, { min })}
                    />
                    <NumberField
                      label="Max"
                      compact
                      value={parameter.max ?? 5}
                      onChange={(max) => patchParameter(index, { max })}
                    />
                    <NumberField
                      label="Step"
                      compact
                      value={parameter.step ?? 0.1}
                      onChange={(step) => patchParameter(index, { step })}
                    />
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => removeParameter(index)}
                      aria-label={`Remove parameter ${parameter.name}`}
                    >
                      ✕
                    </button>
                  </div>
                ))
              )}
              {errorsFor('definition.parameters').length > 0 ? (
                <p className="graph-field-error" role="alert">
                  {errorsFor('definition.parameters')[0].message}
                </p>
              ) : null}
            </fieldset>

            <fieldset className="graph-fieldset">
              <legend>Range</legend>
              <div className="graph-field-grid">
                <NumberField
                  label="x min"
                  compact
                  value={draft.view.xMin}
                  onChange={(xMin) =>
                    setDraft((current) => ({ ...current, view: { ...current.view, xMin } }))
                  }
                />
                <NumberField
                  label="x max"
                  compact
                  value={draft.view.xMax}
                  onChange={(xMax) =>
                    setDraft((current) => ({ ...current, view: { ...current.view, xMax } }))
                  }
                />
                <NumberField
                  label="y min"
                  compact
                  value={draft.view.yMin}
                  onChange={(yMin) =>
                    setDraft((current) => ({ ...current, view: { ...current.view, yMin } }))
                  }
                />
                <NumberField
                  label="y max"
                  compact
                  value={draft.view.yMax}
                  onChange={(yMax) =>
                    setDraft((current) => ({ ...current, view: { ...current.view, yMax } }))
                  }
                />
              </div>
              <label className="graph-inline-field">
                <span>Range mode</span>
                <select
                  className="graph-text-input"
                  value={viewRangeMode(draft.view)}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      view: {
                        ...current.view,
                        rangeMode: event.target.value as RangeMode,
                      },
                    }))
                  }
                >
                  <option value="auto">Auto — frame the curves</option>
                  <option value="fixed">Fixed — these bounds are the lesson</option>
                  <option value="explore">Explore freely — pan and zoom</option>
                </select>
              </label>
              <p className="graph-field-hint">
                {viewRangeMode(draft.view) === 'fixed'
                  ? 'The card will not pan or zoom: these bounds are the mathematical window students see.'
                  : viewRangeMode(draft.view) === 'auto'
                    ? 'New cards open fitted to their curves; the reader can still pan and zoom.'
                    : `Free navigation, bounded by the supported numeric limits (±${GRAPH_LIMITS.maxAbsDomain.toLocaleString()} units, spans up to ${GRAPH_LIMITS.maxDomainWidth.toLocaleString()}).`}
              </p>
            </fieldset>

            <fieldset className="graph-fieldset">
              <legend>
                Display
                <button
                  type="button"
                  className="btn btn-ghost btn-xs graph-legend-add"
                  aria-expanded={showAdvanced}
                  onClick={() => setShowAdvanced((value) => !value)}
                >
                  {showAdvanced ? 'Hide options' : 'More options'}
                </button>
              </legend>
              <div className="graph-toggle-row">
                <Toggle
                  label="Axes"
                  checked={draft.view.showAxes}
                  onChange={(showAxes) =>
                    setDraft((current) => ({ ...current, view: { ...current.view, showAxes } }))
                  }
                />
                <Toggle
                  label="Grid"
                  checked={draft.view.showGrid}
                  onChange={(showGrid) =>
                    setDraft((current) => ({ ...current, view: { ...current.view, showGrid } }))
                  }
                />
                <Toggle
                  label="Axis labels"
                  checked={draft.view.showAxisLabels}
                  onChange={(showAxisLabels) =>
                    setDraft((current) => ({
                      ...current,
                      view: { ...current.view, showAxisLabels },
                    }))
                  }
                />
                <Toggle
                  label="Legend"
                  checked={draft.view.showLegend}
                  onChange={(showLegend) =>
                    setDraft((current) => ({ ...current, view: { ...current.view, showLegend } }))
                  }
                />
              </div>
              {showAdvanced ? (
                <div className="graph-advanced-scale">
                  <Toggle
                    label="Equal scale on both axes"
                    checked={draft.view.lockAspect}
                    onChange={(lockAspect) =>
                      setDraft((current) => ({
                        ...current,
                        view: { ...current.view, lockAspect },
                      }))
                    }
                  />
                  <p className="graph-field-hint" id="graph-scale-hint">
                    {draft.view.lockAspect
                      ? 'Fit gives one unit of x and one unit of y the same length, so a slope looks like itself.'
                      : 'Independent axis scaling (advanced): x and y are stretched separately to fill the plot. This can distort apparent slopes and angles.'}
                  </p>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() =>
                      setDraft((current) => ({ ...current, view: { ...DEFAULT_VIEW } }))
                    }
                  >
                    Reset window
                  </button>
                </div>
              ) : null}
            </fieldset>
          </div>

          <aside className="graph-editor-preview" aria-label="Preview">
            <h3>Preview</h3>
            <div className="graph-preview-frame">
              <GraphCanvas
                spec={draft}
                width={360}
                height={280}
                interactive={false}
                boardZoom={1}
              />
            </div>
            {errors.length > 0 ? (
              <p className="graph-field-error" role="status">
                Fix {errors.length === 1 ? 'the highlighted problem' : `${errors.length} problems`}{' '}
                before saving.
              </p>
            ) : null}
          </aside>
        </div>

        <div className="dialog-actions">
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

interface NumberFieldProps {
  label: string
  value: number
  onChange: (value: number) => void
  compact?: boolean
}

/**
 * A numeric input that tolerates a half-typed value.
 *
 * `Number("")` is 0 and `Number("-")` is NaN, so binding straight to the parsed
 * number fights the teacher mid-keystroke. The field keeps its own text and only
 * reports a value once the text parses.
 */
function NumberField({ label, value, onChange, compact = false }: NumberFieldProps) {
  const [text, setText] = useState(String(value))
  const [lastValue, setLastValue] = useState(value)

  // Reset the draft when the value changes from outside (a template, a reset
  // button). Adjusting during render is React's documented pattern for derived
  // state; an effect would render one frame with the stale text.
  if (value !== lastValue) {
    setLastValue(value)
    setText(String(value))
  }

  return (
    <label className={compact ? 'graph-inline-field is-compact' : 'graph-inline-field'}>
      <span>{label}</span>
      <input
        className="graph-text-input graph-number-input"
        type="text"
        inputMode="decimal"
        value={text}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          const parsed = Number(next)
          if (next.trim() !== '' && Number.isFinite(parsed)) onChange(parsed)
        }}
        aria-label={label}
      />
    </label>
  )
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="graph-inline-field graph-inline-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  )
}
