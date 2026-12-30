import { describe,expect,it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import AISettingsPanel from './AISettingsPanel.tsx'
import type { LocalSettingsState } from './LocalCompanionSettings.tsx'
import { initialProviderPreferences,preferMode,preferFeature,providerFeatureState,providerFeatures,effectiveReader,selectedRoute } from './providerPreferences.ts'
import type { ProviderDeclarationStatus,PrivateCapabilities } from './client.ts'
const declared:ProviderDeclarationStatus={state:'not_connected',configuration:'declared',operator_mode:'local',declared_modes:['hosted','local'],approved_modes:['local','hosted']}
const capabilities:PrivateCapabilities={schema_version:1,exact:true,checked:true,plot:true,language:false,provider:declared}
describe('provider settings remain inert, redacted and separate from actual consent',()=>{
  it('creates fresh private defaults; cannot write an unknown mode, feature, URL or key',()=>{
    const first=initialProviderPreferences(),next=preferFeature(preferMode(first,'local'),'image_reading','ask')
    expect(first.mode).toBe('disabled');expect(first.features.image_reading).toBe('never')
    expect(initialProviderPreferences()).toEqual(first)
    expect(preferMode(next,'https://unexpected.example/token')).toBe(next)
    expect(preferFeature(next,'__proto__','ask')).toBe(next)
    expect(preferFeature(next,'image_reading','always_allow')).toBe(next)
  })
  it('operator preference is the only route authority; both declarations do not enable fallback',()=>{
    const base=initialProviderPreferences(),selected=preferMode(base,'operator'),local=preferMode(base,'local'),hosted=preferMode(base,'hosted')
    expect(selectedRoute(base,declared)).toBe('disabled')
    expect(selectedRoute(local)).toBe('operator_missing')
    expect(selectedRoute(local,{state:'not_connected',configuration:'invalid',operator_mode:'disabled',declared_modes:[],approved_modes:[]})).toBe('operator_invalid')
    expect(selectedRoute(hosted,{...declared,approved_modes:['local']})).toBe('not_approved')
    expect(selectedRoute(hosted,declared)).toBe('not_operator_selected')
    expect(selectedRoute(local,declared)).toBe('declared_disconnected')
    expect(selectedRoute(selected,declared)).toBe('declared_disconnected')
  })
  it('no mode declaration or feature preference can authorize a send',()=>{
    let preferences=preferMode(initialProviderPreferences(),'local')
    for(const feature of providerFeatures)preferences=preferFeature(preferences,feature,'ask')
    for(const feature of providerFeatures)expect(providerFeatureState(preferences,feature,declared)).toMatchObject({connection:'not_connected',canSend:false,preference:'ask'})
  })
  it('states the limits of private content when presenting the teacher screen',()=>{
    const html=renderToStaticMarkup(<AISettingsPanel capabilities={capabilities} preferences={initialProviderPreferences()} onChange={()=>{}}/>)
    expect(html).toContain('Screen sharing can expose private content.')
    expect(html).toContain('Share a separately admitted viewer tab')
    expect(html).not.toContain('automatically hides')
  })
  it('actual settings markup exposes no credential fields, arbitrary URL or claim of model connection',()=>{
    const html=renderToStaticMarkup(<AISettingsPanel capabilities={capabilities} preferences={initialProviderPreferences()} onChange={()=>{}}/>)
    expect(html).toContain('No AI model connected')
    expect(html).toContain('Approved modes')
    expect(html).toContain('Ask each time (when connected)')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('type="password"')
    expect(html).not.toContain('type="url"')
    expect(html).not.toContain('http://')
  })
})

it('renders an unqualified hosted profile as disabled without claiming connection or enabling a provider',()=>{
  const unavailable={id:'unqualified',label:'Unqualified approved profile',revision:'e'.repeat(32),sources:['image' as const],state:'unqualified' as const}
  const preferences=preferMode(initialProviderPreferences(),'hosted')
  const html=renderToStaticMarkup(<AISettingsPanel capabilities={{...capabilities,hosted_readers:[unavailable]}} preferences={preferences} onChange={()=>{}} onHostedChange={()=>{}}/>)
  expect(html).toContain('Not qualified for spending')
  expect(html).toContain('Hosted reading is not qualified for approved spending limits')
  expect(html).toContain('No AI model connected')
  expect(html).toMatch(/<option[^>]*value="unqualified"[^>]*disabled|<option[^>]*disabled[^>]*value="unqualified"/)
})

it('uses the exact selected hosted revision, feature capability and never/ask policy without claiming authentication or offering transfer when never',()=>{
  const profile={id:'hosted-fixture',label:'Pinned test reader',revision:'e'.repeat(32),sources:['image','word_problem'] as ('image'|'word_problem')[],state:'configured' as const}
  const caps:PrivateCapabilities={...capabilities,image:true,word_problem:true,hosted_readers:[profile]}
  const never=preferMode(initialProviderPreferences(),'hosted')
  const reader=effectiveReader(caps,never,null,profile,null)
  expect(reader.kind).toBe('hosted');expect(reader.supported('image_reading')).toBe(true);expect(reader.anyOffered).toBe(false)
  const html=renderToStaticMarkup(<AISettingsPanel capabilities={caps} preferences={never} onChange={()=>{}} hostedProfile={profile} onHostedChange={()=>{}}/>)
  expect(html).toContain('Approved hosted reader selected');expect(html).toContain('No automatic reading offered under these preferences.')
  expect(html).toContain('Not offered · disabled by your preference');expect(html).not.toContain('No AI model connected');expect(html).not.toContain('Hosted · ask before transfer')
  const ask=preferFeature(never,'image_reading','ask'),current=effectiveReader(caps,ask,null,profile,null)
  expect(current.offered('image_reading')).toBe(true);expect(current.offered('word_problem')).toBe(false);expect(current.supported('ink_reading')).toBe(false)
  expect(effectiveReader(caps,ask,null,{...profile,revision:'a'.repeat(32)},null).kind).toBeNull()
  expect(effectiveReader({...caps,hosted_readers:[{...profile,state:'unavailable'}]},ask,null,profile,null).kind).toBeNull()
  expect(effectiveReader({...caps,image:undefined},ask,null,profile,null).offered('image_reading')).toBe(false)
})

it('a server-local discovery must still match an exact declared source set and reader revision',()=>{
  const profile={id:'server-fixture',label:'Pinned server reader',revision:'d'.repeat(32),sources:['ink' as const],state:'configured' as const,size_bytes:0}
  const observed={...profile,state:'ready' as const,size_bytes:123}
  const caps:PrivateCapabilities={...capabilities,image:true,ink:true,same_host_readers:[profile]}
  const pref=preferFeature(preferFeature(preferMode(initialProviderPreferences(),'same_host'),'image_reading','ask'),'ink_reading','ask')
  expect(effectiveReader(caps,pref,null,null,{readers:[observed],selected:observed}).offered('ink_reading')).toBe(true)
  expect(effectiveReader(caps,pref,null,null,{readers:[observed],selected:observed}).offered('image_reading')).toBe(false)
  const mismatched={...observed,sources:['image' as const]}
  expect(effectiveReader(caps,pref,null,null,{readers:[mismatched],selected:mismatched}).kind).toBeNull()
  expect(effectiveReader({...caps,same_host_readers:[{...profile,revision:'c'.repeat(32)}]},pref,null,null,{readers:[observed],selected:observed}).kind).toBeNull()
})

it('distinguishes selected profiles without enabled compatible tools from a preference that disables an available tool',()=>{
  const profile={id:'fixture-no-enabled-tools',label:'Configured image-only reader',revision:'e'.repeat(32),sources:['image' as const],state:'configured' as const}
  const caps:PrivateCapabilities={...capabilities,word_problem:true,hosted_readers:[profile]}
  const preferences=preferFeature(preferMode(initialProviderPreferences(),'hosted'),'word_problem','ask')
  const reader=effectiveReader(caps,preferences,null,profile,null)
  expect(reader.kind).toBe('hosted')
  const html=renderToStaticMarkup(<AISettingsPanel capabilities={caps} preferences={preferences} onChange={()=>{}} hostedProfile={profile} onHostedChange={()=>{}}/>)
  expect(html).toContain('No enabled reading matches this reader.')
  expect(html).not.toContain('Automatic reading is disabled by your preferences.')
  expect(reader.anySupported).toBe(false);expect(reader.anyOffered).toBe(false)
  expect(html).not.toContain('No AI model connected')
  expect(html).not.toContain('Hosted · ask before transfer')
  expect(effectiveReader({...caps,image:true},preferences,null,profile,null).anySupported).toBe(true)
})

it('a valid selected vision-only local model with word-problem-only capabilities must not claim ready for image inference',()=>{
  const model={name:'fixture:vision-only',digest:'d'.repeat(64),size_bytes:123000000,vision:true,eligible:true,semantic:false,engine:'ollama' as const}
  const state:LocalSettingsState={model,models:[model],session:{available:true} as LocalSettingsState['session']}
  const caps:PrivateCapabilities={...capabilities,word_problem:true,local_companion:true}
  const preferences=preferFeature(preferMode(initialProviderPreferences(),'local'),'word_problem','ask')
  const reader=effectiveReader(caps,preferences,state,null,null)
  expect(reader.kind).toBe('local');expect(reader.anySupported).toBe(false);expect(reader.anyOffered).toBe(false)
  const html=renderToStaticMarkup(<AISettingsPanel capabilities={caps} preferences={preferences} onChange={()=>{}} localState={state} onLocalChange={()=>{}} isCurrent={()=>true}/>)
  expect(html).toContain('No enabled reading matches this reader.')
  expect(html).not.toContain('Ready to request a reading.')
  expect(html).toContain('No enabled image or ink tool accepts this model.')
})
