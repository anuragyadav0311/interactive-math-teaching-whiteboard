import { lazy,Suspense,useEffect,useState } from 'react'
import { practiceCapability } from './practiceClient.ts'
import { Icon } from '../components/ui/Icon.tsx'
import { getSessionGeneration,isSessionCurrent } from '../services/session.ts'
const Dialog=lazy(()=>import('./PracticeDialog.tsx'))
/** Mounted only in the existing owner-only Saved boards list and opt-in UI. */
export default function SavedPracticeAction({roomId}:{roomId:string}){
  const [available,setAvailable]=useState(false),[opened,setOpened]=useState(false)
  useEffect(()=>{let active=true;const generation=getSessionGeneration();void practiceCapability().then(v=>{if(active&&isSessionCurrent(generation))setAvailable(v)},()=>{});return()=>{active=false}},[])
  if(!available)return null
  return <><button type="button" className="btn btn-secondary" onClick={()=>setOpened(true)}><Icon name="practiceStudy"/><span>Practice questions</span></button>{opened?<Suspense fallback={null}><Dialog roomId={roomId} saved onClose={()=>setOpened(false)}/></Suspense>:null}</>
}
