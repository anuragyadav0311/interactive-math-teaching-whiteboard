import {inequalityOps,type InequalityDraft,type InequalityOp} from './inequalityPractice.ts'

export default function InequalityPracticeEditor({draft,onChange,busy}:{draft:InequalityDraft;onChange:(value:InequalityDraft)=>void;busy:boolean}){
  return <section aria-label="Linear inequality inputs">
    <p className="assist-note">Enter each side as its x coefficient and constant term. Use exact integers or fractions; zero means no x term or no constant.</p>
    {draft.clauses.map((c,i)=>{
      const update=(next:typeof c)=>onChange({...draft,clauses:draft.clauses.map((p,j)=>i===j?next:p)})
      const item=(side:'left'|'right',j:0|1,label:string)=><label>{label}<input inputMode="text" maxLength={16} spellCheck={false} disabled={busy}
        value={c[side][j]} onChange={e=>{const pair:[string,string]=[...c[side]];pair[j]=e.target.value;update({...c,[side]:pair})}}/></label>
      return <fieldset className="practice-inequality-clause" key={i}>
        <legend>Comparison {i+1}</legend>
        <div className="practice-integral-grid">
          {item('left',0,'Left x coefficient')}{item('left',1,'Left constant')}
          <label>Comparison sign<select disabled={busy} value={c.op} onChange={e=>update({...c,op:e.target.value as InequalityOp})}>{inequalityOps.map(op=><option key={op} value={op}>{op}</option>)}</select></label>
          {item('right',0,'Right x coefficient')}{item('right',1,'Right constant')}
        </div>
      </fieldset>
    })}
  </section>
}
