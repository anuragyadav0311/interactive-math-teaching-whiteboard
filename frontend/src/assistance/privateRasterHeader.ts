/** Strict bounded container inspection before invoking the browser decoder.
 * Header inspection is NOT a full pixel decode. Reject unsupported structure
 * rather than trying to recover it; native decode and dimensions are checked
 * separately. EXIF is removed from decoder bytes and orientation applied once
 * on our own canvas, independent of browser auto-orientation quirks. */
export const MAX_RASTER_BYTES=5*1024*1024
export const MAX_RASTER_PIXELS=8_000_000
export const MAX_SOURCE_EDGE=8192
export const MAX_INFERENCE_EDGE=2048
export const RASTER_MIMES=['image/png','image/jpeg','image/webp'] as const
export type RasterMime=typeof RASTER_MIMES[number]
export interface RasterHeader {mime:RasterMime;width:number;height:number;orientation:number;decoderBytes:Uint8Array}
const bad=():never=>{throw new Error('Choose one valid still PNG, JPEG or WebP within the private image limits.')}
const tag=(a:Uint8Array,p:number,s:string)=>p>=0&&p+s.length<=a.length&&Array.from(s).every((c,i)=>a[p+i]===c.charCodeAt(0))
const be16=(a:Uint8Array,p:number)=>a[p]*256+a[p+1]
const be32=(a:Uint8Array,p:number)=>a[p]*0x1000000+a[p+1]*65536+a[p+2]*256+a[p+3]
const le32=(a:Uint8Array,p:number)=>a[p]+a[p+1]*256+a[p+2]*65536+a[p+3]*0x1000000
const le24=(a:Uint8Array,p:number)=>a[p]+a[p+1]*256+a[p+2]*65536
const cap=(w:number,h:number)=>{
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>MAX_SOURCE_EDGE||h>MAX_SOURCE_EDGE||w*h>MAX_RASTER_PIXELS)bad()
}
function join(parts:readonly Uint8Array[]):Uint8Array{
  const result=new Uint8Array(parts.reduce((n,x)=>n+x.length,0));let pos=0
  for(const p of parts){result.set(p,pos);pos+=p.length}
  return result
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0})
function crc(a:Uint8Array,start:number,end:number){
  let c=0xffffffff
  for(let i=start;i<end;i++)c=(c>>>8)^crcTable[(c^a[i])&255]
  return (c^0xffffffff)>>>0
}
function orientation(data:Uint8Array){
  const start=tag(data,0,'Exif\0\0')?6:0
  if(data.length-start<8)bad()
  const little=tag(data,start,'II')
  if(!little&&!tag(data,start,'MM'))bad()
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength)
  const u16=(p:number)=>{if(p<start||p+2>data.length)bad();return view.getUint16(p,little)}
  const u32=(p:number)=>{if(p<start||p+4>data.length)bad();return view.getUint32(p,little)}
  if(u16(start+2)!==42)bad()
  const offset=u32(start+4)
  if(offset<8||offset>data.length-start-2)bad()
  const ifd=start+offset,count=u16(ifd)
  if(count>256||ifd+2+12*count+4>data.length)bad()
  let value=1,found=false
  for(let i=0;i<count;i++){
    const p=ifd+2+12*i
    if(u16(p)!==274)continue
    if(found||u16(p+2)!==3||u32(p+4)!==1)bad()
    value=u16(p+8)
    if(value<1||value>8)bad()
    found=true
  }
  return value
}
function png(a:Uint8Array):Omit<RasterHeader,'mime'>{
  let p=8,w=0,h=0,orient=1,seenExif=false,seenIdat=false,ended=false,afterIdat=false,chunks=0,stripped=false
  const keep=[a.subarray(0,8)]
  while(p+12<=a.length){
    if(++chunks>2048)bad()
    const size=be32(a,p),end=p+12+size
    if(end>a.length||size>MAX_RASTER_BYTES)bad()
    const type=String.fromCharCode(...a.subarray(p+4,p+8)),data=a.subarray(p+8,end-4)
    if(!/^[A-Za-z]{4}$/.test(type)||crc(a,p+4,end-4)!==be32(a,end-4))bad()
    if(chunks===1){
      if(type!=='IHDR'||size!==13)bad()
      w=be32(data,0);h=be32(data,4);cap(w,h)
      const validDepth:Record<number,number[]>={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]}
      if(!validDepth[data[9]]?.includes(data[8])||data[10]!==0||data[11]!==0||data[12]>1)bad()
    }else if(type==='IHDR')bad()
    if(['acTL','fcTL','fdAT'].includes(type))bad()
    if(type==='IDAT'){if(afterIdat)bad();seenIdat=true}else if(seenIdat)afterIdat=true
    if(type==='eXIf'){
      if(seenExif)bad();orient=orientation(data);seenExif=true;stripped=true
    }else {
      // Unknown critical chunks cannot safely be decoded by this import path.
      if(type[0]===type[0].toUpperCase()&&!['IHDR','PLTE','IDAT','IEND'].includes(type))bad()
      // Arbitrary compressed text/profile metadata is never handed to native
      // decode. Only pixel-critical chunks and small fixed color hints survive.
      const fixedColor:Record<string,number>={sRGB:1,gAMA:4,cHRM:32,cICP:4}
      if(type==='PLTE'&&(size<3||size>768||size%3)||type==='tRNS'&&size>256||Object.hasOwn(fixedColor,type)&&size!==fixedColor[type])bad()
      if(['IHDR','PLTE','IDAT','IEND','tRNS'].includes(type)||Object.hasOwn(fixedColor,type))keep.push(a.subarray(p,end))
      else stripped=true
    }
    p=end
    if(type==='IEND'){if(size!==0||p!==a.length||!seenIdat)bad();ended=true;break}
  }
  if(!ended||!w||!h)bad()
  return {width:w,height:h,orientation:orient,decoderBytes:stripped?join(keep):a}
}
function jpeg(a:Uint8Array):Omit<RasterHeader,'mime'>{
  let p=2,w=0,h=0,scans=0,markers=0,orient=1,seenExif=false,inScan=false,ended=false
  const removed:Array<[number,number]>=[]
  while(p<a.length){
    let begin=p
    if(inScan){
      // Entropy bytes can contain FF 00 stuffing or restart markers. Stop
      // only at a genuine next marker, not an arbitrary embedded EOI pattern.
      for(;;){
        while(p<a.length&&a[p]!==255)p++
        if(p>=a.length)bad()
        begin=p;while(p<a.length&&a[p]===255)p++
        if(p>=a.length)bad()
        const m=a[p]
        if(m===0||m>=208&&m<=215){p++;continue}
        p=begin;inScan=false;break
      }
    }
    if(a[p++]!==255)bad()
    while(p<a.length&&a[p]===255)p++
    if(p>=a.length||++markers>2048)bad()
    const m=a[p++]
    if(m===217){if(p!==a.length||!w||!h||!scans)bad();ended=true;break}
    if(m===216||m===0||m===1||m>=208&&m<=215||p+2>a.length)bad()
    const n=be16(a,p),end=p+n
    if(n<2||end>a.length)bad()
    const data=a.subarray(p+2,end)
    if(m>=192&&m<=207&&![196,200,204].includes(m)){
      if(![192,193,194].includes(m)||w||data.length<6||data[0]!==8)bad()
      h=be16(data,1);w=be16(data,3);cap(w,h)
      const components=data[5]
      if(![1,3,4].includes(components)||data.length!==6+3*components)bad()
    }
    if(m===225&&tag(data,0,'Exif\0\0')){if(seenExif)bad();orient=orientation(data);seenExif=true}
    if(m===226&&tag(data,0,'MPF\0'))bad()
    // Keep only tiny conventional JFIF/Adobe color transforms. Strip ICC,
    // EXIF/XMP, embedded thumbnails and all other APP/COM metadata before
    // native decoding, not merely from the final re-encoded crop.
    if(m>=224&&m<=239||m===254){
      const smallJfif=m===224&&data.length>=14&&data.length<=256&&tag(data,0,'JFIF\0')
      const adobe=m===238&&data.length===12&&tag(data,0,'Adobe')
      if(!smallJfif&&!adobe)removed.push([begin,end])
    }
    if(m===218){if(!w||data.length<6||++scans>256)bad();inScan=true}
    p=end
  }
  if(!ended)bad()
  const parts:Uint8Array[]=[];let start=0
  for(const [lo,hi] of removed){parts.push(a.subarray(start,lo));start=hi}
  parts.push(a.subarray(start))
  return {width:w,height:h,orientation:orient,decoderBytes:removed.length?join(parts):a}
}
function webp(a:Uint8Array):Omit<RasterHeader,'mime'>{
  if(a.length<20||le32(a,4)+8!==a.length)bad()
  let p=12,w=0,h=0,cw=0,ch=0,orient=1,seenExif=false,seenIcc=false,seenXmp=false,count=0,extended=false,hasAlpha=false,flags=0,stripped=false
  const keep:Uint8Array[]=[]
  while(p+8<=a.length){
    const size=le32(a,p+4),end=p+8+size+(size%2)
    if(++count>2048||size>MAX_RASTER_BYTES||end>a.length||(size%2&&a[end-1]!==0))bad()
    const type=String.fromCharCode(...a.subarray(p,p+4)),data=a.subarray(p+8,p+8+size)
    if(type==='ANIM'||type==='ANMF')bad()
    if(type==='VP8X'){
      if(extended||count!==1||size!==10||data[0]&0xc3||data[1]||data[2]||data[3])bad()
      flags=data[0];extended=true;cw=1+le24(data,4);ch=1+le24(data,7);cap(cw,ch)
      const copy=a.slice(p,end);copy[8]&=~(8|4|32);keep.push(copy)
    }else if(type==='VP8 '||type==='VP8L'){
      if(w||h)bad()
      if(type==='VP8 '){
        if(size<10||(data[0]&1)||data[3]!==157||data[4]!==1||data[5]!==42)bad()
        w=(data[6]+256*data[7])&0x3fff;h=(data[8]+256*data[9])&0x3fff
      }else {
        if(size<5||data[0]!==47||data[4]&0xe0||hasAlpha)bad()
        const bits=le32(data,1);w=1+(bits&0x3fff);h=1+((bits>>>14)&0x3fff)
      }
      cap(w,h);keep.push(a.subarray(p,end))
    }else if(type==='EXIF'){
      if(!extended||!(flags&8)||seenExif)bad()
      orient=orientation(data);seenExif=true;stripped=true
    }else if(type==='ICCP'||type==='XMP '){
      if(!extended||type==='ICCP'&&(!(flags&32)||seenIcc)||type==='XMP '&&(!(flags&4)||seenXmp))bad()
      if(type==='ICCP')seenIcc=true;else seenXmp=true
      stripped=true
    }else if(type==='ALPH'){
      if(!extended||!(flags&16)||hasAlpha||w)bad();hasAlpha=true;keep.push(a.subarray(p,end))
    }else stripped=true
    p=end
  }
  if(p!==a.length||!w||!h||(extended&&(w!==cw||h!==ch||Boolean(flags&8)!==seenExif||Boolean(flags&32)!==seenIcc||Boolean(flags&4)!==seenXmp)))bad()
  if(!stripped)return {width:w,height:h,orientation:1,decoderBytes:a}
  const body=join([a.subarray(8,12),...keep]),head=new Uint8Array(8)
  head.set(a.subarray(0,4));new DataView(head.buffer).setUint32(4,body.length,true)
  return {width:w,height:h,orientation:orient,decoderBytes:join([head,body])}
}
export function inspectPrivateRaster(bytes:Uint8Array,declaredMime?:string):RasterHeader{
  if(bytes.length<12||bytes.length>MAX_RASTER_BYTES)bad()
  const mime=bytes[0]===137&&tag(bytes,1,'PNG\r\n\x1a\n')?'image/png':
    bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':tag(bytes,0,'RIFF')&&tag(bytes,8,'WEBP')?'image/webp':null
  if(!mime)return bad()
  if(declaredMime&&declaredMime!==mime)bad()
  return {mime,...(mime==='image/png'?png(bytes):mime==='image/jpeg'?jpeg(bytes):webp(bytes))}
}

