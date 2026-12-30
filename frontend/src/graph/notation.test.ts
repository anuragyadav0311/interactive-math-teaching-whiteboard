import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {expect,it} from 'vitest'
import {ambiguousMathSpan} from './notation.ts'
import {parseExpression,evaluate} from './expr.ts'
import {graphAuthoringIssues} from './authoring.ts'
import {createGraphSpec} from './spec.ts'
import {sourceMeaning,isExplicitMath} from '../assistance/semanticMeaning.ts'
import {initialForm,buildIntent,workspaceNotationIssues} from '../assistance/workspaceIntent.ts'

const rows=JSON.parse(readFileSync(resolve(fileURLToPath(new URL('../../../backend/tests/fixtures/math-notation-v1.json',import.meta.url))),'utf8')) as {raw:string;span:number[]|null;variables:string[];sexpr?:string;valueAtX2?:number;legacySexpr?:string;legacyValueAtX2?:number}[]
for(const {raw,span,variables,sexpr,valueAtX2,legacySexpr,legacyValueAtX2} of rows)it('authoring/read distinction '+raw,()=>{
  expect(ambiguousMathSpan(raw)).toEqual(span?{start:span[0],end:span[1]}:null)
  if(span){
    expect(()=>parseExpression(raw,[],{authoring:true,variables})).toThrow('full exponent')
    expect(isExplicitMath(raw)).toBe(true)
  }else{
    const parsed=parseExpression(raw,[],{authoring:true,variables})
    expect(parsed.sexpr).toBe(sexpr)
    expect(evaluate(parsed.ast,2)/(valueAtX2??1)).toBeCloseTo(1,12)
  }
  if(legacySexpr){
    const parsed=parseExpression(raw,[],{variables})
    expect(parsed.sexpr).toBe(legacySexpr)
    expect(evaluate(parsed.ast,2)/(legacyValueAtX2??1)).toBeCloseTo(1,12)
  }
})
it('retains the historical graph value and requires explicit conversion only for changed input',()=>{
  const before=createGraphSpec();before.definition.curves[0].expression='x²³'
  expect(evaluate(parseExpression('x²³').ast,2)).toBe(256)
  expect(graphAuthoringIssues(before,before)[0].legacy).toBe(true)
  expect(graphAuthoringIssues(before,null)[0].legacy).toBe(false)
  const after=structuredClone(before);after.definition.curves[0].expression='x^23'
  expect(graphAuthoringIssues(after,before)).toEqual([])
  expect(evaluate(parseExpression('x^23').ast,2)).toBe(8388608)
  expect(before.definition.curves[0].expression).toBe('x²³')
})
it('rejects the typed draft, bounds, point and semantic source without dispatch',()=>{
  const f=initialForm({schema_version:1,exact:true,checked:true,plot:true,language:false})
  expect(()=>buildIntent({...f,text:'x²³'})).toThrow('full exponent')
  expect(()=>buildIntent({...f,text:'x+1',operation:'evaluate',point:'2²3'})).toThrow('Evaluation point')
  expect(()=>buildIntent({...f,text:'x=1',domain:'interval',lower:'2²3',upper:'10'})).toThrow('Interval bound')
  expect(workspaceNotationIssues({...f,text:'x+1',operation:'evaluate',point:'2²3',domain:'interval',lower:'2²³',upper:'10'}).map(({label,raw,span})=>[label,raw.slice(span.start,span.end)])).toEqual([['Lower bound','²³'],['Evaluation point','²']])
  expect(workspaceNotationIssues({...f,text:'x=1',domain:'reals',lower:'2²3'})).toEqual([])
  expect(()=>sourceMeaning('Differentiate x²³')).toThrow('full exponent')
  expect(sourceMeaning('Differentiate x^23').formula).toBe('x^23')
  expect(sourceMeaning('Differentiate x².').formula).toBe('x^2')
})
