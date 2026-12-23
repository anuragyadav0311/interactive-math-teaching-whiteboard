import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { resolvedWorkspaceInk } from '../graph/workspaceInk.ts'

/** Excalidraw uses invert(93%) hue-rotate(180deg) for native dark-mode ink.
 * CanvasRenderingContext2D.filter support is not uniform among browsers. Use
 * the identical sRGB color matrix on a COPY of native element colors instead,
 * with images left unmodified; never recolor stored elements or user files. */
export function darkNativeInk(color: string): string {
  if (color === 'transparent' || !color) return color
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return color
  ctx.fillStyle = '#000000'
  ctx.fillStyle = color
  const value=ctx.fillStyle
  const hex=/^#([0-9a-f]{6})$/i.exec(value)
  const rgb=/^rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)$/.exec(value)
  const channels=hex? [0,2,4].map(i=>parseInt(hex[1].slice(i,i+2),16)):rgb?rgb.slice(1,4).map(Number):null
  if(!channels)return color
  const [r,g,b]=channels.map(c=>237.15-.86*c)
  const bytes=[-.574*r+1.43*g+.144*b,.426*r+.43*g+.144*b,.426*r+1.43*g-.856*b].map(c=>Math.min(255,Math.max(0,Math.round(c))))
  return rgb?.[4]!==undefined?'rgba('+bytes.join(',')+','+rgb[4]+')':'#'+bytes.map(c=>c.toString(16).padStart(2,'0')).join('')
}
/** Verify actual painted output, not just that a browser accepts the property. */
export function supportsNativeDarkFilter(): boolean {
  try{
    const canvas=document.createElement('canvas'); canvas.width=canvas.height=1
    const ctx=canvas.getContext('2d')
    if(!ctx)return false
    ctx.filter='invert(93%) hue-rotate(180deg)'
    ctx.fillStyle='#1e1e1e';ctx.fillRect(0,0,1,1)
    const [r,g,b,a]=ctx.getImageData(0,0,1,1).data
    return a===255&&[r,g,b].every(c=>Math.abs(c-211)<=2)
  }catch{return false}
}
export function recolorNativeForDark(elements: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  const colors=new Map<string,string>()
  const color=(value:string)=>{let found=colors.get(value);if(found===undefined){found=darkNativeInk(value);colors.set(value,found)}return found}
  return elements.map(element=>element.type==='image'?element:{...element,strokeColor:color(element.strokeColor),backgroundColor:color(element.backgroundColor)})
}
export const exportGraphInk=(color:string,dark:boolean,highlight=false)=>highlight?color:resolvedWorkspaceInk(color,dark)
