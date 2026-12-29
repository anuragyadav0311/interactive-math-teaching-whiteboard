import {describe,it,expect} from 'vitest'
import {decodeBankCatalogue,decodeBankSelection,suggestBankTopics,type BankCatalogue,type BankSelection} from './questionBankClient.ts'
import {matchReviewedExamples,type ReviewedExample} from './bankExampleMatching.ts'
import {bankStudentProjection,bankTeacherProjection} from './questionBankPublication.ts'
const revision='a'.repeat(64)
const catalogue:BankCatalogue={schema_version:1,revision,count:2,sources:1,branches:[
  {id:'calculus',title:'Calculus',count:1},{id:'algebra',title:'Algebra',count:1},{id:'linear-algebra',title:'Linear algebra',count:0},{id:'statistics',title:'Statistics',count:0},{id:'proofs',title:'Proofs',count:0}],topics:[
  {id:'powers',branch:'calculus',title:'Power rule',description:'Powers',counts:{Easy:1,Standard:0,Challenge:0}},
  {id:'quadratic-equations',branch:'algebra',title:'Quadratic equations',description:'Real roots',counts:{Easy:1,Standard:0,Challenge:0}}],
  matching:[{id:'source-first',topic:'powers',expressions:['x^13']},{id:'source-second',topic:'quadratic-equations',expressions:['x^2-12*x+27','0']}]}
