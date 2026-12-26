/** Local printable publication. Each exported PDF receives only its already
 * segregated projection, not an assistance job. Visible ASCII text is native
 * PDF text (searchable); other glyphs are rendered at bounded high DPI. */
import {buildPdf,type PdfPage,type PdfTextLine} from '../services/pdf.ts'
import type {StudentWorksheetProjection,TeacherKeyProjection} from './practicePublication.ts'

type Section={number:number;lines:readonly string[];work:boolean}
type Row={kind:'number'|'continuation';number:number}|{kind:'line';text:string}|{kind:'work'|'space'}
const ROWS=34,MAX_PAGES=40,WORK_ROWS=3

/** Preserve every original code point. Prefer natural word boundaries,
 * then visible mathematical operators; split an oversized token only when
 * no safe boundary fits, never shorten/rewrite the expression. */
export function wrapPublicationLines(lines:readonly string[],fits:(text:string)=>boolean):string[]{
  const result:string[]=[]
  for(const line of lines.flatMap(line=>line.split('\n'))){
    let rest=Array.from(line)
    if(!rest.length){result.push('');continue}
    while(rest.length){
      if(fits(rest.join(''))){result.push(rest.join(''));break}
      let lo=1,hi=rest.length,best=0
      while(lo<=hi){const mid=Math.floor((lo+hi)/2);if(fits(rest.slice(0,mid).join(''))){best=mid;lo=mid+1}else hi=mid-1}
      if(!best)throw new Error('A complete mathematical glyph cannot fit the page.')
      let cut=best
      // Prefer ending at existing whitespace (including that whitespace in
      // the output) so prose words and most fraction/number tokens stay whole.
      for(let i=best-1;i>=1;i--)if(/\s/u.test(rest[i])){cut=i+1;break}
      if(cut===best&&!/\s/u.test(rest[best-1])){
        for(let i=best-1;i>=1;i--)if(['+','-','−','=',';',',','×','÷'].includes(rest[i])){cut=i;break}
      }
      result.push(rest.slice(0,cut).join(''));rest=rest.slice(cut)
    }
  }
  return result
}

/** Each question keeps its number; long material continues with the same
 * number on a new page, never wrapping/clipping or inventing a second item. */
export function planPublicationPages(sections:readonly Section[],fits:(text:string)=>boolean):Row[][]{
  const pages:Row[][]=[];let page:Row[]=[]
  const flush=()=>{if(page.length){pages.push(page);page=[];if(pages.length>MAX_PAGES)throw new Error('Worksheet is too long to export without truncation.')}}
  for(const section of sections){
    const lines=wrapPublicationLines(section.lines,fits)
    if(lines.some(line=>!fits(line)))throw new Error('A complete mathematical glyph cannot fit the page.')
    const count=1+lines.length+(section.work?WORK_ROWS:0)
    if(page.length&&(count<=ROWS&&page.length+count>ROWS||page.length+2>ROWS))flush()
    page.push({kind:'number',number:section.number})
    for(const text of lines){
      if(page.length===ROWS){flush();page.push({kind:'continuation',number:section.number})}
      page.push({kind:'line',text})
    }
    if(section.work){
      if(page.length+WORK_ROWS>ROWS){flush();page.push({kind:'continuation',number:section.number})}
      for(let i=0;i<WORK_ROWS;i++)page.push({kind:'work'})
    }
    if(page.length<ROWS)page.push({kind:'space'})
  }
  flush();if(!pages.length)throw new Error('No questions to export.');return pages
}

