import type {GraphSpec} from '../types/graph.ts'
import type {Scene3DSpec} from '../graph3d/spec.ts'
import {authoringNotationError} from './expr.ts'
import type {GraphError} from './errors.ts'

type Issue={error:GraphError;legacy:boolean}
/** No mutation, no normalization: the editor may retain an unchanged older
 * field and show the warning, but new/changed fields cannot use lossy syntax.
 * Read/render, durable lessons and native history use their unchanged v1 path. */
export function graphAuthoringIssues(draft:GraphSpec,previous:GraphSpec|null):Issue[]{
  const issues:Issue[]=[]
  draft.definition.curves.forEach((curve,index)=>{
    const issue=authoringNotationError(curve.expression)
    if(!issue)return
    const old=previous?.definition.curves.find(c=>c.id===curve.id)
    issues.push({error:{...issue,path:`definition.curves.${index}.expression`},
      legacy:!!old&&old.expression===curve.expression&&(old.independentVariable??'x')===(curve.independentVariable??'x')})
  })
  return issues
}
export function sceneAuthoringIssues(draft:Scene3DSpec,previous:Scene3DSpec|null):Issue[]{
  const issues:Issue[]=[]
  draft.definition.objects.forEach((object,index)=>{
    const old=previous?.definition.objects.find(o=>o.id===object.id&&o.kind===object.kind)
    for(const [field,expression] of ('expression' in object?[['expression',object.expression]]:[['x',object.x],['y',object.y],['z',object.z]])){
      const error=authoringNotationError(expression);if(!error)continue
      const existing=old&&Object.hasOwn(old,field)?(old as unknown as Record<string,unknown>)[field]:undefined
      issues.push({error:{...error,path:`scene.definition.objects.${index}.${field}`},legacy:existing===expression})
    }
  })
  return issues
}
export const legacyNotationWarning='This saved expression uses the older notation. Its display is unchanged; write the exponent with ^ and use * explicitly to change its mathematical meaning.'
