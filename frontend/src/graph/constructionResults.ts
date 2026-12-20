/** Presentation only: values are formatted by the construction that calculated them. */
export interface MathResultValue {
  label: string
  value: string
  approximate?: boolean
}

export interface MathResultPresentation {
  values?: readonly MathResultValue[]
  /** Normally the plot shows the primary answer; paired magnitudes need both. */
  compactCount?: number
  status?: string
  context?: string
  /** Distinguish neighbouring results without repeating a long expression. */
  compactContext?: string
  formula?: string
  caveat?: string
}

export interface MathResultReadout {
  id: string
  text: string
  detail?: string
  tone: 'ok' | 'warn' | 'error'
  result?: MathResultPresentation
}

/** A missing or non-finite estimate is not an answer, even when zero is valid. */
export function mathEstimate(
  label: string,
  value: number | null,
  format: (value: number) => string,
): MathResultValue[] {
  return value === null || !Number.isFinite(value)
    ? []
    : [{ label, value: format(value), approximate: true }]
}
