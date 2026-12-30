/** Text-only, local-only reader for explicitly selected .pptx archives.
 * No URL resolution, script, attachment, media, macros, file extraction, storage,
 * HTTP upload or OCR. Strict archive/expansion caps prevent zip-bomb or path
 * confusion; XML is parsed only as detached text after DTD/entity rejection.
 */
export const PPTX_FILE_LIMIT=12*1024*1024
const ENTRY_LIMIT=512, SLIDE_LIMIT=100, XML_LIMIT=256*1024, TOTAL_XML_LIMIT=1024*1024, TEXT_LIMIT=16000
const utf8=new TextDecoder('utf-8',{fatal:true})
const sig={end:0x06054b50,directory:0x02014b50,local:0x04034b50,descriptor:0x08074b50}
const slidePattern=/^ppt\/slides\/slide([1-9][0-9]{0,4})\.xml$/
const P='http://schemas.openxmlformats.org/presentationml/2006/main', A='http://schemas.openxmlformats.org/drawingml/2006/main'
const strictP='http://purl.oclc.org/ooxml/presentationml/main',strictA='http://purl.oclc.org/ooxml/drawingml/main'
const fail=(message='This presentation is malformed or outside the safe local-reading limits.'):never=>{throw new Error(message)}
function requireValue(test:unknown,message?:string):asserts test{if(!test)fail(message)}
const table=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i})
export function crc32(raw:Uint8Array):number{
  let crc=0xffffffff
  for(const b of raw)crc=(crc>>>8)^table[(crc^b)&255]
  return (crc^0xffffffff)>>>0
}
const forbiddenCode=(c:string)=>{const n=c.codePointAt(0)!;return n<32||n>=127&&n<=159||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069}
function safeName(name:string){
  const segments=name.replace(/\/$/,'').split('/')
  return name.length>0&&name.length<=240&&!name.startsWith('/')&&!name.includes('\\')&&!name.includes(':')&&!Array.from(name).some(forbiddenCode)&&segments.every(s=>s&&s!=='.'&&s!=='..')
}
type ZipEntry={name:string;index:number;method:number;crc:number;size:number;start:number;end:number}
function listSlides(raw:Uint8Array):ZipEntry[]{
  requireValue(raw.length>=22&&raw.length<=PPTX_FILE_LIMIT)
  const v=new DataView(raw.buffer,raw.byteOffset,raw.byteLength)
  const u16=(p:number)=>{requireValue(p>=0&&p+2<=raw.length);return v.getUint16(p,true)}
  const u32=(p:number)=>{requireValue(p>=0&&p+4<=raw.length);return v.getUint32(p,true)}
  let end=-1
  for(let p=raw.length-22;p>=Math.max(0,raw.length-65557);p--){
    if(u32(p)===sig.end&&p+22+u16(p+20)===raw.length){end=p;break}
  }
  requireValue(end>=0&&u16(end+4)===0&&u16(end+6)===0)
  const count=u16(end+10),offset=u32(end+16),length=u32(end+12)
  requireValue(count===u16(end+8)&&count>0&&count<=ENTRY_LIMIT&&offset+length===end)
  const entries:ZipEntry[]=[],names=new Set<string>(),intervals:{start:number;end:number}[]=[]
  const decodeName=(start:number,len:number)=>{
    requireValue(len>0&&len<=240&&start+len<=raw.length)
    const n=utf8.decode(raw.subarray(start,start+len))
    requireValue(safeName(n));return n
  }
  // Disallow ZIP64, even when a 32-bit central field is present and reads as
  // ordinary length. Extra data never becomes executable or an external path.
  const checkExtras=(start:number,len:number)=>{
    const stop=start+len;requireValue(stop<=raw.length)
    for(let p=start;p<stop;){requireValue(p+4<=stop);const kind=u16(p),n=u16(p+2);requireValue(kind!==1&&p+4+n<=stop);p+=4+n}
  }
  let pos=offset,total=0
  for(let i=0;i<count;i++){
    requireValue(pos+46<=end&&u32(pos)===sig.directory)
    const origin=u16(pos+4)>>8, flags=u16(pos+8),method=u16(pos+10),crc=u32(pos+16),compressed=u32(pos+20),size=u32(pos+24)
    const nameLength=u16(pos+28),extra=u16(pos+30),comment=u16(pos+32),disk=u16(pos+34),attrs=u32(pos+38),local=u32(pos+42)
    const next=pos+46+nameLength+extra+comment
    requireValue(next<=end&&disk===0&&!(flags&~0x080e)&&[0,8].includes(method)&&compressed!==0xffffffff&&size!==0xffffffff&&local<offset)
    requireValue(origin!==3||((attrs>>>16)&0xf000)!==0xa000)
    const name=decodeName(pos+46,nameLength);requireValue(!names.has(name));names.add(name)
    requireValue(!/(?:^|\/)vbaProject\.(?:bin|xml)$/i.test(name),'Macro-enabled presentations are not supported.')
    checkExtras(pos+46+nameLength,extra)
    requireValue(local+30<=offset&&u32(local)===sig.local&&u16(local+6)===flags&&u16(local+8)===method)
    const localName=u16(local+26),localExtra=u16(local+28),start=local+30+localName+localExtra
    requireValue(start<=offset&&name===decodeName(local+30,localName)&&localName===nameLength)
    checkExtras(local+30+localName,localExtra)
    const dataEnd=start+compressed;let recordEnd=dataEnd
    requireValue(dataEnd<=offset)
    if(flags&8){
      const crcAt=u32(dataEnd)===sig.descriptor?dataEnd+4:dataEnd
      requireValue(crcAt+12<=offset&&u32(crcAt)===crc&&u32(crcAt+4)===compressed&&u32(crcAt+8)===size)
      recordEnd=crcAt+12
    }else requireValue(u32(local+14)===crc&&u32(local+18)===compressed&&u32(local+22)===size)
    intervals.push({start:local,end:recordEnd})
    const match=slidePattern.exec(name)
    if(match){
      requireValue(size>0&&size<=XML_LIMIT&&compressed>0&&compressed<=XML_LIMIT&&entries.length<SLIDE_LIMIT)
      requireValue(method!==0||compressed===size)
      total+=size;requireValue(total<=TOTAL_XML_LIMIT)
      entries.push({name,index:Number(match[1]),method,crc,size,start,end:dataEnd})
    }
    pos=next
  }
  requireValue(pos===end)
  intervals.sort((a,b)=>a.start-b.start)
  requireValue(intervals.every((r,i)=>r.start>=0&&r.end<=offset&&(!i||intervals[i-1].end<=r.start)))
  requireValue(names.has('[Content_Types].xml')&&names.has('ppt/presentation.xml')&&entries.length>0,'No readable PowerPoint slide parts were found.')
  return entries.sort((a,b)=>a.index-b.index)
}
async function inflated(raw:Uint8Array,entry:ZipEntry):Promise<Uint8Array>{
  const source=raw.subarray(entry.start,entry.end)
  if(entry.method===0)return source
  let stream:DecompressionStream
  try{stream=new DecompressionStream('deflate-raw')}catch{return fail('This browser cannot read compressed PPTX locally. Paste complete formulas instead.')}
  // Feed bounded chunks instead of expanding an entire attacker-controlled
  // compressed member in one transform call. The reader cancels on overflow.
  let fed=0
  const input=new ReadableStream<BufferSource>({pull(controller){
    if(fed>=source.length){controller.close();return}
    const end=Math.min(fed+4096,source.length)
    controller.enqueue(new Uint8Array(source.subarray(fed,end)));fed=end
  }})
  const reader=input.pipeThrough(stream).getReader()
  const out=new Uint8Array(entry.size);let used=0
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break
      if(used+value.length>entry.size){await reader.cancel();fail('Presentation expansion exceeds its declared safe size.')}
      out.set(value,used);used+=value.length
    }
  }catch(e){try{await reader.cancel()}catch{/* already closed */}throw e}
  finally{reader.releaseLock()}
  requireValue(used===entry.size,'Invalid compressed slide length.')
  return out
}
export async function readLocalPptxParts(raw:Uint8Array):Promise<{index:number;xml:string}[]>{
  const entries=listSlides(raw),result=[]
  for(const entry of entries){
    const data=await inflated(raw,entry)
    requireValue(crc32(data)===entry.crc,'Slide integrity check failed.')
    const xml=utf8.decode(data)
    requireValue(!/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml),'Unsafe XML declarations are not supported.')
    result.push({index:entry.index,xml})
  }
  return result
}
export type HeldSlideText={index:number;text:string;reason:string}
export type LocalSlideExcerpt={slides:number;paragraphs:number;excerpt:string;truncated:boolean;pictures:number;mathObjects:number;slidesWithoutText:number;slidesWithUnsupported:number;omittedTextSlides:number;unsafeLines:number;ambiguousLayouts:number;heldSlides:HeldSlideText[]}
/** XML tree order is not a slide's reading order. Only one text body or a
 * provably vertical, non-overlapping sequence of plain text shapes can enter
 * local automatic matching. Diagrams, tables, connectors, groups and unknown
 * shape positions are not silently flattened into a matching question. */
