import { describe, expect, it, vi } from 'vitest'
import type { BinaryFileData } from '@excalidraw/excalidraw/types'
import type { LessonFileFailure } from './lessonFiles.ts'
import { LessonImageHydrator, type LessonImageCache } from './lessonImageHydration.ts'

const file = (id = 'file') => ({
  id, dataURL: 'data:image/png;base64,c3ludGhldGlj', mimeType: 'image/png', created: 1,
}) as BinaryFileData
const image = (id = 'file', isDeleted = false) => ({ type: 'image', fileId: id, isDeleted })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}
function editor() {
  let scene = [image()]
  const cache: Record<string, BinaryFileData> = {}
  const api: LessonImageCache = {
    getFiles: () => cache,
    getSceneElementsIncludingDeleted: () => scene,
    addFiles: vi.fn((files: BinaryFileData[]) => {
      for (const value of files) cache[value.id] = value
    }),
  }
  return {api, cache, change: (next: ReturnType<typeof image>[]) => { scene = next }}
}
function context(api: LessonImageCache, options: Partial<Parameters<LessonImageHydrator['hydrate']>[0]> = {}) {
  return {
    scope: {}, api, elements: [image()], isCurrent: () => true,
    load: vi.fn(async (id: string, _signal: AbortSignal) => file(id)),
    rememberStored: vi.fn(), ...options,
  }
}

describe('mounted lesson image hydration', () => {
  it('loads a locally missing stored image, remembers server presence before vendor file insertion, and skips a cached one', async () => {
    const hydrator = new LessonImageHydrator(), {api,cache} = editor()
    const c = context(api)
    const order: string[] = []
    c.rememberStored = vi.fn(() => { order.push('remote') })
    api.addFiles = vi.fn((files: BinaryFileData[]) => {
      order.push('local')
      for (const value of files) cache[value.id] = value
    })
    await hydrator.hydrate(c)
    await hydrator.hydrate(c)
    expect(order).toEqual(['remote','local'])
    expect(c.load).toHaveBeenCalledTimes(1)
    expect(cache.file).toEqual(file())
  })

  it('deduplicates simultaneous snapshot/ack reads for the same local cache', async () => {
    const hydrator = new LessonImageHydrator(), {api,cache} = editor()
    const gate = deferred<BinaryFileData>()
    const load = vi.fn(() => gate.promise)
    const c = context(api,{load})
    const first = hydrator.hydrate(c)
    const second = hydrator.hydrate(c)
    await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(1)
    gate.resolve(file())
    await Promise.all([first,second])
    expect(api.addFiles).toHaveBeenCalledTimes(1)
    expect(cache.file).toEqual(file())
  })

  it('aborts expired room scope even when a stale response completes, then loads same id for a new scope', async () => {
    const hydrator = new LessonImageHydrator(), a = editor(), b = editor()
    const gate = deferred<BinaryFileData>()
    const load = vi.fn((_id: string,_signal: AbortSignal) => gate.promise)
    const first = context(a.api,{load})
    const pending = hydrator.hydrate(first)
    await Promise.resolve()
    const second = context(b.api)
    await hydrator.hydrate(second)
    expect(load.mock.calls[0][1].aborted).toBe(true)
    gate.resolve(file())
    await pending
    expect(first.rememberStored).not.toHaveBeenCalled()
    expect(a.api.addFiles).not.toHaveBeenCalled()
    expect(b.api.addFiles).toHaveBeenCalledTimes(1)
  })

  it('does not reuse remote presence for a remounted API in the same scope', async () => {
    const hydrator = new LessonImageHydrator(), a = editor(), b = editor()
    const scope = {}, gate = deferred<BinaryFileData>()
    const load = vi.fn((_id: string,_signal: AbortSignal) => gate.promise)
    const first = context(a.api,{scope,load})
    const pending = hydrator.hydrate(first)
    await Promise.resolve()
    await hydrator.hydrate(context(b.api,{scope}))
    expect(load.mock.calls[0][1].aborted).toBe(true)
    gate.resolve(file()); await pending
    expect(a.api.addFiles).not.toHaveBeenCalled()
    expect(b.cache.file).toEqual(file())
  })

  it('clear retires even a completed network response not yet delivered; a fresh restore can read again', async () => {
    const hydrator = new LessonImageHydrator(), e = editor()
    const gate = deferred<BinaryFileData>()
    const load = vi.fn((_id: string,_signal: AbortSignal) => gate.promise)
    const c = context(e.api,{load})
    const pending = hydrator.hydrate(c)
    await Promise.resolve()
    hydrator.retire()
    e.change([])
    gate.resolve(file()); await pending
    expect(load.mock.calls[0][1].aborted).toBe(true)
    expect(e.api.addFiles).not.toHaveBeenCalled()
    expect(c.rememberStored).not.toHaveBeenCalled()
    e.change([image()])
    await hydrator.hydrate(context(e.api,{scope:c.scope}))
    expect(e.cache.file).toEqual(file())
  })

  it('pruning one of two live image references retains the still-needed shared read', async () => {
    const hydrator = new LessonImageHydrator(), e = editor()
    e.change([image(),image()])
    const gate = deferred<BinaryFileData>()
    const load = vi.fn((_id:string,_signal:AbortSignal)=>gate.promise)
    const c = context(e.api,{load})
    const pending = hydrator.hydrate(c)
    await Promise.resolve()
    e.change([image('file',true),image()])
    hydrator.prune(c.scope,e.api,e.api.getSceneElementsIncludingDeleted())
    expect(load.mock.calls[0][1].aborted).toBe(false)
    gate.resolve(file());await pending
    expect(e.cache.file).toEqual(file())
    expect(e.api.addFiles).toHaveBeenCalledTimes(1)
  })

  it('deletion cancels old read; a new reference cannot receive that retired completion', async () => {
    const hydrator = new LessonImageHydrator(), e = editor()
    const gate = deferred<BinaryFileData>()
    const load = vi.fn((_id: string,_signal: AbortSignal) => gate.promise)
    const c = context(e.api,{load})
    const pending = hydrator.hydrate(c)
    await Promise.resolve()
    e.change([image('file',true)])
    hydrator.prune(c.scope,e.api,e.api.getSceneElementsIncludingDeleted())
    expect(load.mock.calls[0][1].aborted).toBe(true)
    gate.resolve(file()); await pending
    expect(e.api.addFiles).not.toHaveBeenCalled()
    expect(c.rememberStored).not.toHaveBeenCalled()
    await hydrator.hydrate(context(e.api,{scope:c.scope,elements:[image('file',true)]}))
    expect(e.api.addFiles).not.toHaveBeenCalled()
  })

  it('rechecks live admission/session before delivery even without an effect cleanup', async () => {
    const hydrator = new LessonImageHydrator(), e = editor()
    const gate = deferred<BinaryFileData>()
    let admitted = true
    const c = context(e.api,{isCurrent:()=>admitted,load:()=>gate.promise})
    const pending = hydrator.hydrate(c)
    await Promise.resolve()
    admitted = false
    gate.resolve(file()); await pending
    expect(e.api.addFiles).not.toHaveBeenCalled()
    expect(c.rememberStored).not.toHaveBeenCalled()
  })

  it('failed/missing read is retryable; never marks absent bytes as stored', async () => {
    const hydrator = new LessonImageHydrator(), e = editor()
    const load = vi.fn<(_id:string,_signal:AbortSignal)=>Promise<BinaryFileData|null>>()
      .mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(file())
    const c = context(e.api,{load})
    await hydrator.hydrate(c);await hydrator.hydrate(c)
    expect(c.rememberStored).not.toHaveBeenCalled()
    await hydrator.hydrate(c)
    expect(load).toHaveBeenCalledTimes(3)
    expect(e.cache.file).toEqual(file())
  })

  it('a file that became locally available is not overwritten by the completed read', async () => {
    const hydrator = new LessonImageHydrator(), e = editor()
    const gate = deferred<BinaryFileData>()
    const c = context(e.api,{load:()=>gate.promise})
    const pending = hydrator.hydrate(c)
    await Promise.resolve()
    e.cache.file = file()
    gate.resolve(file());await pending
    expect(e.api.addFiles).not.toHaveBeenCalled()
    expect(c.rememberStored).toHaveBeenCalledOnce()
  })
})


