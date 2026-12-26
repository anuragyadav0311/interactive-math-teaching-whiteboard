// The authorized live Board menu owns the sole PracticeDialog. AI tools
// uses the same in-memory command; no extra probe, scope, or storage.
import type { CapturedSelection } from './workspaceSource.ts'

type Launch=(capture?:CapturedSelection)=>boolean
const launchers=new Map<string,Launch>(),listeners=new Set<()=>void>()
const notify=()=>{for(const listener of listeners)listener()}
export function subscribeLivePractice(listener:()=>void){
  listeners.add(listener)
  return ()=>{listeners.delete(listener)}
}
export function registerLivePractice(roomCode:string,launch:Launch){
  launchers.set(roomCode,launch);notify()
  return ()=>{if(launchers.get(roomCode)===launch){launchers.delete(roomCode);notify()}}
}
export function livePracticeAvailable(roomCode:string){return launchers.has(roomCode)}
export function launchLivePractice(roomCode:string,capture?:CapturedSelection){return launchers.get(roomCode)?.(capture)??false}