function ambiguousSlideLayout(doc:Document,ns:string,drawing:string,bodies:Element[]):boolean{
  if(doc.getElementsByTagNameNS(ns,'graphicFrame').length||doc.getElementsByTagNameNS(ns,'cxnSp').length||doc.getElementsByTagNameNS(ns,'grpSp').length||doc.getElementsByTagNameNS(ns,'contentPart').length||doc.getElementsByTagNameNS(ns,'sp').length>bodies.length)return true
  if(bodies.some(b=>Array.from(b.getElementsByTagNameNS(drawing,'bodyPr')).some(p=>p.hasAttribute('numCol')&&p.getAttribute('numCol')!=='1')))return true
  if(bodies.length<=1)return false
  const direct=(node:Element|undefined|null,namespace:string,name:string)=>Array.from(node?.children??[]).find(e=>e.namespaceURI===namespace&&e.localName===name)
  const coordinate=(el:Element|undefined,k:string)=>{const value=el?.getAttribute(k);return value!==null&&value!==undefined&&/^-?\d{1,12}$/.test(value)?Number(value):NaN}
  const boxes=bodies.map(body=>{
    const shape=body.parentElement,props=shape?.namespaceURI===ns&&shape.localName==='sp'?direct(shape,ns,'spPr'):undefined
    const xfrm=direct(props,drawing,'xfrm'),off=direct(xfrm,drawing,'off'),ext=direct(xfrm,drawing,'ext')
    if(!xfrm||['rot','flipH','flipV'].some(k=>xfrm.hasAttribute(k)&&!['0','false'].includes(xfrm.getAttribute(k)??'')))return null
    const x=coordinate(off,'x'),y=coordinate(off,'y'),w=coordinate(ext,'cx'),h=coordinate(ext,'cy')
    return [x,y,w,h].every(Number.isSafeInteger)&&w>0&&h>0?{x,y,w,h}:null
  })
  if(boxes.some(b=>!b))return true
  // Require XML sequence to agree with the slide's visible top-to-bottom
  // reading order, with horizontally overlapping columns. Side-by-side or
  // merely touching vertical columns are held for explicit manual review.
  return boxes.some((b,i)=>{if(!i)return false;const a=boxes[i-1]!,c=b!;return c.y<a.y+a.h||c.x>=a.x+a.w||a.x>=c.x+c.w})
}
export async function readLocalPptx(file:File):Promise<LocalSlideExcerpt>{
  requireValue(/\.pptx$/i.test(file.name)&&file.size>0&&file.size<=PPTX_FILE_LIMIT,
    'Choose a .pptx file up to 12 MiB. Older .ppt files, PDF and images are not read.')
  const parts=await readLocalPptxParts(new Uint8Array(await file.arrayBuffer())),blocks:string[]=[]
  let textBytes=0,heldBytes=0,paragraphs=0,truncated=false,pictures=0,mathObjects=0,slidesWithoutText=0,slidesWithUnsupported=0,omittedTextSlides=0,unsafeLines=0,ambiguousLayouts=0
  const heldSlides:HeldSlideText[]=[]
  for(const part of parts){
    const doc=new DOMParser().parseFromString(part.xml,'application/xml'),root=doc.documentElement
    requireValue(root.localName==='sld'&&[P,strictP].includes(root.namespaceURI??'')&&doc.getElementsByTagName('parsererror').length===0,'Unreadable PowerPoint slide XML.')
    const drawing=root.namespaceURI===P?A:strictA
    const mathNS=['http://schemas.openxmlformats.org/officeDocument/2006/math','http://purl.oclc.org/ooxml/officeDocument/math']
    const pictureCount=doc.getElementsByTagNameNS(root.namespaceURI,'pic').length
    const mathCount=mathNS.reduce((n,ns)=>n+doc.getElementsByTagNameNS(ns,'oMath').length,0)
    pictures+=pictureCount;mathObjects+=mathCount
    if(pictureCount||mathCount)slidesWithUnsupported++
    const lines:string[]=[],unsafeBefore=unsafeLines,bodies=new Set<Element>()
    const paragraphsOnSlide=Array.from(doc.getElementsByTagNameNS(drawing,'p')).filter(p=>{
      const parent=p.parentElement
      return parent?.localName==='txBody'&&[drawing,root.namespaceURI].includes(parent.namespaceURI)
    })
    const addLine=(rawLine:string)=>{
      const text=rawLine.trim()
      if(!text)return
      if(Array.from(text).some(forbiddenCode)){unsafeLines++;return}
      lines.push(text)
    }
    for(const paragraph of paragraphsOnSlide){
      // Only DrawingML shape/table text. Ignore relationships, notes, embedded
      // files and explicit external links. Preserve runs; split on line breaks.
      const before=lines.length;let line=''
      for(const run of Array.from(paragraph.children)){
        if(run.namespaceURI!==drawing)continue
        if(run.localName==='br'){addLine(line);line='';continue}
        if(run.localName==='r'||run.localName==='fld'){
          line+=Array.from(run.children).filter(n=>n.namespaceURI===drawing&&n.localName==='t').map(n=>n.textContent??'').join('')
        }
      }
      addLine(line)
      if(lines.length>before&&paragraph.parentElement)bodies.add(paragraph.parentElement)
    }
    if(!lines.length){slidesWithoutText++;continue}
    if(pictureCount||mathCount||unsafeLines!==unsafeBefore){omittedTextSlides++;continue}
    const layoutUncertain=ambiguousSlideLayout(doc,root.namespaceURI!,drawing,[...bodies])
    if(layoutUncertain){
      ambiguousLayouts++;slidesWithUnsupported++;omittedTextSlides++
      const text=lines.join('\n')
      if(textBytes+heldBytes+text.length<=TEXT_LIMIT){heldSlides.push({index:part.index,text,reason:'Multiple columns, shapes or uncertain visual order. Review the original slide and explicitly split complete questions.'});heldBytes+=text.length}
      else truncated=true
      continue
    }
    // A slide is an indivisible block: never expose a truncated premise or
    // combine equation sides/conditions across slide boundaries. Retain only
    // whole preceding blocks once the excerpt budget is reached.
    const block=lines.join('\n'),size=block.length+(blocks.length?2:0)
    if(truncated||textBytes+heldBytes+size>TEXT_LIMIT){truncated=true;omittedTextSlides++;continue}
    textBytes+=size;paragraphs+=lines.length;blocks.push(block)
  }
  return {slides:parts.length,paragraphs,excerpt:blocks.join('\n\n'),truncated,pictures,mathObjects,slidesWithoutText,slidesWithUnsupported,omittedTextSlides,unsafeLines,ambiguousLayouts,heldSlides}
}