describe('post-commit image readiness', () => {
  it('coalesces readiness during a pending 404 into exactly one owned retry', async () => {
    const hydrator = new LessonImageHydrator(), e = editor(), gate = deferred<BinaryFileData|null>()
    const load = vi.fn((_id:string,_signal:AbortSignal,_outcome?: (reason:LessonFileFailure)=>void) => Promise.resolve(file()) as Promise<BinaryFileData|null>)
      .mockImplementationOnce((_id,_signal,outcome) => { outcome?.('missing');return gate.promise })
    const c = context(e.api,{load});const first = hydrator.hydrate(c)
    await Promise.resolve()
    const ready = hydrator.hydrate({...c,readyFileId:'file'})
    const duplicate = hydrator.hydrate({...c,readyFileId:'file'})
    gate.resolve(null);await Promise.all([first,ready,duplicate])
    expect(load).toHaveBeenCalledTimes(2);expect(e.cache.file).toEqual(file())
    expect(e.api.addFiles).toHaveBeenCalledTimes(1)
  })
  it('bounds missing reads and duplicate ready notices, resets only for a fresh snapshot', async () => {
    const h=new LessonImageHydrator(),e=editor(), load=vi.fn(async (_id:string,_signal:AbortSignal,outcome?: (reason:LessonFileFailure)=>void)=>{outcome?.('missing');return null})
    const c=context(e.api,{load});for(let i=0;i<15;i++)await h.hydrate(c)
    expect(load).toHaveBeenCalledTimes(3)
    for(let i=0;i<15;i++)await h.hydrate({...c,readyFileId:'file'})
    expect(load).toHaveBeenCalledTimes(4);expect(e.api.addFiles).not.toHaveBeenCalled()
    await h.hydrate({...c,freshSnapshot:true});expect(load).toHaveBeenCalledTimes(5)
  })
  it('does not retry denied files on untrusted duplicate readiness, or deliver a retired read', async () => {
    const h=new LessonImageHydrator(),e=editor(), gate=deferred<BinaryFileData|null>()
    const load=vi.fn(async (_id:string,_signal:AbortSignal,outcome?: (reason:LessonFileFailure)=>void)=>{outcome?.('denied');return gate.promise})
    const c=context(e.api,{load});const first=h.hydrate(c);await Promise.resolve()
    const ready=h.hydrate({...c,readyFileId:'file'});gate.resolve(null);await Promise.all([first,ready])
    await h.hydrate(c);expect(load).toHaveBeenCalledTimes(1);expect(e.api.addFiles).not.toHaveBeenCalled()
    e.change([image('file',true)]);h.prune(c.scope,e.api,e.api.getSceneElementsIncludingDeleted())
    await h.hydrate({...c,readyFileId:'file'});expect(load).toHaveBeenCalledTimes(1)
  })
})
