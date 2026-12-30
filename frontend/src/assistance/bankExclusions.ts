/** Private in-memory exclusion history, restricted to one room, login,
 * negotiated bank version/revision and exact topic+difficulty cell. */
import type {BankTier} from './questionBankClient.ts'
import type {ExampleCandidate} from './bankExampleMatching.ts'
export type BankIdentity={roomId:string;generation:number;version:1|2;revision:string}
export type PoolHistory=ReadonlyMap<string,ReadonlySet<string>>
export const MAX_POOL_EXCLUSIONS=256
/** The selected pool is the only authority for exclusions; never truncate an
 * oversized request, and never guess a count from contradictory history. */
export const poolFreshCount=(stored:number,excluded:ReadonlySet<string>):number|null=>excluded.size>MAX_POOL_EXCLUSIONS||excluded.size>stored?null:stored-excluded.size
export const poolKey=(topic:string,tier:BankTier)=>JSON.stringify([topic,tier])
export const sameBankIdentity=(a:BankIdentity,b:BankIdentity)=>a.roomId===b.roomId&&a.generation===b.generation&&a.version===b.version&&a.revision===b.revision
export const poolIds=(history:PoolHistory,topic:string,tier:BankTier):ReadonlySet<string>=>history.get(poolKey(topic,tier))??new Set()
export function replacePool(history:PoolHistory,topic:string,tier:BankTier,ids:ReadonlySet<string>):PoolHistory{
  const next=new Map(history),key=poolKey(topic,tier)
  if(ids.size)next.set(key,new Set(ids));else next.delete(key)
  return next
}
export function recordPool(history:PoolHistory,topic:string,tier:BankTier,ids:readonly string[]):PoolHistory{
  return replacePool(history,topic,tier,new Set([...poolIds(history,topic,tier),...ids]))
}
export function reviewedPools(candidates:readonly ExampleCandidate[],chosen:ReadonlySet<string>):PoolHistory{
  let next:PoolHistory=new Map()
  for(const c of candidates)if(chosen.has(c.id))next=recordPool(next,c.topic,c.tier,[c.id])
  return next
}
export function poolExclusions(seen:PoolHistory,matched:PoolHistory,topic:string,tier:BankTier):ReadonlySet<string>{
  return new Set([...poolIds(seen,topic,tier),...poolIds(matched,topic,tier)])
}
