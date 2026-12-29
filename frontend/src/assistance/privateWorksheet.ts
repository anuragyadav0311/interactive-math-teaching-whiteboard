/** Explicit local-only checked worksheet fallback. The existing PDF writer
 * embeds native canvas rasters so math glyphs are not replaced by WinAnsi
 * question marks. Nothing touches the room, network, storage or other tabs. */
import type { ExactChecked } from './contracts.ts'
import { algebraicRootDisplay } from './algebraicRootDisplay.ts'
import { buildPdf,type PdfPage } from '../services/pdf.ts'

export function worksheetLines(outcome:ExactChecked):string[]{
  const lines=['Private checked mathematics','Confirmed reading: '+outcome.reading.expressions.join('; '),
    'Operation: '+outcome.reading.operation.replaceAll('_',' '),'Variables: '+outcome.reading.variables.join(', '),
    'Real domain: '+JSON.stringify(outcome.reading.domain),...outcome.reading.assumptions.map(a=>'Assumption: '+a),'','Checked answer']
  for(const c of outcome.claims){
    if(c.kind==='exact_set'){lines.push(c.set_kind==='empty'?(outcome.reading.operation==='critical_points'?'No real stationary points':'No real solutions'):c.set_kind==='all_allowed_reals'?(outcome.reading.operation==='critical_points'?'Every allowed real value is stationary':'All allowed real values'):
      (outcome.reading.operation==='critical_points'?'Stationary points: ':'')+'{'+c.roots.map(r=>(algebraicRootDisplay(r.value)?.approximate??r.value)+(r.multiplicity>1?' (multiplicity '+r.multiplicity+')':'')).join(', ')+'}')
      for(const root of c.roots){const view=algebraicRootDisplay(root.value);if(view)lines.push('Exact: '+view.exact+' (multiplicity '+root.multiplicity+')')}
    }
    else if(c.kind==='exact_relation')lines.push(c.relation)
    else if(c.kind==='exact_value'){lines.push(c.value);if(c.approximation)lines.push('Approx. '+c.approximation.value+' (absolute error ≤ '+c.approximation.absolute_error+')')}
    else {lines.push('('+c.x+', '+c.y+') · '+c.classification.replaceAll('_',' '));if(c.endpoint_included!==null&&c.endpoint_included!==undefined)lines.push(c.endpoint_included?'Endpoint included':'Endpoint excluded');if(c.bounded_extremum)lines.push('Bounded extremum: '+c.bounded_extremum)}
    if(c.conditions?.length)lines.push('Conditions: '+c.conditions.join('; '))
    if(c.exclusions.length)lines.push('Excluded: '+c.exclusions.join('; '))
    if(c.units.length)lines.push('Units: '+c.units.map(u=>u.variable+': '+u.unit).join(', '))
    lines.push('')
  }
  if(outcome.steps.length)lines.push('Checked steps')
  outcome.steps.forEach((s,i)=>lines.push('Step '+(i+1),s.before,'→ '+s.after,s.explanation,''))
  lines.push('Only the confirmed mathematical reading was checked. This worksheet is private to its recipient; it is not a classroom object.')
  return lines
}

/** Break at character boundaries only when essential to preserve all math
 * symbols/digits. No ellipses, truncation, reshaping, or dropped whitespace. */
export function wrapWorksheetLines(lines:string[],fits:(text:string)=>boolean):string[]{
  const wrapped:string[]=[]
  for(const logical of lines.flatMap(line=>line.split('\n'))){
    let current=''
    for(const c of logical){
      if(current&&!fits(current+c)){wrapped.push(current);current=''}
      current+=c
    }
    wrapped.push(current)
  }
  return wrapped
}

export async function downloadPrivateWorksheet(outcome:ExactChecked,current:()=>boolean):Promise<void>{
  return downloadPrivateLines(worksheetLines(outcome),current,'InkPlot · Private checked worksheet','InkPlot-private-checked-worksheet.pdf')
}

/** Local-only review document; never a participant worksheet or lesson export. */
export async function downloadPrivateLines(logical:string[],current:()=>boolean,title:string,filename:string):Promise<void>{
  if(!current())return
  const canvas=document.createElement('canvas');canvas.width=1240;canvas.height=1754
  const ctx=canvas.getContext('2d')
  if(!ctx)throw new Error('Private PDF unavailable.')
  const font='24px ui-monospace, monospace',left=65,lineHeight=34,perPage=43
  ctx.font=font
  const rows=wrapWorksheetLines(logical,line=>ctx.measureText(line).width<=canvas.width-2*left)
  if(rows.length>perPage*40)throw new Error('Private worksheet is too large to export safely.')
  const pages:PdfPage[]=[]
  try{
    for(let at=0;at<rows.length;at+=perPage){
      if(!current())return
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.fillStyle='#111827';ctx.font='bold 30px system-ui';ctx.fillText(title,left,60)
      ctx.font=font
      rows.slice(at,at+perPage).forEach((line,i)=>ctx.fillText(line,left,110+i*lineHeight))
      ctx.font='20px system-ui';ctx.fillText('Private copy · Page '+(pages.length+1),left,1696)
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.95))
      if(!blob)throw new Error('Private PDF unavailable.')
      pages.push({jpeg:new Uint8Array(await blob.arrayBuffer()),widthPt:595.28,heightPt:841.89,
        image:{x:0,y:0,width:595.28,height:841.89,pixelWidth:canvas.width,pixelHeight:canvas.height},texts:[]})
    }
    if(!current())return
    const bytes=buildPdf(pages)
    const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}))
    const link=document.createElement('a');link.href=url;link.download=filename;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }finally{canvas.width=0;canvas.height=0}
}
