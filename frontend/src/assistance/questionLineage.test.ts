import {describe,it,expect} from 'vitest'
import {initialForm} from './workspaceIntent.ts'
import {axisGuidance,createQuestionLineage,currentQuestionLineage,questionReadingChanged} from './questionLineage.ts'
const caps={schema_version:1 as const,exact:true,checked:true,plot:true,language:false as const}
const form={...initialForm(caps,'2*x=8'),domain:'halfline' as const,bound:'3',side:'upper' as const,closed:false}
const original='Solve for real x: 2*x=8 with x<3.'
describe('private native graph orientation and ephemeral interpretation provenance',()=>{
 it('recognizes only explicit alternative graph axis forms without rewriting them',()=>{
  expect(axisGuidance('Graph x=y^2 over the real numbers.')).toBe('x_of_y')
  expect(axisGuidance('Graph z=x^2+y^2 on x in [-2,2] and y in [-1,1].')).toBe('z_of_xy')
  expect(axisGuidance('x=y^2')).toBe('x_of_y')
  expect(axisGuidance('Graph y=x^2.')).toBeNull()
  expect(axisGuidance('Solve for real x: x=3.')).toBeNull()
  expect(axisGuidance('Graph z=4.')).toBeNull()
 })
 it('binds private source, reviewed form and exact reader revision and expires without extending on corrections',()=>{
  const item=createQuestionLineage('image',original,{key:'hosted:'+'a'.repeat(32),label:'Approved reader'},form,1000)
  expect(item).toMatchObject({sourceKind:'image',original,readerKey:'hosted:'+'a'.repeat(32),reviewedForm:form,expiresAt:301000})
  expect(currentQuestionLineage(item,item.readerKey,300999)).toBe(item)
  expect(currentQuestionLineage(item,item.readerKey,301000)).toBeNull()
  expect(currentQuestionLineage(item,'hosted:'+'b'.repeat(32),2000)).toBeNull()
  expect(currentQuestionLineage(item,null,2000)).toBeNull()
  expect(questionReadingChanged(item,form)).toBe(false)
  expect(questionReadingChanged(item,{...form,text:'52*x=8'})).toBe(true)
  expect(questionReadingChanged(item,{...form,bound:'5'})).toBe(true)
  expect(questionReadingChanged(item,{...form,closed:true})).toBe(true)
  expect(item.reviewedForm.text).toBe('2*x=8')
 })
})
