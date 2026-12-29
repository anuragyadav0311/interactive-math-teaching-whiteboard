import { privateSharingGuidance } from './privateSharingGuidance.ts'
import LocalCompanionSettings,{type LocalSettingsState} from './LocalCompanionSettings.tsx'
import type { HostedReader } from './hostedVisual.ts'
import SameHostSettings,{type SameHostState} from './SameHostSettings.tsx'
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
  word_problem:{title:'Word problem interpretation',detail:'Extract a proposed formula and goal; review before checking.'},
  image_reading:{title:'Image and equation recognition',detail:'Review notation from a cropped image.'},
  ink_reading:{title:'Handwriting recognition',detail:'Review notation from selected ink.'},
  practice_authoring:{title:'Model-assisted question authoring',detail:'Original exercises, independently checked.'},
}
function ProviderDetails({status}:{status?:ProviderDeclarationStatus}){
  return <dl className="assist-settings-facts">
    <div><dt>Operator language declarations</dt><dd>{!status?'Not declared':status.configuration==='invalid'?'Needs review':'Declarations validated'}</dd></div>
    <div><dt>Declared modes</dt><dd>{status?.declared_modes.length?status.declared_modes.map(modeName).join(' / '):'None'}</dd></div>
    <div><dt>Approved modes</dt><dd>{status?.approved_modes.length?status.approved_modes.map(modeName).join(' / '):'None'}</dd></div>
    <div><dt>Operator preference</dt><dd>{modeName(status?.operator_mode??'disabled')}</dd></div>
  </dl>
}
export default function AISettingsPanel({capabilities,preferences,onChange,localState=null,onLocalChange,isCurrent,hostedProfile=null,onHostedChange,sameHostState=null,onSameHostChange,roomId}:{capabilities:PrivateCapabilities;preferences:ProviderPreferences;onChange:(next:ProviderPreferences)=>void;localState?:LocalSettingsState|null;onLocalChange?:(state:LocalSettingsState|null)=>void;isCurrent?:()=>boolean;hostedProfile?:HostedReader|null;onHostedChange?:(profile:HostedReader|null)=>void;sameHostState?:SameHostState|null;onSameHostChange?:(state:SameHostState|null)=>void;roomId?:string}){
  const status=capabilities.provider
  const localEnabled=capabilities.local_companion===true&&preferences.mode==='local'&&!!onLocalChange&&!!isCurrent
  const localConnected=localEnabled&&!!localState?.session.available&&!!localState.model
  const hostedEnabled=preferences.mode==='hosted'&&!!onHostedChange&&Boolean(capabilities.hosted_readers?.length)
  const hostedSelected=hostedEnabled&&hostedProfile?.state==='configured'&&capabilities.hosted_readers?.some(p=>p.id===hostedProfile.id&&p.revision===hostedProfile.revision&&p.state==='configured')
  const sameHostEnabled=preferences.mode==='same_host'&&!!onSameHostChange&&!!isCurrent&&!!roomId&&Boolean(capabilities.same_host_readers?.some(p=>p.state==='configured'))
  const sameHostSelected=sameHostEnabled&&!!sameHostState?.selected
  const renderFeature=(feature:ProviderFeature)=>{
        const state=providerFeatureState(preferences,feature,status)
        const localCapable=localConnected&&(feature==='word_problem'&&capabilities.word_problem&&localState?.model?.semantic===true||localState?.model?.vision&&(feature==='image_reading'&&capabilities.image||feature==='ink_reading'&&capabilities.ink))
        const hostedCapable=hostedSelected&&(feature==='word_problem'&&capabilities.word_problem&&hostedProfile?.sources.includes('word_problem')||feature==='image_reading'&&hostedProfile?.sources.includes('image')||feature==='ink_reading'&&hostedProfile?.sources.includes('ink'))
        const serverCapable=sameHostSelected&&(feature==='word_problem'&&capabilities.word_problem&&sameHostState?.selected?.sources.includes('word_problem')||feature==='image_reading'&&sameHostState?.selected?.sources.includes('image')||feature==='ink_reading'&&sameHostState?.selected?.sources.includes('ink'))
        return <label key={feature} className="assist-settings-feature"><span><strong>{labels[feature].title}</strong><small>{labels[feature].detail}</small></span>
          <select aria-label={labels[feature].title+' preference'} value={state.preference} onChange={e=>onChange(preferFeature(preferences,feature,e.target.value))}><option value="never">Do not offer</option><option value="ask">Ask each time (when connected)</option></select>
          <small className="assist-settings-unavailable">{localCapable?'Local · ask before reading':hostedCapable?'Hosted · ask before transfer':serverCapable?'Server-local · ask before transfer':'Not available for this model'}</small>
        </label>
  }
  return <section className="assist-settings" aria-label="AI settings">
    <header className="assist-settings-heading"><h3>AI provider</h3><p className="workspace-inspector-note">Built-in maths works even without a model.</p></header>
    <div className="assist-settings-disconnected" role="status">
      <Icon name="info" size={16}/><div><strong>{localConnected?'Local reader selected':hostedSelected?'Approved hosted reader selected':sameHostSelected?'Server-local reader selected':'No AI model connected'}</strong><p>{localConnected?'This device only.':hostedSelected?'Configured; live connection not verified.':sameHostSelected?'Local to the InkPlot server.':'Solve, graph and practice still work.'}</p></div>
    </div>
    <div className="assist-settings-card">
      <h3>Choose a reading mode</h3>
      <label>Preferred provider mode<select aria-label="Preferred provider mode" value={preferences.mode} onChange={e=>onChange(preferMode(preferences,e.target.value))}>
        <option value="disabled">Disabled — built-in tools only</option><option value="operator">Use operator preference</option><option value="local">Local on this device</option><option value="same_host">Self-host · local server</option><option value="hosted">Hosted API</option>
      </select></label>
      <p className="assist-hub-status" role="status" aria-label="Preferred provider availability">{localEnabled?'Pair on this device.':hostedEnabled?'Choose an approved hosted reader below.':sameHostEnabled?'Check the existing server-local Ollama.':preferences.mode==='same_host'?'No server-local profile enabled.':explanation[selectedRoute(preferences,status)]}</p>

    </div>
    {localEnabled?<LocalCompanionSettings state={localState} onChange={onLocalChange!} isCurrent={isCurrent!} semanticEnabled={capabilities.word_problem===true}/>:null}
    {preferences.mode==='same_host'?(sameHostEnabled?<SameHostSettings roomId={roomId!} state={sameHostState} onChange={onSameHostChange!} isCurrent={isCurrent!}/>:<section className="assist-settings-card"><h3>Server-local reader</h3><p className="workspace-inspector-note">{capabilities.same_host_readers?.some(p=>p.state==='unavailable')?'Shared reader accounting unavailable. Built-in maths remains available.':'Not configured. For remote InkPlot, choose Local on this device.'}</p></section>):null}
    {preferences.mode==='hosted'?<section className="assist-settings-card" aria-label="Approved hosted API reader">
      <h3>Hosted reader</h3>
      {hostedEnabled?<><label>Approved profile<select aria-label="Approved hosted profile" value={hostedSelected?hostedProfile?.id??'':''} onChange={e=>onHostedChange?.(capabilities.hosted_readers?.find(p=>p.id===e.target.value&&p.state==='configured')??null)}>
        <option value="">Choose an approved reader</option>{capabilities.hosted_readers!.map(p=><option value={p.id} key={p.id} disabled={p.state!=='configured'}>{p.label}{p.state==='unqualified'?' · Not qualified for spending':p.state==='unavailable'?' · Accounting unavailable':''}</option>)}</select></label>
        {!capabilities.hosted_readers!.some(p=>p.state==='configured')?<p role="status" className="workspace-inspector-note">{capabilities.hosted_readers!.some(p=>p.state==='unavailable')?'Hosted accounting is unavailable. Built-in tools remain available.':'Hosted reading is not qualified for approved spending limits. Built-in tools remain available.'}</p>:null}
        {hostedSelected?<p role="status" className="workspace-inspector-note">Configured · approved accounting limits; live connection not verified. A hosted reading sends only the crop or question you approve.</p>:null}
      </>:<p className="workspace-inspector-note">No approved hosted reader yet. Ask the deployment operator to configure one.</p>}
    </section>:null}
    <fieldset className="assist-settings-card assist-settings-policy"><legend>Offer AI for</legend>
      <p className="workspace-inspector-note">Each reading still requires your approval.</p>
      {providerFeatures.filter(feature=>feature==='image_reading'||feature==='ink_reading').map(renderFeature)}
      {capabilities.word_problem?renderFeature('word_problem'):null}
      <details className="assist-reader-details"><summary>Other AI capabilities</summary><div className="assist-reader-form">{providerFeatures.filter(feature=>feature==='word_problem'&&!capabilities.word_problem||feature==='practice_authoring').map(renderFeature)}</div></details>
    </fieldset>
    <details className="assist-settings-card">
      <summary>Connection details and privacy</summary>
      <div className="assist-settings-setup"><p><strong>Presenting the board:</strong> {privateSharingGuidance}</p><ProviderDetails status={status}/><p>The older language declarations are separate from the approved reading profiles above.</p><p><strong>Local:</strong> an explicitly approved reader on your device. The dedicated companion is paired in this workspace; review its output.</p>
        <p><strong>Server-local:</strong> optional self-host only, never accesses a remote teacher’s localhost.</p><p><strong>Hosted:</strong> an approved HTTPS API, pinned model revision and network destination, and a server-only credential reference.</p>
        <p>Both require a verified adapter, exact data bounds, per-request consent, usage/cost limits, privacy review and benchmark results. No arbitrary URL, hosted API key or operator credential can be entered or retrieved by this teacher view. The local companion lists installed model identities only.</p>
      </div>
    </details>
    <p className="workspace-inspector-note">Preferences reset when you close this workspace.</p>
    <button type="button" className="workspace-inspector-action" onClick={()=>onChange(initialProviderPreferences())}>Reset workspace preferences</button>
  </section>
}
