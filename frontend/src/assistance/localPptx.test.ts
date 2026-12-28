import {describe,it,expect} from 'vitest'
import {deflateRawSync} from 'node:zlib'
import {crc32,readLocalPptxParts,PPTX_FILE_LIMIT} from './localPptx.ts'
type Spec={name:string;body:string;method?:number;crc?:number;declared?:number;flags?:number;localName?:string;extra?:Buffer;attrs?:number;localOffset?:number}
const fixture=(entries:Spec[],descriptor=false)=>{
  const dir:Buffer[]=[],blobs:Buffer[]=[]
  const base:Spec[]=[{name:'[Content_Types].xml',body:'<Types/>'},{name:'ppt/presentation.xml',body:'<p:presentation/>'}]
  let offset=0
  for(const s of [...base,...entries]){
    const name=Buffer.from(s.name),localName=Buffer.from(s.localName??s.name),raw=Buffer.from(s.body)
    const method=s.method??8,packed=method===8?deflateRawSync(raw):raw
    const crc=s.crc??crc32(raw),size=s.declared??raw.length,flags=s.flags??(descriptor?8:0)
    const extra=s.extra??Buffer.alloc(0),local=Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(flags,6);local.writeUInt16LE(method,8)
    if(!(flags&8)){local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(size,22)}
    local.writeUInt16LE(localName.length,26);local.writeUInt16LE(extra.length,28)
    let desc=Buffer.alloc(0)
    if(flags&8){desc=Buffer.alloc(16);desc.writeUInt32LE(0x08074b50);desc.writeUInt32LE(crc,4);desc.writeUInt32LE(packed.length,8);desc.writeUInt32LE(size,12)}
    const central=Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50);central.writeUInt16LE(0x0314,4);central.writeUInt16LE(20,6)
    central.writeUInt16LE(flags,8);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16)
    central.writeUInt32LE(packed.length,20);central.writeUInt32LE(size,24);central.writeUInt16LE(name.length,28)
    central.writeUInt16LE(extra.length,30);central.writeUInt32LE(s.attrs??0,38);central.writeUInt32LE(s.localOffset??offset,42)
    const blob=Buffer.concat([local,localName,extra,packed,desc]);blobs.push(blob);dir.push(Buffer.concat([central,name,extra]))
    offset+=blob.length
  }
  const central=Buffer.concat(dir),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(dir.length,8);end.writeUInt16LE(dir.length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16)
  return new Uint8Array(Buffer.concat([...blobs,central,end]))
}
const slide=(name='slide1',body='<p:sld/>'):Spec=>({name:'ppt/slides/'+name+'.xml',body})
describe('bounded local PPTX archive reader',()=>{
  it('has the standard CRC32 and reads stored and deflated slide parts in numeric order',async()=>{
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
    const bytes=fixture([slide('slide12','<t>last</t>'),{...slide('slide2','<t>first</t>'),method:0},{name:'ppt/notesSlides/notesSlide1.xml',body:'PRIVATE_NOTES_NOT_READ'},{name:'ppt/slides/_rels/slide2.xml.rels',body:'https://example.invalid/never'}])
    expect(await readLocalPptxParts(bytes)).toEqual([{index:2,xml:'<t>first</t>'},{index:12,xml:'<t>last</t>'}])
  })
  it('supports valid streaming data descriptors without trusting unverified sizes',async()=>{
    expect(await readLocalPptxParts(fixture([slide()],true))).toEqual([{index:1,xml:'<p:sld/>'}])
    const raw=fixture([slide()],true)
    raw[raw.length-22-1]^=1
    await expect(readLocalPptxParts(raw)).rejects.toThrow()
  })
  it.each([
    ['path traversal',{...slide(),name:'ppt/slides/../slide1.xml'}],
    ['absolute path',{...slide(),name:'/ppt/slides/slide1.xml'}],
    ['backslash path',{...slide(),name:'ppt\\slides\\slide1.xml'}],
    ['wrong local name',{...slide(),localName:'ppt/slides/slide9.xml'}],
    ['CRC mismatch',{...slide(),crc:123}],
    ['encrypted bytes',{...slide(),flags:1}],
    ['unsupported compression',{...slide(),method:99}],
    ['ZIP64 extra field',{...slide(),extra:Buffer.from([1,0,0,0])}],
    ['symlink mode',{...slide(),attrs:0xa0000000}],
    ['macro file',{...slide(),name:'ppt/vbaProject.bin'}],
    ['offset alias',{...slide(),localOffset:0}],
    ['DTD',slide('slide1','<!DOCTYPE p:sld SYSTEM "https://example.invalid/private"><p:sld/>')],
    ['XML entity',slide('slide1','<!ENTITY xxe SYSTEM "file:///etc/passwd"><p:sld/>')],
    ['declared expansion',{...slide(),declared:300000}],
    ['actual expansion',{...slide('slide1','x'.repeat(300000)),declared:16}]
  ] as [string,Spec][])('rejects %s',async(_label,spec)=>{
    await expect(readLocalPptxParts(fixture([spec]))).rejects.toThrow()
  })
  it('rejects duplicate names, incomplete archive, entry/slide count and aggregate expansion',async()=>{
    await expect(readLocalPptxParts(fixture([slide(),slide()]))).rejects.toThrow()
    await expect(readLocalPptxParts(new Uint8Array(12))).rejects.toThrow()
    await expect(readLocalPptxParts(new Uint8Array(PPTX_FILE_LIMIT+1))).rejects.toThrow()
    await expect(readLocalPptxParts(fixture(Array.from({length:101},(_,i)=>slide('slide'+(i+1)))))).rejects.toThrow()
    await expect(readLocalPptxParts(fixture(Array.from({length:5},(_,i)=>slide('slide'+(i+1),'x'.repeat(250000)))))).rejects.toThrow()
    await expect(readLocalPptxParts(fixture(Array.from({length:511},(_,i)=>({name:'media/a'+i,body:'x'}))))).rejects.toThrow()
  })
})
