import { createContext, useContext } from 'react'

export type InspectionPoint =
  | {kind:'curve'; objectId:string; x:number;y:number}
  | {kind:'scene';objectId:string;x:number;y:number;z:number}
export interface ClassInspection {
  graphId:string
  revision:number
  point:InspectionPoint|null
}
export const InspectionContext=createContext<{
  host:boolean
  epoch:number
  marker:ClassInspection|null
  offer:(sample:ClassInspection)=>void
}>({host:false,epoch:0,marker:null,offer:()=>{}})
export const useClassInspection=()=>useContext(InspectionContext)

const PERIOD=160, HEARTBEAT=850
/** Single inspection per teacher socket, independent from durable graph writes. */
export class InspectionPublisher {
  private current:ClassInspection|null=null
  private timer:ReturnType<typeof setTimeout>|undefined
  private last=-Infinity
  private send:((value:ClassInspection)=>boolean)|null=null
  offer(sample:ClassInspection,send:(value:ClassInspection)=>boolean){
    if(!sample.point){
      if(this.current?.graphId===sample.graphId)this.clear(true)
      return
    }
    if(this.current&&this.current.graphId!==sample.graphId)this.clear(true)
    this.current=sample;this.send=send
    clearTimeout(this.timer)
    const wait=Math.max(0,PERIOD-(Date.now()-this.last))
    if(wait===0)this.flush()
    else this.timer=setTimeout(()=>this.flush(),wait)
  }
  private flush(){
    clearTimeout(this.timer)
    if(!this.current||!this.send)return
    this.last=Date.now()
    if(!this.send(this.current)){this.clear(false);return}
    this.timer=setTimeout(()=>this.flush(),HEARTBEAT)
  }
  clear(notify:boolean){
    clearTimeout(this.timer)
    if(notify&&this.current&&this.send)this.send({...this.current,point:null})
    this.current=null;this.send=null;this.last=-Infinity
  }
}
