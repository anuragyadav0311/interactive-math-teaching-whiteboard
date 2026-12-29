import {expect,it,vi} from 'vitest'
import {apiRequest} from '../services/api.ts'
import {decodeHostedReaders,decodeSameHostReaders,discoverSameHost,readHostedCrop,type HostedReader} from './hostedVisual.ts'
vi.mock('../services/api.ts',()=>({apiRequest:vi.fn()}))
const p:HostedReader={id:'approved_reader',label:'Approved reader',revision:'a'.repeat(32),sources:['image'],state:'configured'}
it('only accepts redacted operator-approved profile metadata and exact source flags',()=>{
  expect(decodeHostedReaders([p])).toEqual([p])
  for(const bad of [{...p,url:'https://example.com'},{...p,secret:'test'},{...p,state:'connected'},{...p,sources:['unknown']},{...p,revision:'latest'},{...p,label:'https://evil.test'}])expect(()=>decodeHostedReaders([bad])).toThrow()
  expect(()=>decodeHostedReaders([p,p])).toThrow()
})
it('sends only explicit bounded crop to the existing authenticated private route and checks reply identity',async()=>{
  const mocked=vi.mocked(apiRequest)
  mocked.mockImplementationOnce(async(_path,opts)=>{
    const b=JSON.parse(opts.body as string)
    return {schema_version:1,request_id:b.request_id,profile_id:p.id,profile_revision:p.revision,proposal:{schemaVersion:1,disposition:'review_required',notation:'2*x+3=7',uncertain:[],clarification:[]}}
  })
  const controller=new AbortController(),blob=new Blob([new Uint8Array(48)],{type:'image/png'})
  expect(await readHostedCrop({profile:p,roomId:'ROOM1'},'image',blob,controller.signal)).toMatchObject({notation:'2*x+3=7',disposition:'review_required'})
  expect(mocked.mock.calls[0][0]).toBe('/rooms/ROOM1/assistance/v1/hosted_visual')
  const b=JSON.parse(mocked.mock.calls[0][1]!.body as string)
  expect(Object.keys(b).sort()).toEqual(['consent','image_base64','profile_id','profile_revision','request_id','schema_version','source'])
  expect(b.consent).toBe(true)
  await expect(readHostedCrop({profile:p,roomId:'ROOM1'},'ink',blob,controller.signal)).rejects.toThrow()
  await expect(readHostedCrop({profile:p,roomId:'ROOM1'},'image',new Blob([new Uint8Array(1024*1024+1)],{type:'image/png'}),controller.signal)).rejects.toThrow()
  expect(mocked).toHaveBeenCalledTimes(1)
  mocked.mockResolvedValueOnce({schema_version:1,request_id:'0'.repeat(32),profile_id:p.id,profile_revision:p.revision,proposal:{schemaVersion:1,disposition:'review_required',notation:'2*x+3=7',uncertain:[],clarification:[]}})
  await expect(readHostedCrop({profile:p,roomId:'ROOM1'},'image',blob,controller.signal)).rejects.toThrow()
})

it('server-local mode discovers only pinned readiness on the backend and never accepts a teacher URL',async()=>{
  const configured={...p,state:'configured' as const,size_bytes:0}
  const ready={...p,state:'ready' as const,size_bytes:123}
  expect(decodeSameHostReaders([configured])).toEqual([configured])
  expect(decodeSameHostReaders([ready],true)).toEqual([ready])
  for(const bad of [{...ready,state:'ready',size_bytes:0},{...ready,endpoint:'http://127.0.0.1:11434'},{...ready,state:'connected'}])expect(()=>decodeSameHostReaders([bad],true)).toThrow()
  vi.mocked(apiRequest).mockResolvedValueOnce({schema_version:1,readers:[ready]})
  expect(await discoverSameHost('ROOM1',new AbortController().signal)).toEqual([ready])
  expect(vi.mocked(apiRequest).mock.calls.at(-1)?.[0]).toBe('/rooms/ROOM1/assistance/v1/same_host_readers')
  vi.mocked(apiRequest).mockImplementationOnce(async(_path,opts)=>{
    const b=JSON.parse(opts.body as string)
    return {schema_version:1,request_id:b.request_id,profile_id:p.id,profile_revision:p.revision,proposal:{schemaVersion:1,disposition:'review_required',notation:'x=2',uncertain:[],clarification:[]}}
  })
  const blob=new Blob([new Uint8Array(48)],{type:'image/png'})
  expect(await readHostedCrop({profile:ready,roomId:'ROOM1',mode:'same_host'},'image',blob,new AbortController().signal)).toMatchObject({notation:'x=2'})
  expect(vi.mocked(apiRequest).mock.calls.at(-1)?.[0]).toBe('/rooms/ROOM1/assistance/v1/same_host_visual')
  await expect(readHostedCrop({profile:{...ready,state:'offline',size_bytes:0},roomId:'ROOM1',mode:'same_host'},'image',blob,new AbortController().signal)).rejects.toThrow()
})

