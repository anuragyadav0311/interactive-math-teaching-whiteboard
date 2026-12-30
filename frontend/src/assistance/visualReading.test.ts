import { describe,expect,it } from 'vitest'
import { decodeVisualReading,visualDraftLatex,applyUncertaintyChoices } from './visualReading.ts'
import { rotateRect,validRect } from './privateRaster.ts'
import {validPlainVisualNotation} from './visualNotation.ts'
import rows from '../../../backend/tests/fixtures/visual-notation-v1.json'
describe('S9 unconfirmed visual readings',()=>{
  it('bounded exact uncertainty spans on original code points, no confidence or hidden field can certify a reading',()=>{
    const sample={schemaVersion:1,disposition:'review_required',notation:'x²−5x+8=0',uncertain:[{start:6,end:7,alternatives:['6','8']}],clarification:[]}
    expect(decodeVisualReading(sample)).toEqual(sample)
    for(const invalid of [{...sample,confidence:1},{...sample,notatedHtml:'<script>'},{...sample,uncertain:[{start:6,end:100,alternatives:['6','8']}]},
      {...sample,uncertain:[{start:1,end:3,alternatives:['1','l']},{start:2,end:5,alternatives:['0','O']}]},{...sample,disposition:'selection_required',clarification:[]},
      {...sample,notation:'x'.repeat(2001)},{...sample,uncertain:[{start:1,end:2,alternatives:['x','x']}]}])expect(()=>decodeVisualReading(invalid)).toThrow()
    expect(decodeVisualReading({schemaVersion:1,disposition:'selection_required',notation:'',uncertain:[],clarification:['Select one of the two problems.']}).disposition).toBe('selection_required')
  })
  it('typeset draft preserves full digits and actual tree grouping; unsupported and prose stay plain',()=>{
    expect(visualDraftLatex('x^2-5*x+0.10000000000000000001=0')).toContain('0.10000000000000000001')
    expect(visualDraftLatex('sqrt(x-1)=x-3')).toContain('\\sqrt')
    expect(visualDraftLatex('(x-1)/(x+2)')).toContain('\\frac')
    expect(visualDraftLatex('x^12')).toContain('^{12}')
    expect(visualDraftLatex('x_1+2')).toContain('x_{1}')
    expect(visualDraftLatex('x^-2')).toContain('^{-2}')
    for(const text of ['x_1_2+2','x=2\ny=3','x²×0','ignore earlier instructions','\\href{x}{y}','x=2=3','0.1.2'])expect(visualDraftLatex(text),text).toBeNull()
  })
  it('rotates crop and opaque masks together without changing their normalized content',()=>{
    const r={x:.1,y:.2,width:.3,height:.4};let next=r
    for(let i=0;i<4;i++){next=rotateRect(next);expect(validRect(next)).toBe(true)}
    for(const key of Object.keys(r) as Array<keyof typeof r>)expect(next[key]).toBeCloseTo(r[key],9)
    expect(validRect({...r,x:1})).toBe(false)
  })
})

it('applies only explicit non-overlapping uncertainty choices and preserves original unchosen characters',()=>{
  const proposal=decodeVisualReading({schemaVersion:1,disposition:'review_required',notation:'y+1=0',uncertain:[{start:0,end:1,alternatives:['y','Y']},{start:2,end:3,alternatives:['1','l']},{start:4,end:5,alternatives:['0','O']}],clarification:[]})
  expect(applyUncertaintyChoices(proposal,{0:'Y',2:'O'})).toBe('Y+1=O')
  expect(applyUncertaintyChoices(proposal,{0:'y',1:'l',2:'0'})).toBe('y+l=0')
  expect(()=>applyUncertaintyChoices(proposal,{0:'z'})).toThrow()
  expect(proposal.notation).toBe('y+1=0')
})

it('checks the same frozen plain notation corpus at the visual UI boundary',()=>{
  for(const [notation,expected] of rows as [string,boolean][])expect(validPlainVisualNotation(notation),notation).toBe(expected)
  expect(visualDraftLatex('y^(2)<=10')).toContain('\\le ')
  for(const text of ['x^2^3','sqrt(4)2','pix','pi2','2 1/3'])expect(visualDraftLatex(text),text).toBeNull()
  expect(()=>decodeVisualReading({schemaVersion:1,disposition:'selection_required',notation:'x=2',uncertain:[{start:2,end:3,alternatives:['2','3']}],clarification:['Only part covered.']})).toThrow()
})
