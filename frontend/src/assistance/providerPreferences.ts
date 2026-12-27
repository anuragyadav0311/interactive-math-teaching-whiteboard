import type { ProviderDeclarationStatus } from './client.ts'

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