const PAGE_WIDTH=595.28,PAGE_HEIGHT=841.89,MARGIN=44,ROW_TOP=93,ROW_HEIGHT=20,SCALE=3
const nativeText=(text:string)=>Array.from(text).every(c=>{const cp=c.codePointAt(0)!;return cp>=32&&cp<=126})
async function renderPublication(sections:readonly Section[],header:string,subtitle:string,filename:string,current:()=>boolean):Promise<void>{
  if(!current())return
  const canvas=document.createElement('canvas');canvas.width=Math.ceil(PAGE_WIDTH*SCALE);canvas.height=Math.ceil(PAGE_HEIGHT*SCALE)
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Worksheet PDF rendering is unavailable.')
  ctx.scale(SCALE,SCALE)
  const font='12px ui-monospace, Menlo, Consolas, monospace'
  const width=PAGE_WIDTH-2*MARGIN-25
  const fits=(text:string)=>{ctx.font='12px Arial, Helvetica, sans-serif';const textWidth=ctx.measureText(text).width;ctx.font=font;return Math.max(textWidth,ctx.measureText(text).width)<=width}
  try{
    const planned=planPublicationPages(sections,fits),pages:PdfPage[]=[]
    for(let index=0;index<planned.length;index++){
      if(!current())return
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width/SCALE,canvas.height/SCALE)
      ctx.fillStyle='#111827';ctx.font=font;ctx.textBaseline='alphabetic'
      const texts:PdfTextLine[]=[]
      const draw=(text:string,x:number,y:number,size:number,bold=false)=>{
        if(!text)return
        if(nativeText(text)){texts.push({text,x,y:PAGE_HEIGHT-y,size,bold,grey:0.06});return}
        // Preserve actual mathematical glyphs which the existing WinAnsi
        // Helvetica writer cannot encode. The raster has no hidden text layer.
        ctx.font=`${bold?'bold ':''}${size}px Arial, Helvetica, system-ui, sans-serif`
        ctx.fillStyle='#111827';ctx.fillText(text,x,y)
      }
      draw(header,MARGIN,39,19,true);draw(subtitle,MARGIN,59,10)
      ctx.strokeStyle='#68717e';ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(MARGIN,70);ctx.lineTo(PAGE_WIDTH-MARGIN,70);ctx.stroke()
      for(let j=0;j<planned[index].length;j++){
        const row=planned[index][j],y=ROW_TOP+j*ROW_HEIGHT
        if(row.kind==='number'||row.kind==='continuation')draw(`Question ${row.number}${row.kind==='continuation'?' (continued)':''}`,MARGIN,y,13,true)
        else if(row.kind==='line')draw(row.text,MARGIN+13,y,12)
        else if(row.kind==='work'){ctx.strokeStyle='#89919b';ctx.lineWidth=.65;ctx.beginPath();ctx.moveTo(MARGIN+13,y+3);ctx.lineTo(PAGE_WIDTH-MARGIN,y+3);ctx.stroke()}
      }
      draw(`Page ${index+1} of ${planned.length}`,MARGIN,PAGE_HEIGHT-34,10)
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.94))
      if(!blob)throw new Error('Worksheet PDF rendering is unavailable.')
      if(!current())return
      pages.push({jpeg:new Uint8Array(await blob.arrayBuffer()),widthPt:PAGE_WIDTH,heightPt:PAGE_HEIGHT,image:{x:0,y:0,width:PAGE_WIDTH,height:PAGE_HEIGHT,pixelWidth:canvas.width,pixelHeight:canvas.height},texts})
    }
    if(!current())return
    const bytes=buildPdf(pages)
    if(!current())return
    const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}))
    try{
      if(!current())return
      const link=document.createElement('a');link.href=url;link.download=filename;link.click()
    }finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
  }finally{canvas.width=0;canvas.height=0}
}

export function downloadStudentWorksheet(projection:StudentWorksheetProjection,current:()=>boolean):Promise<void>{
  return renderPublication(projection.questions.map(q=>({number:q.number,lines:q.lines,work:true})),
    'InkPlot - Student worksheet','Name: ____________________    Date: ________________','InkPlot-student-worksheet.pdf',current)
}
export function downloadTeacherKey(projection:TeacherKeyProjection,current:()=>boolean):Promise<void>{
  const sections=projection.questions.map(q=>({number:q.number,lines:[...q.questionLines,'',...q.keyLines],work:false}))
  // Summary is limited to known teacher review fields, not a URI or ID.
  return renderPublication(sections,'InkPlot - PRIVATE TEACHER KEY','Teacher review only | '+projection.summary,'InkPlot-private-practice-review.pdf',current)
}
