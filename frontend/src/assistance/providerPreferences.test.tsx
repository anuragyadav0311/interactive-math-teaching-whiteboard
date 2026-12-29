import { describe,expect,it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import AISettingsPanel from './AISettingsPanel.tsx'
import { initialProviderPreferences,preferMode,preferFeature,providerFeatureState,providerFeatures,selectedRoute } from './providerPreferences.ts'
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
