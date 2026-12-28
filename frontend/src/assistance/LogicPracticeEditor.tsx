import type {LogicInput} from './propositionalLogicPractice.ts'

export default function LogicPracticeEditor({draft,onChange,busy}:{draft:LogicInput;onChange:(v:LogicInput)=>void;busy:boolean}){
  const vars=draft.kind==='evaluate'?'p and q':'p, q and r'
  return <section aria-label="Propositional logic inputs">
    <p className="assist-note">Use {vars}, parentheses, and the words <strong>not</strong>, <strong>and</strong>, <strong>or</strong>, <strong>implies</strong> and <strong>iff</strong>. Parenthesize chained implications and equivalences.</p>
    <label>{draft.kind==='equivalence'?'First formula':'Formula'}<textarea spellCheck={false} rows={2} maxLength={160} disabled={busy}
      value={draft.left} onChange={e=>onChange({...draft,left:e.target.value})}/></label>
    {draft.kind==='equivalence'?<label>Second formula<textarea spellCheck={false} rows={2} maxLength={160} disabled={busy}
      value={draft.right??''} onChange={e=>onChange({...draft,right:e.target.value})}/></label>:null}
    {draft.assigned?<div className="practice-integral-grid">
      {(['p','q'] as const).map((v,i)=><label key={v}>Value of {v}<select disabled={busy} value={String(draft.assigned?.[i])}
        onChange={e=>{
          const assigned:[boolean,boolean]=[...(draft.assigned??[false,false])]
          assigned[i]=e.target.value==='true';onChange({...draft,assigned})
        }}><option value="false">False</option><option value="true">True</option></select></label>)}
    </div>:null}
  </section>
}
