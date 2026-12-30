import { describe, expect, it } from 'vitest'
import type { LessonRecord } from '../types/lesson.ts'
import type { LessonScene } from './useLessonSync.ts'
import type { RecoveryDraft } from './recoveryDrafts.ts'
import { authorizeReconnectPredecessor, captureReconnectPredecessor, exactSingleStrokeContinuation,
  continuousReconnectScope, confirmsReconnectPredecessor, reconnectDraftCandidate, sameReconnectDraftRecord,
  type ReconnectReceiptScope } from './lessonReconnectPredecessor.ts'

const scope: ReconnectReceiptScope = {room:'MATH-1234',owner:'synthetic-owner',continuity:2,
  sessionGeneration:5,recoveryEpoch:'synthetic-epoch',lastClearRevision:null}
const oldStroke = {id:'stroke',type:'freedraw',isDeleted:false,version:7,versionNonce:10,updated:1,
  points:[[0,0],[10,5],[12,8]],pressures:[],width:12,height:8,lastCommittedPoint:null,
  x:20,y:30,strokeColor:'#112233',strokeWidth:2,simulatePressure:true}
const finalStroke = {...oldStroke,version:18,versionNonce:11,updated:2,
  points:[...oldStroke.points,[20,12],[30,14]],width:30,height:14}
const oldScene: LessonScene = {elements:[oldStroke],equations:[],graphs:[],graphAnnotations:[]}
const finalScene: LessonScene = {...oldScene,elements:[finalStroke]}
const saved: LessonRecord = {...oldScene,id:'lesson-id',roomCode:scope.room,roomId:'room-id',title:'Synthetic lesson',
  notes:'',schemaVersion:3,revision:1,archived:false,missingFileIds:[],createdAt:'2026-12-31T00:00:00Z',updatedAt:'2026-12-31T00:00:00Z'}
const predecessor = captureReconnectPredecessor(scope,0,'old','old',saved)!
const approved = {currentScope:scope,currentBase:0,predecessor,attemptedScene:finalScene,
  attemptedSignature:'final',currentSignature:'final',validLiveAuthority:true,record:saved,recordSignature:'old'}
describe('same continuous rejoin predecessor evidence',()=>{
  it('accepts exact proven successful old partial save and fresh same receipt only for its native extension',()=>{
    expect(predecessor).not.toBeNull()
    expect(exactSingleStrokeContinuation(oldScene,finalScene)).toBe(true)
    expect(authorizeReconnectPredecessor(approved)).toBe(true)
  })
  it.each([
    {...scope,owner:'different'}, {...scope,room:'MATH-8888'}, {...scope,continuity:3},
    {...scope,sessionGeneration:6}, {...scope,recoveryEpoch:'different'},
    {...scope,recoveryEpoch:null}, {...scope,lastClearRevision:1}, {...scope,owner:null},
  ])('refuses retired identity, server epoch, clear, or session/owner key %o',changed=>{
    expect(continuousReconnectScope(scope,changed)).toBe(false)
    expect(authorizeReconnectPredecessor({...approved,currentScope:changed})).toBe(false)
  })
  it.each([
    {...saved,roomCode:'MATH-9999'}, {...saved,id:'other-lesson'}, {...saved,roomId:'other-room'},
    {...saved,revision:2}, {...saved,schemaVersion:2}, {...saved,archived:true},
    {...saved,missingFileIds:['missing-image']}, {...saved,notes:'changed'}, {...saved,title:'renamed'},
    {...saved,updatedAt:'2026-12-31T00:00:01Z'}, null,
  ])('refuses divergent/missing/other revision or wrong exact receipt %o',record=>{
    expect(authorizeReconnectPredecessor({...approved,record})).toBe(false)
  })
  it('refuses any wrong base, unknown authority, changed live intent or mismatched fresh signature',()=>{
    expect(authorizeReconnectPredecessor({...approved,currentBase:1})).toBe(false)
    expect(authorizeReconnectPredecessor({...approved,validLiveAuthority:false})).toBe(false)
    expect(authorizeReconnectPredecessor({...approved,currentSignature:'newer'})).toBe(false)
    expect(authorizeReconnectPredecessor({...approved,recordSignature:'different'})).toBe(false)
    expect(authorizeReconnectPredecessor({...approved,recordSignature:null})).toBe(false)
  })
  it('does not retain inconsistent, archived, incomplete, wrong-room, or non-successor inferred receipt',()=>{
    for(const bad of [{...saved,revision:2},{...saved,archived:true},{...saved,roomCode:'OTHER'},
      {...saved,missingFileIds:['not-ready']},{...saved,schemaVersion:2},{...saved,id:''}])
      expect(captureReconnectPredecessor(scope,0,'old','old',bad)).toBeNull()
    expect(captureReconnectPredecessor(scope,0,'old','different',saved)).toBeNull()
    expect(captureReconnectPredecessor(scope,-1,'old','old',saved)).toBeNull()
  })
  it.each([
    {...finalStroke,id:'another-stroke'},{...finalStroke,type:'rectangle'},{...finalStroke,isDeleted:true},
    {...finalStroke,version:6},{...finalStroke,points:[[0,0],[6,5],[12,8],[20,12]]},
    {...finalStroke,strokeColor:'#abcdef'},{...finalStroke,x:21},{...finalStroke,strokeWidth:3},
    {...finalStroke,width:Infinity},{...finalStroke,pressures:[NaN]},{...finalStroke,points:[[0,0],[10,5]]},
    oldStroke,
  ])('refuses any unrelated or unverified geometry/style change %o',element=>{
    const scene={...finalScene,elements:[element]}
    expect(exactSingleStrokeContinuation(oldScene,scene)).toBe(false)
    expect(authorizeReconnectPredecessor({...approved,attemptedScene:scene})).toBe(false)
  })
  it('refuses new or erased objects, a second changed stroke, and any other layer change',()=>{
    const extra={...oldStroke,id:'next'}
    expect(exactSingleStrokeContinuation(oldScene,{...finalScene,elements:[finalStroke,extra]})).toBe(false)
    expect(exactSingleStrokeContinuation(oldScene,{...finalScene,elements:[]})).toBe(false)
    expect(exactSingleStrokeContinuation({...oldScene,elements:[oldStroke,extra]},
      {...finalScene,elements:[finalStroke,{...finalStroke,id:'next'}]})).toBe(false)
    expect(exactSingleStrokeContinuation(oldScene,{...finalScene,equations:[{id:'q'} as never]})).toBe(false)
    expect(exactSingleStrokeContinuation(oldScene,{...finalScene,graphs:[{id:'g'} as never]})).toBe(false)
    expect(exactSingleStrokeContinuation(oldScene,{...finalScene,graphAnnotations:[{id:'a'} as never]})).toBe(false)
  })
})