it('semantic hosted route has separate explicit consent envelope and rejects wrong profile identity',async()=>{
  const {interpretHostedProblem}=await import('./hostedVisual.ts')
  const profile={...p,sources:['word_problem' as const]},text='Solve 2*x+3=7 over the real numbers.'
  const proposal={disposition:'proposed',goal:'solve',formula:'2*x+3=7',variable:'x',domain:'reals',lower:'',upper:'',include_lower:false,include_upper:false,point:'',evidence:[text],reason:'none'}
  const mocked=vi.mocked(apiRequest)
  mocked.mockImplementationOnce(async(_,opts)=>{
    const b=JSON.parse(opts.body as string)
    return {schema_version:1,request_id:b.request_id,profile_id:profile.id,profile_revision:profile.revision,proposal}
  })
  const route={profile,roomId:'ROOM1'},signal=new AbortController().signal
  const before=mocked.mock.calls.length
  for(const raw of ['2*x+3=7','2x+3=7','x²−5x+6=0'])await expect(interpretHostedProblem(route,raw,signal)).rejects.toThrow()
  expect(mocked.mock.calls.length).toBe(before)
  expect(await interpretHostedProblem(route,text,signal)).toEqual(proposal)
  const [path,opts]=mocked.mock.calls.at(-1)!
  expect(path).toBe('/rooms/ROOM1/assistance/v1/hosted_word_problem')
  expect(Object.keys(JSON.parse(opts.body as string)).sort()).toEqual(['consent','profile_id','profile_revision','request_id','schema_version','source','text'])
  mocked.mockImplementationOnce(async(_,opts)=>({schema_version:1,request_id:JSON.parse(opts.body as string).request_id,profile_id:'different',profile_revision:profile.revision,proposal}))
  await expect(interpretHostedProblem(route,text,signal)).rejects.toThrow()
  await expect(interpretHostedProblem({...route,profile:p},text,signal)).rejects.toThrow()
})

it('unqualified hosted and unavailable server readers remain visible but cannot transfer anything',async()=>{
  const unqualified={...p,state:'unqualified' as const}
  expect(decodeHostedReaders([unqualified])).toEqual([unqualified])
  const unavailable={...p,state:'unavailable' as const,size_bytes:0}
  expect(decodeSameHostReaders([unavailable])).toEqual([unavailable])
  const before=vi.mocked(apiRequest).mock.calls.length,signal=new AbortController().signal
  await expect(readHostedCrop({profile:unqualified,roomId:'ROOM1'},'image',new Blob([new Uint8Array(48)],{type:'image/png'}),signal)).rejects.toThrow()
  const {interpretHostedProblem,providerReadingExpired}=await import('./hostedVisual.ts')
  await expect(interpretHostedProblem({profile:{...unqualified,sources:['word_problem']},roomId:'ROOM1'},'Solve x+2=3 over the real numbers.',signal)).rejects.toThrow()
  expect(vi.mocked(apiRequest).mock.calls.length).toBe(before)
  expect(providerReadingExpired({detail:{code:'ASSISTANCE_PROFILE_EXPIRED'},message:'arbitrary'})).toBe(true)
  expect(providerReadingExpired({message:'ASSISTANCE_PROFILE_EXPIRED'})).toBe(false)
})