const value:BankSelection={schema_version:1,revision,topic:'powers',tier:'Easy',requested:5,available:1,questions:[{id:'source-first',question:['Differentiate with respect to x.','x^13'],answer:['PRIVATE_ANSWER_CANARY'],verification:'Exact derivative',review_note:'PRIVATE_REVIEW_CANARY',locator:'Exercise I, no. 1, p. 24',source:{title:'Historical calculus',author:'Author',edition:'1914',rights:'Public domain',url:'https://www.gutenberg.org/files/33283/33283-src/33283-src.htm'}}]}
const q={revision,topic:'powers',tier:'Easy' as const,count:5,exclude_ids:[]}
describe('direct source bank contract',()=>{
  it('validates complete catalogue and exact partial result; rejects extra, duplicate or stale data',()=>{
    expect(decodeBankCatalogue(catalogue).count).toBe(2)
    expect(decodeBankSelection(value,q,catalogue).questions).toHaveLength(1)
    expect(()=>decodeBankCatalogue({...catalogue,matching:[catalogue.matching[0],catalogue.matching[0]]})).toThrow()
    expect(()=>decodeBankCatalogue({...catalogue,matching:[{...catalogue.matching[0],answer:'leak'},catalogue.matching[1]]})).toThrow()
    expect(()=>decodeBankSelection({...value,revision:'b'.repeat(64)},q,catalogue)).toThrow()
    expect(()=>decodeBankSelection(value,{...q,exclude_ids:['source-first']},catalogue)).toThrow()
    expect(()=>decodeBankSelection({...value,questions:[{...value.questions[0],source:{...value.questions[0].source,url:'https://example.invalid/'}}]},q,catalogue)).toThrow()
  })
  it('accepts the two reviewed eleven-line matrix prompts without broadening the private answer bound',()=>{
    const make=(question:string[],answer=value.questions[0].answer)=>({...value,questions:[{...value.questions[0],question,answer}]})
    const matrixPrompt=['Perform the indicated matrix operation.','A =','[ 1, 1, 1 ]','[ 1, 2, 3 ]','[ 1, 3, 4 ]','B =','[ 2, 0, 0 ]','[ 0, 3, 0 ]','[ 0, 0, 4 ]','Compute A*B if defined.','B shown here is the original diagonal D.']
    expect(decodeBankSelection(make(matrixPrompt),q,catalogue).questions[0].question).toEqual(matrixPrompt)
    expect(decodeBankSelection(make([...matrixPrompt,'One extra bounded instruction.']),q,catalogue).questions[0].question).toHaveLength(12)
    expect(()=>decodeBankSelection(make([...matrixPrompt,'line 12','line 13']),q,catalogue)).toThrow()
    expect(()=>decodeBankSelection(make(matrixPrompt,Array(11).fill('Private answer line')),q,catalogue)).toThrow()
  })
  it('validates optional exact source counts and exact licensed engineering sources without accepting arbitrary links',()=>{
    const rights='CC BY 3.0 Hong Kong; adapted question, independently prepared key; https://creativecommons.org/licenses/by/3.0/hk/'
    const source={title:'Differential Equations for Engineers',author:'Jeffrey Robert Chasnov',edition:'HKUST author notes 2019-2022',rights,url:'https://www.math.hkust.edu.hk/~machas/differential-equations-for-engineers.pdf'}
    const licensed={...value,questions:[{...value.questions[0],source}]}
    expect(decodeBankSelection(licensed,q,catalogue).questions[0].source).toEqual(source)
    expect(()=>decodeBankSelection({...licensed,questions:[{...licensed.questions[0],source:{...source,url:source.url+'?unreviewed=1'}}]},q,catalogue)).toThrow()
    expect(()=>decodeBankSelection({...licensed,questions:[{...licensed.questions[0],source:{...source,rights:'Unreviewed'}}]},q,catalogue)).toThrow()
    const summary={id:'author-reviewed',count:2,branches:{calculus:1,algebra:1,'linear-algebra':0,statistics:0,proofs:0},source}
    expect(decodeBankCatalogue({...catalogue,source_summary:[summary]}).source_summary).toHaveLength(1)
    expect(()=>decodeBankCatalogue({...catalogue,source_summary:[{...summary,count:1}]})).toThrow()
    expect(()=>decodeBankCatalogue({...catalogue,source_summary:[{...summary,branches:{...summary.branches,algebra:0,proofs:1}}]})).toThrow()
    const student=JSON.stringify(bankStudentProjection(licensed));expect(student).toContain('CC BY 3.0 HK');expect(student).toContain('https://creativecommons.org/licenses/by/3.0/hk/');expect(student).toContain(source.url);expect(student).not.toContain('PRIVATE_ANSWER_CANARY')
    const saSource={title:'Guide to Cultivating Complex Analysis',author:'Jiří Lebl',edition:'Version 1.10',rights:'CC BY-SA 4.0 International; adapted question and checked key licensed CC BY-SA 4.0; https://creativecommons.org/licenses/by-sa/4.0/',url:'https://www.jirka.org/ca/ca.pdf'}
    const sa={...value,questions:[{...value.questions[0],source:saSource}]}; expect(decodeBankSelection(sa,q,catalogue).questions[0].source).toEqual(saSource)
    expect(()=>decodeBankSelection({...sa,questions:[{...sa.questions[0],source:{...saSource,rights}}]},q,catalogue)).toThrow()
    const johnson={title:'Fundamentals of Electrical Engineering I',author:'Don H. Johnson',edition:'Rice University / Connexions, 2016 author PDF',rights:'CC BY 1.0 Generic; adapted question, independently prepared key; https://creativecommons.org/licenses/by/1.0/',url:'https://www.ece.rice.edu/~dhj/courses/elec241/col10040.pdf'}
    const j={...value,questions:[{...value.questions[0],source:johnson}]}
    expect(decodeBankSelection(j,q,catalogue).questions[0].source).toEqual(johnson)
    for(const changed of [{url:johnson.url+'?wrong=1'},{rights},{author:'Wrong author'},{title:'Different work'},{edition:'Other edition'}]){
      expect(()=>decodeBankSelection({...j,questions:[{...j.questions[0],source:{...johnson,...changed}}]},q,catalogue)).toThrow()
    }
    const jStudent=JSON.stringify(bankStudentProjection(j)),jTeacher=JSON.stringify(bankTeacherProjection(j))
    expect(jStudent).toContain('Don H. Johnson');expect(jStudent).toContain('CC BY 1.0 Generic');expect(jStudent).toContain('https://creativecommons.org/licenses/by/1.0/');expect(jStudent).toContain(johnson.url)
    expect(jStudent).not.toContain('CC BY 3.0 HK');expect(jStudent).not.toContain('PRIVATE_ANSWER_CANARY');expect(jTeacher).toContain('PRIVATE_ANSWER_CANARY')
    const saStudent=JSON.stringify(bankStudentProjection(sa));expect(saStudent).toContain('Jiri Lebl');expect(saStudent).toContain('CC BY-SA 4.0 International');expect(saStudent).toContain('https://creativecommons.org/licenses/by-sa/4.0/');expect(saStudent).not.toContain('PRIVATE_ANSWER_CANARY')
  })
  it('requires complete literal formulas locally; an answer or substring does not exclude',()=>{
    const rows:ReviewedExample[]=[{...catalogue.matching[0],tier:'Easy',question:['Differentiate with respect to x.','x^13']},{...catalogue.matching[1],tier:'Easy',question:['Solve over the real numbers.','x^2-12*x+27 = 0']}]
    const candidates=(text:string)=>matchReviewedExamples(rows,text).map(q=>q.id)
    expect(candidates('Differentiate: x^13\nSolve: x^2 - 12*x + 27 = 0')).toEqual(['source-first','source-second'])
    expect(candidates('x^130\n2*x^13\n0')).toEqual([])
    expect(candidates('x^2-12*x+27\n0')).toEqual([])
    expect(suggestBankTopics(catalogue,'Solving a quadratic equation')).toEqual(['quadratic-equations'])
    expect(candidates('Solving a quadratic equation')).toEqual([])
  })
  it('constructs a separate student projection with attribution but no key or private editorial note',()=>{
    const student=JSON.stringify(bankStudentProjection(value)),teacher=JSON.stringify(bankTeacherProjection(value))
    expect(student).toContain('Historical calculus')
    expect(student).not.toContain('PRIVATE_ANSWER_CANARY')
    expect(student).not.toContain('PRIVATE_REVIEW_CANARY')
    expect(teacher).toContain('PRIVATE_ANSWER_CANARY')
    expect(teacher).toContain('PRIVATE_REVIEW_CANARY')
  })
})
