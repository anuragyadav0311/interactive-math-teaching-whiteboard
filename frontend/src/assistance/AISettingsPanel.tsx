import LocalCompanionSettings,{type LocalSettingsState} from './LocalCompanionSettings.tsx'
import { Icon } from '../components/ui/Icon.tsx'
import type { ProviderDeclarationStatus,PrivateCapabilities } from './client.ts'
import { initialProviderPreferences,preferMode,preferFeature,providerFeatures,providerFeatureState,selectedRoute,type ProviderPreferences,type ProviderFeature,type RouteState } from './providerPreferences.ts'

const modeName=(mode:'hosted'|'local'|'disabled')=>mode==='hosted'?'Hosted API':mode==='local'?'Local AI server':'Disabled'
const explanation:Record<RouteState,string>={
  disabled:'No model use selected. Built-in mathematics remains available.',
  operator_missing:'No provider has been declared. Ask the deployment operator to configure and verify one first.',
  operator_invalid:'The operator configuration needs review. No model can be used.',
  not_approved:'The chosen mode has not been approved by the deployment operator.',
  not_operator_selected:'The requested mode is not selected by the deployment operator. This preference does not override server configuration.',
  declared_disconnected:'The route is declared and operator-approved, but no real inference adapter is connected.',
}
const labels:Record<ProviderFeature,{title:string;detail:string}>={
  word_problem:{title:'Word problem interpretation',detail:'Let a future model propose the mathematical reading of typed prose.'},
  image_reading:{title:'Image and equation recognition',detail:'Offer reviewable notation from an explicitly cropped and redacted image.'},
  ink_reading:{title:'Handwriting recognition',detail:'Offer reviewable notation from compatible selected pen strokes.'},
  practice_authoring:{title:'Model-assisted question authoring',detail:'Propose original exercises from approved topics, subject to independent answer verification.'},
}
function ProviderDetails({status}:{status?:ProviderDeclarationStatus}){
  return <dl className="assist-settings-facts">
    <div><dt>Operator configuration</dt><dd>{!status?'Not declared':status.configuration==='invalid'?'Needs review':'Declarations validated'}</dd></div>
    <div><dt>Declared modes</dt><dd>{status?.declared_modes.length?status.declared_modes.map(modeName).join(' / '):'None'}</dd></div>
    <div><dt>Approved modes</dt><dd>{status?.approved_modes.length?status.approved_modes.map(modeName).join(' / '):'None'}</dd></div>
    <div><dt>Operator preference</dt><dd>{modeName(status?.operator_mode??'disabled')}</dd></div>
  </dl>
}
export default function AISettingsPanel({capabilities,preferences,onChange,localState=null,onLocalChange,isCurrent}:{capabilities:PrivateCapabilities;preferences:ProviderPreferences;onChange:(next:ProviderPreferences)=>void;localState?:LocalSettingsState|null;onLocalChange?:(state:LocalSettingsState|null)=>void;isCurrent?:()=>boolean}){
  const status=capabilities.provider
  const localEnabled=capabilities.local_companion===true&&preferences.mode==='local'&&!!onLocalChange&&!!isCurrent
  const localConnected=localEnabled&&!!localState?.session.available&&!!localState.model
  return <section className="assist-settings" aria-label="AI settings">
    <header className="assist-settings-heading"><h3>AI provider</h3><p className="workspace-inspector-note">Choose built-in tools, an approved hosted API, or a device-local model when enabled by the deployment operator.</p></header>
    <div className="assist-settings-disconnected" role="status">
      <Icon name="info" size={16}/><div><strong>{localConnected?'Local reader selected':'No AI model connected'}</strong><p>Mathematics, graphing, manual review and verified practice do not need a model.</p></div>
    </div>
    <div className="assist-settings-card">
      <h3>Teacher preference</h3>
      <label>Preferred provider mode<select aria-label="Preferred provider mode" value={preferences.mode} onChange={e=>onChange(preferMode(preferences,e.target.value))}>
        <option value="disabled">Disabled — built-in tools only</option><option value="operator">Use operator preference</option><option value="local">Local AI server</option><option value="hosted">Hosted API</option>
      </select></label>
      <p className="assist-hub-status" role="status" aria-label="Preferred provider availability">{localEnabled?'Pair a local companion on this device below. Hosted server declarations do not configure this connection.':explanation[selectedRoute(preferences,status)]}</p>
      <ProviderDetails status={status}/>
    </div>
    {localEnabled?<LocalCompanionSettings state={localState} onChange={onLocalChange!} isCurrent={isCurrent!}/>:null}
    <fieldset className="assist-settings-card assist-settings-policy"><legend>Per-feature model preferences</legend>
      <p className="workspace-inspector-note">These are not upload permissions. Every model request requires separate explicit consent for its exact data and destination.</p>
      {providerFeatures.map(feature=>{
        const state=providerFeatureState(preferences,feature,status)
        const localCapable=(feature==='image_reading'&&capabilities.image||feature==='ink_reading'&&capabilities.ink)&&localConnected
        return <label key={feature} className="assist-settings-feature"><span><strong>{labels[feature].title}</strong><small>{labels[feature].detail}</small></span>
          <select aria-label={labels[feature].title+' preference'} value={state.preference} onChange={e=>onChange(preferFeature(preferences,feature,e.target.value))}><option value="never">Do not offer</option><option value="ask">Ask each time (when connected)</option></select>
          <small className="assist-settings-unavailable">{localCapable?'Local reading available with explicit crop consent':'Unavailable until a model is connected for this feature'}</small>
        </label>
      })}
    </fieldset>
    <details className="assist-settings-card">
      <summary>Operator connection checklist</summary>
      <div className="assist-settings-setup"><p><strong>Local:</strong> an approved inference runtime and pinned model revision hosted on the server or its permitted private endpoint. Benchmark memory and latency before enabling it.</p>
        <p><strong>Hosted:</strong> an approved HTTPS API, pinned model revision and network destination, and a server-only credential reference.</p>
        <p>Both require a verified adapter, exact data bounds, per-request consent, usage/cost limits, privacy review and benchmark results. No arbitrary URL, hosted API key or operator credential can be entered or retrieved by this teacher view. The local companion lists installed model identities only.</p>
      </div>
    </details>
    <p className="workspace-inspector-note">Preferences are in memory only for this open private workspace. They reset when it closes; nothing is saved in the board, browser storage, or accounts.</p>
    <button type="button" className="workspace-inspector-action" onClick={()=>onChange(initialProviderPreferences())}>Reset workspace preferences</button>
  </section>
}
