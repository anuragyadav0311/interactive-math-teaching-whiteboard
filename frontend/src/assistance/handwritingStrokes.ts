/** Preview-only specialist vector contract. Complete current ordinary ink
 * must first pass freezeTidyRows. Never derive sample times from update times,
 * pressure or optional third coordinates; preserve explicit row boundaries. */
import {INK_MAX_STROKES,INK_MAX_STROKE_POINTS,INK_MAX_TOTAL_POINTS} from './inkSmooth.ts'
import {sourceDigest} from './workspaceSource.ts'
export interface StrokeGeometry{x:number;y:number;width:number;height:number;angle:number;points:readonly (readonly number[])[]}
export interface HandwritingStrokePacket{schema_version:1;coordinate_space:'aspect-fit-1024';order:'scene_order';strokes:[number,number][][]}
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1_000_000
const invalid=()=>new Error('Select complete ordinary handwriting with visible pen strokes.')
export function normalizeHandwritingStrokes(rows:readonly StrokeGeometry[]):HandwritingStrokePacket {
 if(!rows.length||rows.length>INK_MAX_STROKES)throw invalid()
 let total=0,minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity
 const world=rows.map(e=>{
  if(![e.x,e.y,e.width,e.height,e.angle].every(finite)||e.width<0||e.height<0||!Array.isArray(e.points)||!e.points.length||e.points.length>INK_MAX_STROKE_POINTS||((total+=e.points.length)>INK_MAX_TOTAL_POINTS))throw invalid()
  const cx=e.width/2,cy=e.height/2,c=Math.cos(e.angle),s=Math.sin(e.angle)
  return e.points.map(p=>{
   if(!Array.isArray(p)||p.length<2||p.length>3||!p.every(finite))throw invalid()
   const dx=p[0]-cx,dy=p[1]-cy,x=e.x+cx+dx*c-dy*s,y=e.y+cy+dx*s+dy*c
   if(!Number.isFinite(x)||!Number.isFinite(y)||Math.max(Math.abs(x),Math.abs(y))>3_000_000)throw invalid()
   minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y)
   return [x,y] as const
  })
 })
 const extent=Math.max(maxX-minX,maxY-minY)
 if(!Number.isFinite(extent)||extent<.001||extent>2_100_000)throw invalid()
 const norm=(v:number,min:number)=>Math.max(0,Math.min(1024,Math.floor((v-min)*1024/extent+.5)))
 return {schema_version:1,coordinate_space:'aspect-fit-1024',order:'scene_order',strokes:world.map(stroke=>stroke.map(([x,y])=>[norm(x,minX),norm(y,minY)]))}
}
export const strokePacketDigest=(packet:HandwritingStrokePacket)=>sourceDigest(JSON.stringify(packet))
