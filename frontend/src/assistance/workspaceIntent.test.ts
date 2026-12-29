import { expect,it } from 'vitest'
import { availableOperations,buildIntent,initialForm,domainLabel,checkedCalculusPreview,calculusGraphAction } from './workspaceIntent.ts'
const capabilities={schema_version:1 as const,exact:true,checked:true,plot:true,language:false as const}
it('does not infer a real domain, variables, graph orientation or approximate decimals',()=>{
  const initial=initialForm(capabilities)
  const intent=buildIntent({...initial,text:'0.10000000000000000001+0.2',variables:'',operation:'evaluate'})
  expect(intent.domain).toEqual({kind:'unspecified'});expect(intent.variables).toEqual([]);expect(intent.evaluation_point).toBeNull()
  const restricted=buildIntent({...initial,text:'x^2=1',domain:'interval',lower:'-0.10000000000000000001',upper:'2',lowerClosed:false})
  expect(restricted.domain).toEqual({kind:'interval',variable:'x',lower:'-0.10000000000000000001',upper:'2',lower_closed:false,upper_closed:true})
  expect(domainLabel(restricted.domain)).toBe('x ∈ (-0.10000000000000000001, 2]')
})
it('supports explicit half-line, rectangle, evaluation point and units without free form assumptions',()=>{
  const initial=initialForm(capabilities)
  expect(buildIntent({...initial,text:'sqrt(x)=1',domain:'halfline',bound:'0',closed:true}).domain).toEqual({kind:'halfline',variable:'x',bound:'0',side:'lower',closed:true})
  const rectangle=buildIntent({...initial,text:'z=x*y',operation:'create_graph',variables:'x,y',domain:'rectangle',lower:'-1',upper:'1',secondLower:'0',secondUpper:'2'})
  expect(rectangle.domain).toMatchObject({kind:'rectangle',first:{variable:'x'},second:{variable:'y'}})
  expect(buildIntent({...initial,text:'sin(x)',operation:'evaluate',domain:'reals',point:'30',angles:'degrees'})).toMatchObject({evaluation_point:{variable:'x',value:'30'},units:[{variable:'x',unit:'degrees'}],assumptions:[]})
})
it('never offers unsupported provider actions or a solve without checked capability',()=>{
  expect(availableOperations({...capabilities,checked:false})).toEqual(['create_graph'])
  expect(availableOperations({...capabilities,plot:false})).not.toContain('solve_and_graph')
  expect(availableOperations(capabilities)).not.toContain('word_problem')
  expect(()=>buildIntent({...initialForm(capabilities),text:'x=1',variables:'x,x'})).toThrow('distinct')
  expect(()=>buildIntent({...initialForm(capabilities),text:'x=1',domain:'interval'})).toThrow('bounds')
})


it('optional calculus graph requires the same checked parent, reading, source and input revision',()=>{
  const base:import('./contracts.ts').InterpretRequest={schema_version:1,kind:'interpret',request_id:'synthetic_formula',tab_scope:'a'.repeat(64),input_revision:2,source:{kind:'typed',origin:'synthetic',source_version:3,text:'x^2'},operation:'differentiate',variables:['x'],domain:{kind:'reals'},assumptions:[],units:[]}
  const reading:import('./contracts.ts').ProposedReading={operation:'differentiate',variables:['x'],domain:{kind:'reals'},assumptions:[],units:[],expressions:['x^2'],uncertain_spans:[]}
  const parent:import('./contracts.ts').DraftSnapshot={schema_version:1,request_id:'synthetic_verify',job_id:'synthetic_job',input_revision:2,source_kind:'typed',source_version:3,operation:'differentiate',created_at:new Date().toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),outcome:{status:'exact_checked',reading,claims:[{kind:'exact_relation',relation:'d/dx = 2*x',claim_id:'synthetic_relation',check_type:'derivative',exclusions:[],units:[]}],steps:[],receipts:[]}}
  expect(calculusGraphAction('differentiate')).toBe('Preview original and derivative')
  expect(calculusGraphAction('critical_points')).toBe('Preview function and critical points')
  expect(calculusGraphAction('solve_and_graph')).toBeNull()
  expect(checkedCalculusPreview(base,parent,reading)).toBe(true)
  expect(checkedCalculusPreview({...base,input_revision:3},parent,reading)).toBe(false)
  expect(checkedCalculusPreview({...base,source:{...base.source,source_version:4}},parent,reading)).toBe(false)
  expect(checkedCalculusPreview({...base,source:{kind:'typed',origin:'synthetic',source_version:3,text:'2*x'}},parent,reading)).toBe(false)
  expect(checkedCalculusPreview(base,parent,{...reading,expressions:['2*x']})).toBe(false)
  expect(checkedCalculusPreview(base,{...parent,outcome:{status:'pending'}},reading)).toBe(false)
})