/** Native image decoders can recover corrupt PNG scanlines and return a
 * transparent/partial image while reporting the declared dimensions. Enforce
 * exact zlib completion, decoded scanline byte counts, and PNG filter bytes
 * before handing any PNG to that permissive decoder. Only already structurally
 * inspected, metadata-stripped IDAT bytes are streamed; no complete expanded
 * pixel array. Each compressed pull is bounded and the output budget derives
 * from validated IHDR dimensions, depth, color type and Adam7 layout. */
export async function validatePrivatePngPixels(header:RasterHeader,signal:AbortSignal):Promise<void>{
  if(header.mime!=='image/png')return
  const cancelled=()=>{if(signal.aborted)throw new DOMException('Private image work cancelled.','AbortError')}
  cancelled()
  if(typeof DecompressionStream!=='function')throw new Error('This browser cannot safely validate PNG pixels. Try a still JPEG or WebP, or type the formula.')
  const a=header.decoderBytes,w=header.width,h=header.height
  const depth=a[24],color=a[25],interlace=a[28]
  const channels=({0:1,2:3,3:1,4:2,6:4} as Record<number,number>)[color]
  if(!channels||![1,2,4,8,16].includes(depth)||interlace>1||be32(a,16)!==w||be32(a,20)!==h)bad()
  cap(w,h)
  const adam7=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]
  const passes=(interlace?adam7:[[0,0,1,1]]).flatMap(([x,y,dx,dy])=>{
    const width=Math.max(0,Math.ceil((w-x)/dx)),rows=Math.max(0,Math.ceil((h-y)/dy))
    return width&&rows?[{rowBytes:1+Math.ceil(width*channels*depth/8),rows}]:[]
  })
  const expected=passes.reduce((total,p)=>total+p.rows*p.rowBytes,0)
  // The source was validated structurally, so all IDAT extents and CRCs have
  // already been checked. Keep views only, not concatenated compressed bytes.
  const chunks:Uint8Array[]=[]
  for(let p=8;p+12<=a.length;){
    const n=be32(a,p)
    if(tag(a,p+4,'IDAT'))chunks.push(a.subarray(p+8,p+8+n))
    p+=12+n
  }
  let chunkIndex=0,chunkOffset=0
  const input=new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller){
      if(signal.aborted){controller.error(new DOMException('Private image work cancelled.','AbortError'));return}
      while(chunkIndex<chunks.length&&chunkOffset===chunks[chunkIndex].length){chunkIndex++;chunkOffset=0}
      if(chunkIndex===chunks.length){controller.close();return}
      const chunk=chunks[chunkIndex],end=Math.min(chunk.length,chunkOffset+4096)
      // Do not reuse/wipe the decoder's source view while inflation is reading it.
      controller.enqueue(chunk.slice(chunkOffset,end));chunkOffset=end
    },
  })
  const reader=input.pipeThrough(new DecompressionStream('deflate')).getReader()
  const stop=()=>{void reader.cancel().catch(()=>{})}
  signal.addEventListener('abort',stop,{once:true})
  let consumed=0,passIndex=0,rows=passes[0]?.rows??0,rowRemaining=0
  try{
    for(;;){
      cancelled()
      const item=await reader.read()
      if(item.done){cancelled();break}
      const value=item.value
      try{
        cancelled()
        if(consumed+value.length>expected)bad()
        consumed+=value.length
        let offset=0
        while(offset<value.length){
          if(!rowRemaining){
            while(!rows&&passIndex+1<passes.length){passIndex++;rows=passes[passIndex].rows}
            if(!rows||value[offset]>4)bad()
            rows--;rowRemaining=passes[passIndex].rowBytes
          }
          const step=Math.min(rowRemaining,value.length-offset)
          rowRemaining-=step;offset+=step
        }
      }finally{value.fill(0)}
    }
    if(consumed!==expected||rowRemaining||rows||passIndex!==passes.length-1)bad()
  }catch{
    cancelled()
    bad()
  }finally{
    signal.removeEventListener('abort',stop)
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
}
