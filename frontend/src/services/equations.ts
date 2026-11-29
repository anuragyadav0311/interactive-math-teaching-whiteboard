import { apiRequest } from './api.ts'

export interface ValidateEquationResponse {
  valid: boolean
  normalized_latex: string
  error: string | null
}

export async function validateEquation(
  latex: string,
  token: string,
): Promise<ValidateEquationResponse> {
  return apiRequest<ValidateEquationResponse>('/equations/validate', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ latex }),
  })
}
