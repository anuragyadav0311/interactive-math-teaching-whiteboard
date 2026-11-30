import { apiRequest } from './api.ts'

export interface DifferentiateRequest {
  equation: string
  x0: number
  y0: number
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  integralGridN?: number
  vectorGridN?: number
  vectorFieldP?: string | null
  vectorFieldQ?: string | null
}

export interface PointCalculusInfo {
  x0: number
  y0: number
  z0: number | null
  fxAtPoint: number | null
  fyAtPoint: number | null
  gradientMagnitude: number | null
}

export interface TangentPlaneInfo {
  equationText: string
  latex: string
  z0: number
  fx: number
  fy: number
}

export interface IntegralCell {
  x: number
  y: number
  width: number
  depth: number
  height: number
}

export interface DoubleIntegralInfo {
  approxValue: number
  gridN: number
  cellArea: number
  cells: IntegralCell[]
}

export interface VectorSample {
  x: number
  y: number
  dx: number
  dy: number
  magnitude: number
}

export interface VectorFieldInfo {
  mode: string
  pExpr: string
  qExpr: string
  vectors: VectorSample[]
}

export interface DifferentiateResponse {
  equation: string
  latex: string
  fxExpr: string
  fxLatex: string
  fyExpr: string
  fyLatex: string
  point: PointCalculusInfo
  tangentPlane: TangentPlaneInfo | null
  doubleIntegral: DoubleIntegralInfo
  vectorField: VectorFieldInfo
}

export async function differentiateEquation(
  payload: DifferentiateRequest,
): Promise<DifferentiateResponse> {
  return apiRequest<DifferentiateResponse>('/calculus/differentiate', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}
