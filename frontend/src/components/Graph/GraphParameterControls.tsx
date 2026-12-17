import type { GraphParameter } from '../../types/graph.ts'

interface ParameterControlProps {
  parameter: GraphParameter
  readOnly?: boolean
  onChange: (value: number) => void
  onCommit: (value: number) => void
}

/**
 * A slider only when the spec defines a range.
 *
 * M7.4 forbids inventing a range: if `min`/`max` are absent the control is a
 * number input, so a teacher is never handed a made-up domain that would
 * silently clamp their parameter.
 */
function ParameterControl({ parameter, readOnly = false, onChange, onCommit }: ParameterControlProps) {
  const hasRange =
    typeof parameter.min === 'number' &&
    typeof parameter.max === 'number' &&
    parameter.min < parameter.max
  const step = parameter.step && parameter.step > 0 ? parameter.step : hasRange ? (parameter.max! - parameter.min!) / 100 : 0.1
  const inputId = `param-${parameter.name}`

  if (!hasRange) {
    return (
      <label className="graph-parameter" htmlFor={inputId}>
        <span className="graph-parameter-name">{parameter.name}</span>
        <input
          id={inputId}
          className="graph-parameter-number"
          type="number"
          step={step}
          disabled={readOnly}
          value={Number.isFinite(parameter.value) ? parameter.value : 0}
          onChange={(event) => {
            const value = Number(event.target.value)
            if (Number.isFinite(value)) onCommit(value)
          }}
        />
      </label>
    )
  }

  return (
    <label className="graph-parameter" htmlFor={inputId}>
      <span className="graph-parameter-name">{parameter.name}</span>
      <input
        id={inputId}
        className="graph-parameter-slider"
        type="range"
        min={parameter.min}
        max={parameter.max}
        step={step}
        disabled={readOnly}
        value={Math.min(parameter.max!, Math.max(parameter.min!, parameter.value))}
        // `input` gives live feedback while the handle moves. React maps
        // `onChange` for a range input to the native `input` event, so this
        // fires on every step of a drag; the page coalesces those into one
        // write per gesture, which is where the revision is bumped.
        onInput={(event) => onChange(Number((event.target as HTMLInputElement).value))}
        onChange={(event) => onCommit(Number(event.target.value))}
        aria-valuetext={`${parameter.name} = ${parameter.value}`}
      />
      <output className="graph-parameter-value" htmlFor={inputId}>
        {Number(parameter.value.toFixed(4))}
      </output>
    </label>
  )
}

export interface GraphParameterControlsProps {
  parameters: readonly GraphParameter[]
  readOnly?: boolean
  onChange: (parameter: GraphParameter, value: number) => void
  onCommit: (parameter: GraphParameter, value: number) => void
}

/**
 * Parameter controls for the contextual inspector: the graph card shows the
 * mathematics, the docked panel owns the sliders.
 */
export function GraphParameterControls({
  parameters,
  readOnly = false,
  onChange,
  onCommit,
}: GraphParameterControlsProps) {
  if (parameters.length === 0) return null
  return (
    <div className="graph-parameters" role="group" aria-label="Graph parameters">
      {parameters.map((parameter) => (
        <ParameterControl
          key={parameter.name}
          parameter={parameter}
          readOnly={readOnly}
          onChange={(value) => onChange(parameter, value)}
          onCommit={(value) => onCommit(parameter, value)}
        />
      ))}
    </div>
  )
}
