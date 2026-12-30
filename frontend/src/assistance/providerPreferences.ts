import type { PrivateCapabilities,ProviderDeclarationStatus } from './client.ts'
import type { LocalSettingsState } from './LocalCompanionSettings.tsx'
import type { HostedReader } from './hostedVisual.ts'
import type { SameHostState } from './SameHostSettings.tsx'

export const providerModes=['disabled','operator','local','same_host','hosted'] as const
export type ProviderPreferenceMode=typeof providerModes[number]
export const providerFeatures=['word_problem','image_reading','ink_reading','practice_authoring'] as const
export type ProviderFeature=typeof providerFeatures[number]
const featurePolicies=['never','ask'] as const
export type FeaturePolicy=typeof featurePolicies[number]

/** Volatile, non-secret preferences owned by the open private workspace.
 * Never persisted, sent to the server, or treated as inference authorization.
 * An actual reader service obtains distinct explicit consent per request. */
export type ProviderPreferences={mode:ProviderPreferenceMode;features:Readonly<Record<ProviderFeature,FeaturePolicy>>}
export const initialProviderPreferences=():ProviderPreferences=>({mode:'disabled',features:{word_problem:'never',image_reading:'never',ink_reading:'never',practice_authoring:'never'}})
export function preferMode(current:ProviderPreferences,value:unknown):ProviderPreferences{
  if(!providerModes.some(mode=>mode===value))return current
  return {...current,mode:value as ProviderPreferenceMode}
}
export function preferFeature(current:ProviderPreferences,feature:unknown,value:unknown):ProviderPreferences{
  if(!providerFeatures.some(key=>key===feature)||!featurePolicies.some(policy=>policy===value))return current
  return {...current,features:{...current.features,[feature as ProviderFeature]:value as FeaturePolicy}}
}
export type RouteState='disabled'|'operator_missing'|'operator_invalid'|'not_approved'|'not_operator_selected'|'declared_disconnected'
export function selectedRoute(preferences:ProviderPreferences,status?:ProviderDeclarationStatus):RouteState{
  if(preferences.mode==='disabled')return 'disabled'
  if(preferences.mode==='same_host')return 'operator_missing'
  if(!status)return 'operator_missing'
  if(status.configuration==='invalid')return 'operator_invalid'
  const requested=preferences.mode==='operator'?status.operator_mode:preferences.mode
  if(requested==='disabled')return 'disabled'
  if(!status.approved_modes.includes(requested))return 'not_approved'
  if(status.operator_mode!==requested)return 'not_operator_selected'
  return 'declared_disconnected'
}
/** Legacy declaration status alone remains disconnected. Actual approved reader
 * profiles and current pairing are handled separately in the workspace. This
 * function can never grant permission or make a provider call. */
export function providerFeatureState(preferences:ProviderPreferences,feature:ProviderFeature,status?:ProviderDeclarationStatus){
  return {route:selectedRoute(preferences,status),preference:preferences.features[feature],connection:'not_connected' as const,canSend:false as const}
}

/** Exact selected reader availability is distinct from legacy declarations,
 * feature preference, per-request consent and successful inference. This
 * pure projection neither discovers a model nor calls any reader. */
export function effectiveReader(capabilities:PrivateCapabilities,preferences:ProviderPreferences,local:LocalSettingsState|null,hosted:HostedReader|null,server:SameHostState|null){
  const localReady=capabilities.local_companion===true&&preferences.mode==='local'&&local?.session.available===true&&Boolean(local.model?.eligible&&local.models.some(m=>m.eligible&&m.name===local.model?.name&&m.digest===local.model?.digest&&m.vision===local.model?.vision&&m.semantic===local.model?.semantic&&m.semantic_hint_version===local.model?.semantic_hint_version))
  const selectedHosted=preferences.mode==='hosted'&&hosted?.state==='configured'?capabilities.hosted_readers?.find(p=>p.id===hosted.id&&p.revision===hosted.revision&&p.state==='configured'):undefined
  const discovered=server?.selected
  const declaredServer=preferences.mode==='same_host'&&discovered?.state==='ready'?capabilities.same_host_readers?.find(p=>p.id===discovered.id&&p.revision===discovered.revision&&p.state==='configured'):undefined
  const selectedServer=declaredServer&&discovered&&declaredServer.semantic_hint_version===discovered.semantic_hint_version&&declaredServer.sources.length===discovered.sources.length&&declaredServer.sources.every(s=>discovered.sources.includes(s))?discovered:undefined
  const selected=selectedHosted??selectedServer
  const kind=localReady?'local':selectedHosted?'hosted':selectedServer?'same_host':null
  const supported=(feature:ProviderFeature):boolean=>{
    if(feature==='practice_authoring')return false
    const source=feature==='word_problem'?'word_problem':feature==='image_reading'?'image':'ink'
    if(capabilities[source]!==true)return false
    return localReady?(source==='word_problem'?local?.model?.semantic===true:local?.model?.vision===true):Boolean(selected?.sources.includes(source))
  }
  const offered=(feature:ProviderFeature)=>supported(feature)&&preferences.features[feature]==='ask'
  const anySupported=providerFeatures.some(supported)
  const anyOffered=providerFeatures.some(offered)
  const label=kind==='local'?'Local reader selected':kind==='hosted'?'Approved hosted reader selected':kind==='same_host'?'Server-local reader selected':'Automatic reading not connected'
  return {kind,localReady,selectedHosted,selectedServer,supported,offered,anySupported,anyOffered,label}
}
