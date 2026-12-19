import { describe, expect, it } from 'vitest'
import { evaluateParabolaIntegral } from './parabolaIntegral.ts'

describe('InteractiveParabolaHero integral math', () => {
  it('computes exact values for multiples of 0.3', () => {
    expect(evaluateParabolaIntegral(0.3)).toEqual({ exact: true, text: '0.009', value: expect.closeTo(0.009, 12) })
    expect(evaluateParabolaIntegral(0.9)).toEqual({ exact: true, text: '0.243', value: expect.closeTo(0.243, 12) })
    expect(evaluateParabolaIntegral(1.5)).toEqual({ exact: true, text: '1.125', value: expect.closeTo(1.125, 12) })
    expect(evaluateParabolaIntegral(2.4)).toEqual({ exact: true, text: '4.608', value: expect.closeTo(4.608, 12) })
    expect(evaluateParabolaIntegral(2.1)).toEqual({ exact: true, text: '3.087', value: expect.closeTo(3.087, 12) })
  })

  it('rounds repeating decimals honestly to three decimal places', () => {
    const atOne = evaluateParabolaIntegral(1.0)
    expect(atOne.exact).toBe(false)
    expect(atOne.text).toBe('0.333')
    expect(atOne.value).toBeCloseTo(1 / 3, 12)

    const atTwo = evaluateParabolaIntegral(2.0)
    expect(atTwo.exact).toBe(false)
    expect(atTwo.text).toBe('2.667')
    expect(atTwo.value).toBeCloseTo(8 / 3, 12)
  })
})
