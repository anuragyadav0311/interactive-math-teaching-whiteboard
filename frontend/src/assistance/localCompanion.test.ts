import { afterEach,describe,expect,it,vi } from 'vitest'
import { decodeLocalModels,LocalCompanionSession } from './localCompanion.ts'
const code='a'.repeat(43),token='b'.repeat(43),model={name:'fixture:vision',digest:'c'.repeat(64),size_bytes:1234,vision:true,eligible:true,engine:'ollama' as const}
const envelope={schema_version:1,models:[model]}
const response=(v:unknown)=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}})
afterEach(()=>vi.unstubAllGlobals())
describe('teacher-device fixed local connection',()=>{
  it('strictly lists installed pinned model metadata only',()=>{
    expect(decodeLocalModels(envelope)).toEqual([model])
    for(const bad of [{...model,name:'foo:cloud'}, {...model,name:'https://evil:80'}, {...model,digest:'bad'}, {...model,eligible:true,vision:false}, {...model,endpoint:'http://evil'}, {...model,size_bytes:-1}])
      expect(()=>decodeLocalModels({schema_version:1,models:[bad]})).toThrow()
    expect(()=>decodeLocalModels({schema_version:1,models:[model,model]})).toThrow()
  })
  it('uses fixed loopback, no ambient JWT, redirects or storage; only explicit cropped request and matched result',async()=>{
    const calls:{url:string;options:RequestInit;body:Record<string,unknown>|null}[]=[]
    const fetcher=vi.fn(async(url:string,options:RequestInit)=>{
      const body=options.body?JSON.parse(String(options.body)):null
      calls.push({url,options,body})
      if(url.endsWith('/pair'))return response({schema_version:1,token,expires_in:900})
      if(url.endsWith('/models'))return response(envelope)
      if(url.endsWith('/recognize'))return response({schema_version:1,request_id:body.request_id,model:model.name,digest:model.digest,proposal:{schemaVersion:1,disposition:'review_required',notation:'2*x+3=7',uncertain:[],clarification:[]}})
      return response({schema_version:1,ok:true})
    })
    vi.stubGlobal('fetch',fetcher)
    const session=await LocalCompanionSession.pair(code,()=>true)
    expect(session.available).toBe(true);expect(await session.models()).toEqual([model])
    expect(calls.map(c=>c.url)).toEqual(['http://127.0.0.1:17643/v1/pair','http://127.0.0.1:17643/v1/models'])
    await expect(session.recognize(model,'ink',new Blob([new Uint8Array(48)],{type:'image/png'}),new AbortController().signal)).resolves.toMatchObject({disposition:'review_required',notation:'2*x+3=7'})
    const body=calls[2].body!
    expect(Object.keys(body).sort()).toEqual(['consent','digest','image_base64','model','request_id','schema_version','source'])
    expect(body.consent).toBe(true);expect(body.source).toBe('ink')
    for(const row of calls){expect(row.url).toMatch(/^http:\/\/127\.0\.0\.1:17643\/v1\//);expect(row.options).toMatchObject({mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'})}
    expect(calls[0].options.headers).toEqual({Authorization:'Pairing '+code,'Content-Type':'application/json'})
    expect(calls[2].options.headers).toEqual({Authorization:'Bearer '+token,'Content-Type':'application/json'})
    await session.disconnect();expect(session.available).toBe(false)
    await expect(session.models()).rejects.toThrow()
  })

  it('shows a redacted resource refusal instead of falsely reporting a connection failure',async()=>{
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.endsWith('/pair')?response({schema_version:1,token,expires_in:900}):
      url.endsWith('/recognize')?new Response(JSON.stringify({error:'insufficient_memory'}),{status:400,headers:{'Content-Type':'application/json'}}):response({schema_version:1,ok:true})))
    const session=await LocalCompanionSession.pair(code,()=>true)
    await expect(session.recognize(model,'image',new Blob([new Uint8Array(48)],{type:'image/png'}),new AbortController().signal)).rejects.toThrow('Not enough available memory')
  })
  it('does not send an invalid source, stale owner, unknown model, or oversize crop; refuses mismatched response',async()=>{
    let owner=true
    const fetcher=vi.fn(async(url:string)=>url.endsWith('/pair')?response({schema_version:1,token,expires_in:900}):response({schema_version:1,request_id:'0'.repeat(32),model:model.name,digest:model.digest,proposal:{schemaVersion:1,disposition:'review_required',notation:'2',uncertain:[],clarification:[]}}))
    vi.stubGlobal('fetch',fetcher)
    const session=await LocalCompanionSession.pair(code,()=>owner)
    const signal=new AbortController().signal
    await expect(session.recognize({...model,name:'abc:cloud'},'ink',new Blob([new Uint8Array(48)],{type:'image/png'}),signal)).rejects.toThrow()
    await expect(session.recognize(model,'ink',new Blob([new Uint8Array(1024*1024+1)],{type:'image/png'}),signal)).rejects.toThrow()
    owner=false;await expect(session.models()).rejects.toThrow();expect(fetcher).toHaveBeenCalledTimes(1)
    owner=true;await expect(session.recognize(model,'ink',new Blob([new Uint8Array(48)],{type:'image/png'}),signal)).rejects.toThrow()
    expect(fetcher.mock.calls.map(c=>c[0])).toEqual(['http://127.0.0.1:17643/v1/pair','http://127.0.0.1:17643/v1/recognize','http://127.0.0.1:17643/v1/cancel'])
  })
})
