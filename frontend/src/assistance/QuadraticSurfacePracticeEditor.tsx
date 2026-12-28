import type {SurfaceDraft} from './quadraticSurfacePractice.ts'

export default function QuadraticSurfacePracticeEditor({draft,onChange,busy}:{draft:SurfaceDraft;onChange:(value:SurfaceDraft)=>void;busy:boolean}){
  const input=(field:'coefficients'|'x'|'y',label:string,maxLength:number)=><label>{label}
    <input maxLength={maxLength} inputMode="text" spellCheck={false} disabled={busy} value={draft[field]} onChange={e=>onChange({...draft,[field]:e.target.value})}/>
  </label>
  return <section aria-label="Quadratic surface inputs">
    <p className="assist-note">Enter six coefficients in this order: constant, x, y, x², xy, y². Include zeros where needed. Use exact integers or fractions.</p>
    <div className="practice-integral-grid">
      {input('coefficients','Surface coefficients',100)}{input('x','Point x',16)}{input('y','Point y',16)}
    </div>
  </section>
}
