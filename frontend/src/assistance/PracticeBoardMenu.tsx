import { lazy,Suspense,useEffect,useLayoutEffect,useRef,useState } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { EquationObject } from '../types/board.ts'
import type { BoardMenuAction } from '../components/Whiteboard/WorkspaceBoardMenu.tsx'
import { useInspector } from '../components/Inspector/inspectorContext.tsx'
import { privateCapabilities } from './client.ts'
import { practiceCapability,hasPractice } from './practiceClient.ts'
import { captureSources,sourceStillCurrent,type CapturedSelection } from './workspaceSource.ts'
import { launchLivePractice,registerLivePractice } from './livePracticeLauncher.ts'
import type { LivePracticeSource } from './PracticeDialog.tsx'
import { getSessionGeneration,isSessionCurrent,subscribeSession } from '../services/session.ts'
const Dialog=lazy(()=>import('./PracticeDialog.tsx'))
export default function PracticeBoardMenu({onAction,roomId,api,equations}:{onAction:(roomId:string,action:BoardMenuAction|null)=>void;roomId:string;api:ExcalidrawImperativeAPI;equations:readonly EquationObject[]}){
  const inspector=useInspector(),latest=useRef(equations),[available,setAvailable]=useState(false),[ink,setInk]=useState(false),[opened,setOpened]=useState<LivePracticeSource|null>(null)
  const activeDialog=useRef(false),current=useRef({available,ink,api,inspector})
  useLayoutEffect(()=>{latest.current=equations;current.current={available,ink,api,inspector}},[equations,available,ink,api,inspector])
  const close=()=>{activeDialog.current=false;setOpened(null)}
  useEffect(()=>{
    let active=true;const generation=getSessionGeneration(),controller=new AbortController()
    void practiceCapability(roomId).then(v=>{if(active&&isSessionCurrent(generation))setAvailable(v)},()=>{})
    void privateCapabilities(roomId,controller.signal).then(v=>{if(active&&isSessionCurrent(generation))setInk(v.ink===true)},()=>{})
    const stop=subscribeSession(()=>{if(!isSessionCurrent(generation)){active=false;controller.abort();setAvailable(false);setInk(false);close()}})
    return()=>{active=false;controller.abort();stop()}
  },[roomId])
  useLayoutEffect(()=>{
    if(!available)return
    const generation=getSessionGeneration()
    const unregister=registerLivePractice(roomId,(requested?:CapturedSelection)=>{
      const c=current.current
      if(!c.available||activeDialog.current||!isSessionCurrent(generation))return false
      // The hub can retain its explicitly captured equation after the equation
      // inspector has been replaced. Recheck it; never transfer image content.
      const empty:CapturedSelection={items:[],nativeSelection:[],equationId:null,omitted:0}
      const resuming=hasPractice(roomId)
      const capture=resuming?empty:requested??captureSources(c.api,latest.current,c.inspector.request?.key??null,c.ink?{ink:true}:undefined)
      if(requested&&!resuming&&(!sourceStillCurrent(capture,c.api,latest.current)||Boolean(capture.visual&&(capture.visual.kind!=='ink'||!c.ink))))return false
      activeDialog.current=true
      setOpened({api:c.api,capture,readEquations:()=>latest.current})
      if(c.inspector.request?.kind==='math-assistance')c.inspector.close()
      return true
    })
    // Keep the ordinary disclosure mounted by its board owner while this
    // optional lazy capability arrives. The exact current room action alone
    // is registered; closing/revoking the extension retires its launcher.
    onAction(roomId,{key:'practice',icon:'practiceStudy',label:'Similar practice questions…',run:()=>{launchLivePractice(roomId)}})
    return()=>{unregister();onAction(roomId,null)}
  },[roomId,available,onAction])
  return opened?<Suspense fallback={null}><Dialog roomId={roomId} live={opened} onClose={close}/></Suspense>:null
}
