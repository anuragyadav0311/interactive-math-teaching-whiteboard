import { lazy,Suspense,useEffect,useRef,useState } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { EquationObject } from '../types/board.ts'
import { WorkspaceBoardMenu,type BoardMenuAction } from '../components/Whiteboard/WorkspaceBoardMenu.tsx'
import { useInspector } from '../components/Inspector/inspectorContext.tsx'
import { privateCapabilities } from './client.ts'
import { practiceCapability,hasPractice } from './practiceClient.ts'
import { captureSources } from './workspaceSource.ts'
import type { LivePracticeSource } from './PracticeDialog.tsx'
import { getSessionGeneration,isSessionCurrent } from '../services/session.ts'
const Dialog=lazy(()=>import('./PracticeDialog.tsx'))
export default function PracticeBoardMenu({actions,roomId,api,equations}:{actions:readonly BoardMenuAction[];roomId:string;api:ExcalidrawImperativeAPI;equations:readonly EquationObject[]}){
  const inspector=useInspector(),latest=useRef(equations),[available,setAvailable]=useState(false),[ink,setInk]=useState(false),[opened,setOpened]=useState<LivePracticeSource|null>(null)
  useEffect(()=>{latest.current=equations},[equations])
  useEffect(()=>{
    let active=true;const generation=getSessionGeneration(),controller=new AbortController()
    void practiceCapability(roomId).then(v=>{if(active&&isSessionCurrent(generation))setAvailable(v)},()=>{})
    void privateCapabilities(roomId,controller.signal).then(v=>{if(active&&isSessionCurrent(generation))setInk(v.ink===true)},()=>{})
    return()=>{active=false;controller.abort()}
  },[roomId])
  const augmented:BoardMenuAction[]=available?[...actions,{key:'practice',icon:'function',label:'Similar practice questions…',run:()=>setOpened({api,capture:hasPractice(roomId)?{items:[],nativeSelection:[],equationId:null,omitted:0}:captureSources(api,latest.current,inspector.request?.key??null,ink?{ink:true}:undefined),readEquations:()=>latest.current})}]:[...actions]
  return <><WorkspaceBoardMenu actions={augmented}/>{opened?<Suspense fallback={null}><Dialog roomId={roomId} live={opened} onClose={()=>setOpened(null)}/></Suspense>:null}</>
}
