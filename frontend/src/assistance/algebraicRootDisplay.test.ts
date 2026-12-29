import {describe,expect,it} from 'vitest'
import {algebraicRootDisplay} from './algebraicRootDisplay.ts'
describe('checked root display',()=>{
  it('keeps exact isolation certificate distinct from the display approximation',()=>{
    const value='RootOf(x^4 - 2*x^3 - x^2 + 6*x - 12; -1.90657852717231 < x < -1.90657852717230)'
    const shown=algebraicRootDisplay(value)
    expect(shown?.approximate).toBe('≈ -1.90657852717')
    expect(shown?.exact).toBe('Unique root of x^4 - 2*x^3 - x^2 + 6*x - 12 = 0 in -1.90657852717231 < x < -1.90657852717230')
  })
  it('does not treat ordinary exact roots, reversed ranges or unrecognized strings as algebraic display',()=>{
    for(const value of ['1/3','sqrt(2)','RootOf(x^4; 2 < x < -2)','RootOf(x^4; NaN < x < 2)','root(-1)']){
      expect(algebraicRootDisplay(value)).toBeNull()
    }
  })
})