const same = {...approved,attemptedScene:oldScene,attemptedSignature:'old',currentSignature:'old'}
describe('same complete scene receipt confirmation (no new save authority)',()=>{
  it('confirms exactly the complete current scene from fresh receipt, without authorizing a continuation',()=>{
    expect(confirmsReconnectPredecessor(same)).toBe(true)
    expect(authorizeReconnectPredecessor(same)).toBe(false)
    expect(confirmsReconnectPredecessor({...same,attemptedScene:{...oldScene,elements:[{...oldStroke,version:99,versionNonce:90,updated:102}]}})).toBe(true)
    expect(confirmsReconnectPredecessor(approved)).toBe(false)
  })
  it.each([
    {...same,currentBase:1}, {...same,validLiveAuthority:false}, {...same,currentSignature:'newer'},
    {...same,recordSignature:'changed'}, {...same,record:null},
    {...same,currentScope:{...scope,continuity:3}}, {...same,currentScope:{...scope,owner:'different'}},
    {...same,currentScope:{...scope,room:'OTHER'}}, {...same,currentScope:{...scope,sessionGeneration:9}},
    {...same,currentScope:{...scope,recoveryEpoch:'changed'}}, {...same,currentScope:{...scope,lastClearRevision:1}},
    {...same,record:{...saved,revision:2}}, {...same,record:{...saved,id:'different'}},
    {...same,record:{...saved,roomId:'different'}}, {...same,record:{...saved,archived:true}},
    {...same,record:{...saved,missingFileIds:['missing']}}, {...same,record:{...saved,updatedAt:'2027-01-01'}},
    {...same,record:{...saved,elements:[{...oldStroke,strokeColor:'#dd1122'}]}},
    {...same,attemptedScene:finalScene}, {...same,attemptedScene:{...oldScene,graphAnnotations:[{id:'x'} as never]}},
  ])('refuses a changed or ambiguous fresh scope, base, manifest, identity or exact scene %o',input=>{
    expect(confirmsReconnectPredecessor(input)).toBe(false)
  })
})
const privateRow: RecoveryDraft={formatVersion:2,key:'key-old',recordId:'row-old',ownerId:scope.owner!,roomCode:scope.room,savedAt:1,
  baseRevision:0,epoch:scope.recoveryEpoch,lastClearRevision:scope.lastClearRevision,sourceSignatures:{saved:null,live:'stamp'},scene:oldScene,writer:'own'}
describe('exact same-writer recovery retirement',()=>{
  const match=(row: RecoveryDraft,signature='old')=>reconnectDraftCandidate(row,scope,'own',0,signature,'old')
  it('selects only an exact own scope/base/epoch/clear and identity',()=>expect(match(privateRow)).toBe(true))
  it.each([ {...privateRow,formatVersion:1 as const}, {...privateRow,writer:'foreign'}, {...privateRow,ownerId:'foreign'},
    {...privateRow,roomCode:'OTHER'}, {...privateRow,baseRevision:1}, {...privateRow,epoch:'other'}, {...privateRow,lastClearRevision:2},
  ])('preserves mismatched row %o',row=>expect(match(row)).toBe(false))
  it('never retires changed content or a rotated/newer record even with the same content',()=>{
    expect(match(privateRow,'different')).toBe(false)
    expect(sameReconnectDraftRecord(privateRow,{...privateRow})).toBe(true)
    expect(sameReconnectDraftRecord(privateRow,{...privateRow,key:'key-new',recordId:'row-new'})).toBe(false)
    expect(sameReconnectDraftRecord(privateRow,{...privateRow,savedAt:2})).toBe(false)
    expect(sameReconnectDraftRecord(privateRow,{...privateRow,scene:finalScene})).toBe(false)
  })
})
