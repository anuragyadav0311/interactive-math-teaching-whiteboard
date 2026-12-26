import { describe,expect,it,vi } from 'vitest'
import { launchLivePractice,livePracticeAvailable,registerLivePractice,subscribeLivePractice } from './livePracticeLauncher.ts'

describe('AI tools reuses the mounted live practice launcher',()=>{
  it('never launches for a different or absent room and forwards the explicit capture only',()=>{
    const capture={items:[],nativeSelection:[],equationId:null,omitted:0},launch=vi.fn(()=>true),notice=vi.fn()
    const unsubscribe=subscribeLivePractice(notice),remove=registerLivePractice('TEST_ROOM',launch)
    try{
      expect(livePracticeAvailable('TEST_ROOM')).toBe(true)
      expect(launchLivePractice('OTHER_ROOM',capture)).toBe(false)
      expect(launch).not.toHaveBeenCalled()
      expect(launchLivePractice('TEST_ROOM',capture)).toBe(true)
      expect(launch).toHaveBeenCalledOnce()
      expect(launch).toHaveBeenCalledWith(capture)
      expect(notice).toHaveBeenCalledOnce()
    }finally{remove();unsubscribe()}
    expect(livePracticeAvailable('TEST_ROOM')).toBe(false)
    expect(launchLivePractice('TEST_ROOM')).toBe(false)
    expect(notice).toHaveBeenCalledTimes(2)
  })
  it('old teardown cannot remove the new route; the owning launcher decides whether to open',()=>{
    const one=vi.fn(()=>true),two=vi.fn(()=>false),removeOne=registerLivePractice('TEST_REOPEN',one),removeTwo=registerLivePractice('TEST_REOPEN',two)
    try{
      removeOne()
      expect(livePracticeAvailable('TEST_REOPEN')).toBe(true)
      expect(launchLivePractice('TEST_REOPEN')).toBe(false)
      expect(two).toHaveBeenCalledOnce()
      expect(one).not.toHaveBeenCalled()
    }finally{removeTwo();removeOne()}
    expect(livePracticeAvailable('TEST_REOPEN')).toBe(false)
  })
})
