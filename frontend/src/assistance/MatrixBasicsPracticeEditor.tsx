import type {MatrixTaskInput} from './matrixBasicsPractice.ts'
const labels=[['A row 1, column 1','A row 1, column 2'],['A row 2, column 1','A row 2, column 2']] as const

export default function MatrixBasicsPracticeEditor({draft,onChange,busy}:{draft:MatrixTaskInput;onChange:(v:MatrixTaskInput)=>void;busy:boolean}){
  const description={
    determinant:'Enter four integers. Both zero and nonzero determinants are supported.',
    inverse:'Enter exact rational numbers, with at least one non-integer. Singular matrices are allowed.',
    eigen:'Use an exact matrix with rational real eigenvalues, or with no real eigenvalues. Matrices requiring irrational real eigenvalues are outside this topic.',
  }[draft.kind]
  return <section aria-label="Two-by-two matrix inputs">
    <p className="assist-note">{description}</p>
    <div className="practice-system-grid" style={{gridTemplateColumns:'repeat(2, minmax(0, 1fr))'}}>
      {labels.flatMap((row,rowIndex)=>row.map((label,columnIndex)=><label key={label}>{label}<input inputMode="text" maxLength={16} spellCheck={false} disabled={busy}
        value={draft.matrix[rowIndex][columnIndex]} onChange={e=>{
          const matrix:MatrixTaskInput['matrix']=[[...draft.matrix[0]],[...draft.matrix[1]]]
          matrix[rowIndex][columnIndex]=e.target.value;onChange({...draft,matrix})
        }}/></label>))}
    </div>
  </section>
}
