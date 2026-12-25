import { describe, expect, it } from 'vitest'
import { deflateSync } from 'node:zlib'
import { inspectPrivateRaster, validatePrivatePngPixels, MAX_RASTER_BYTES, MAX_RASTER_PIXELS } from './privateRasterHeader.ts'
const bytes=(...a:number[])=>new Uint8Array(a)
const ascii=(s:string)=>Uint8Array.from(s,c=>c.charCodeAt(0))
const join=(...a:Uint8Array[])=>Uint8Array.from(a.flatMap(x=>Array.from(x)))
const be=(n:number)=>bytes(n>>>24,n>>>16&255,n>>>8&255,n&255)
const le=(n:number)=>Uint8Array.from(be(n)).reverse()
function chunk(tag:string,data:Uint8Array){
  const body=join(ascii(tag),data)
  let crc=0xffffffff
  for(const b of body){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
  return join(be(data.length),body,be(~crc>>>0))
}
const png=(w=2,h=3,extra:Uint8Array[]=[])=>
  join(bytes(137,80,78,71,13,10,26,10),chunk('IHDR',join(be(w),be(h),bytes(8,2,0,0,0))),...extra,chunk('IDAT',bytes(1,2,3)),chunk('IEND',bytes()))
const exif=(orientation:number)=>bytes(73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,orientation,0,0,0,0,0,0,0)
const seg=(marker:number,data:Uint8Array)=>join(bytes(255,marker,(data.length+2)>>>8,(data.length+2)&255),data)
const jpeg=(w=2,h=3,extra:Uint8Array[]=[])=>join(bytes(255,216),...extra,
  seg(192,bytes(8,h>>>8,h&255,w>>>8,w&255,1,1,17,0)),seg(218,bytes(1,1,0,0,63,0)),bytes(10,255,0,2,255,217))
const wc=(tag:string,data:Uint8Array)=>join(ascii(tag),le(data.length),data,...(data.length%2?[bytes(0)]:[]))
const riff=(...chunks:Uint8Array[])=>{const body=join(ascii('WEBP'),...chunks);return join(ascii('RIFF'),le(body.length),body)}
const vp8l=(w=2,h=3)=>wc('VP8L',join(bytes(47),le((w-1)|((h-1)<<14))))
const vp8x=(flags=0,w=2,h=3)=>wc('VP8X',bytes(flags,0,0,0,w-1&255,(w-1)>>>8&255,(w-1)>>>16,h-1&255,(h-1)>>>8&255,(h-1)>>>16))
describe('S9 pre-decode still-image guards',()=>{
  it('reads bounded PNG/JPEG/WebP structural dimensions and strips EXIF before native decoding',()=>{
    for(const [input,mime] of [[png(2,3,[chunk('eXIf',exif(6))]),'image/png'],[jpeg(2,3,[seg(225,join(ascii('Exif\0\0'),exif(6)))]),'image/jpeg'],[riff(vp8x(8),vp8l(),wc('EXIF',exif(6))),'image/webp']] as const){
      const result=inspectPrivateRaster(input,mime)
      expect(result).toMatchObject({mime,width:2,height:3,orientation:6})
      expect(result.decoderBytes.length).toBeLessThan(input.length)
      const normal=inspectPrivateRaster(result.decoderBytes,mime)
      expect(normal.orientation).toBe(1)
    }
  })
  it('does not hand arbitrary compressed ancillary metadata to the native decoder',()=>{
    const samples=[
      [png(2,3,[chunk('zTXt',ascii('SYNTHETIC_COMPRESSED_TEXT')),chunk('iCCP',ascii('SYNTHETIC_PROFILE'))]),'image/png'],
      [jpeg(2,3,[seg(226,ascii('ICC_PROFILE\\0SYNTHETIC_PROFILE')),seg(254,ascii('SYNTHETIC_COMMENT'))]),'image/jpeg'],
      [riff(vp8x(36),wc('ICCP',ascii('SYNTHETIC_PROFILE')),vp8l(),wc('XMP ',ascii('SYNTHETIC_TEXT'))),'image/webp']
    ] as const
    for(const [input,mime] of samples){
      const result=inspectPrivateRaster(input,mime)
      expect(new TextDecoder().decode(result.decoderBytes)).not.toContain('SYNTHETIC')
      expect(inspectPrivateRaster(result.decoderBytes,mime)).toMatchObject({width:2,height:3,orientation:1})
    }
  })
  it('rejects animated or multiple-image formats, forged sizes, corrupt CRC/truncation/trailing data, MIME mismatch',()=>{
    const crcBad=png();crcBad[28]^=1
    const rejected=[png(4000,3000),png(8193,1),png(2,3,[chunk('acTL',join(be(2),be(0)))]),png(2,3,[chunk('fcTL',bytes(1))]),crcBad,png().slice(0,-2),join(png(),bytes(1)),
      jpeg(4000,3000),jpeg().slice(0,-2),join(jpeg(),jpeg()),jpeg(2,3,[seg(226,ascii('MPF\0'))]),jpeg(2,3,[seg(225,join(ascii('Exif\0\0'),exif(9)))]),
      riff(vp8x(2),vp8l()),riff(vp8l(),vp8l()),riff(vp8x(0,4,3),vp8l()),riff(vp8l(4000,3000)),riff(vp8l()).slice(0,-1),ascii('GIF89a'),bytes(1,2,3)]
    for(const input of rejected)expect(()=>inspectPrivateRaster(input)).toThrow()
    expect(()=>inspectPrivateRaster(Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII='),c=>c.charCodeAt(0)))).toThrow() // Independent CRC oracle: malformed IDAT.
    expect(()=>inspectPrivateRaster(png(),'image/jpeg')).toThrow()
    expect(()=>inspectPrivateRaster(new Uint8Array(MAX_RASTER_BYTES+1))).toThrow()
    expect(MAX_RASTER_PIXELS).toBe(8_000_000)
  })
  it('accepts a real encoded 1x1 PNG before complete native decoding',()=>{
    const input=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='),c=>c.charCodeAt(0))
    expect(inspectPrivateRaster(input)).toMatchObject({width:1,height:1,mime:'image/png'})
  })
})


describe('S9 strict compressed PNG pixel validation before platform decode',()=>{
  const encoded=(w:number,h:number,data:Uint8Array,interlace=0,depth=8,color=6,split=false)=>join(
    bytes(137,80,78,71,13,10,26,10),chunk('IHDR',join(be(w),be(h),bytes(depth,color,0,0,interlace))),
    ...(split?[chunk('IDAT',data.subarray(0,3)),chunk('IDAT',data.subarray(3))]:[chunk('IDAT',data)]),chunk('IEND',bytes()))
  const validate=(input:Uint8Array,signal=new AbortController().signal)=>validatePrivatePngPixels(inspectPrivateRaster(input,'image/png'),signal)
  const compress=(raw:Uint8Array)=>new Uint8Array(deflateSync(raw))
  it('accepts exact normal, split-IDAT, packed and 16-bit scanlines and a real Adam7 row layout',async()=>{
    await expect(validate(encoded(2,3,compress(new Uint8Array(27))))).resolves.toBeUndefined()
    await expect(validate(encoded(2,3,compress(new Uint8Array(27)),0,8,6,true))).resolves.toBeUndefined()
    await expect(validate(encoded(7,2,compress(bytes(0,0x54,4,0x42)),0,1,0))).resolves.toBeUndefined()
    await expect(validate(encoded(2,1,compress(new Uint8Array(17)),0,16,6))).resolves.toBeUndefined()
    // Adam7 3×3 RGBA non-empty passes: 1×1, 1×1, 2×1, 1×2, 3×1.
    await expect(validate(encoded(3,3,compress(new Uint8Array(42)),1))).resolves.toBeUndefined()
  })
  it('rejects invalid zlib, wrong Adler, truncated/trailing or concatenated streams, wrong size and invalid scanline filters',async()=>{
    const good=compress(new Uint8Array(27)),checksum=good.slice();checksum[checksum.length-1]^=1
    const invalidFilter=new Uint8Array(27);invalidFilter[18]=5
    const payloads=[bytes(1,2,3,4),checksum,good.slice(0,-2),join(good,bytes(0)),join(good,good),
      compress(new Uint8Array(26)),compress(new Uint8Array(28)),compress(invalidFilter)]
    for(const payload of payloads)await expect(validate(encoded(2,3,payload))).rejects.toThrow()
    await expect(validate(encoded(3,3,compress(new Uint8Array(41)),1))).rejects.toThrow()
  })
  it('limits actual expanded bytes to exact declared scanlines and retires aborted readers',async()=>{
    await expect(validate(encoded(1,1,compress(new Uint8Array(1024*1024))))).rejects.toThrow()
    const controller=new AbortController(),valid=encoded(100,100,compress(new Uint8Array(40100)))
    const work=validate(valid,controller.signal);controller.abort()
    await expect(work).rejects.toMatchObject({name:'AbortError'})
    await expect(validate(valid)).resolves.toBeUndefined()
  })
})
