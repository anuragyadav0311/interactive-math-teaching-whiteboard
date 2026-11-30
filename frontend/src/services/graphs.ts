import { apiRequest } from './api.ts'

export interface GenerateGraphRequest {
  equation: string
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  steps?: number
  zClip?: number
}

export interface GenerateGraphResponse {
  equation: string
  latex: string
  xs: number[]
  ys: number[]
  zs: (number | null)[][]
  zMin: number
  zMax: number
  validPoints: number
}

export async function generateGraphSurface(
  payload: GenerateGraphRequest,
): Promise<GenerateGraphResponse> {
  return apiRequest<GenerateGraphResponse>('/graphs/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}
