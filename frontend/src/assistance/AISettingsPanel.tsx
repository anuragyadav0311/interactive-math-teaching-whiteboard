import { privateSharingGuidance } from './privateSharingGuidance.ts'
import LocalCompanionSettings,{type LocalSettingsState} from './LocalCompanionSettings.tsx'
import type { HostedReader } from './hostedVisual.ts'
import SameHostSettings,{type SameHostState} from './SameHostSettings.tsx'
import { Icon } from '../components/ui/Icon.tsx'
import type { ProviderDeclarationStatus,PrivateCapabilities } from './client.ts'
import { initialProviderPreferences,preferMode,preferFeature,providerFeatures,effectiveReader,selectedRoute,type ProviderPreferences,type ProviderFeature,type RouteState } from './providerPreferences.ts'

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
  const reader=effectiveReader(capabilities,preferences,localState,hostedProfile,sameHostState)
  const localEnabled=capabilities.local_companion===true&&preferences.mode==='local'&&!!onLocalChange&&!!isCurrent
  const hostedEnabled=preferences.mode==='hosted'&&!!onHostedChange&&Boolean(capabilities.hosted_readers?.length)
  const hostedSelected=Boolean(reader.selectedHosted)
  const sameHostEnabled=preferences.mode==='same_host'&&!!onSameHostChange&&!!isCurrent&&!!roomId&&Boolean(capabilities.same_host_readers?.some(p=>p.state==='configured'))
  const renderFeature=(feature:ProviderFeature)=>{
        const policy=preferences.features[feature]
        const availability=policy==='never'?'Not offered · disabled by your preference':!reader.supported(feature)?'Not available for this reader':reader.kind==='local'?'Local · ask before reading':reader.kind==='hosted'?'Hosted · ask before transfer':'Server-local · ask before transfer'
        return <label key={feature} className="assist-settings-feature"><span><strong>{labels[feature].title}</strong><small>{labels[feature].detail}</small></span>
          <select aria-label={labels[feature].title+' preference'} value={policy} onChange={e=>onChange(preferFeature(preferences,feature,e.target.value))}><option value="never">Do not offer</option><option value="ask">Ask each time (when connected)</option></select>
          <small className="assist-settings-unavailable">{availability}</small>
        </label>
  }
  return <section className="assist-settings" aria-label="AI settings">
    <header className="assist-settings-heading"><h3>AI provider</h3><p className="workspace-inspector-note">Built-in maths works even without a model.</p></header>
    <div className="assist-settings-disconnected" role="status">
      <Icon name="info" size={16}/><div><strong>{reader.kind?reader.label:'No AI model connected'}</strong><p>{reader.kind==='local'?'Paired on this device; selection is not inference.':reader.kind==='hosted'?'Configured; live inference not verified.':reader.kind==='same_host'?'Discovered on the InkPlot server; selection is not inference.':'Solve, graph and practice still work.'}</p>{reader.kind?<p>{!reader.anySupported?'No enabled reading matches this reader.':reader.anyOffered?'Only enabled readings may request separate approval.':'No automatic reading offered under these preferences.'}</p>:null}</div>
    </div>
    <div className="assist-settings-card">
      <h3>Choose a reading mode</h3>
      <label>Preferred provider mode<select aria-label="Preferred provider mode" value={preferences.mode} onChange={e=>onChange(preferMode(preferences,e.target.value))}>
        <option value="disabled">Disabled — built-in tools only</option><option value="operator">Use operator preference</option><option value="local">Local on this device</option><option value="same_host">Self-host · local server</option><option value="hosted">Hosted API</option>
      </select></label>
      <p className="assist-hub-status" role="status" aria-label="Preferred provider availability">{localEnabled?'Pair on this device.':hostedEnabled?'Choose an approved hosted reader below.':sameHostEnabled?'Check the existing server-local Ollama.':preferences.mode==='same_host'?'No server-local profile enabled.':explanation[selectedRoute(preferences,status)]}</p>

    </div>
    {localEnabled?<LocalCompanionSettings state={localState} onChange={onLocalChange!} isCurrent={isCurrent!} semanticEnabled={capabilities.word_problem===true} visualEnabled={capabilities.image===true||capabilities.ink===true}/>:null}
    {preferences.mode==='same_host'?(sameHostEnabled?<SameHostSettings roomId={roomId!} state={sameHostState} onChange={onSameHostChange!} isCurrent={isCurrent!}/>:<section className="assist-settings-card"><h3>Server-local reader</h3><p className="workspace-inspector-note">{capabilities.same_host_readers?.some(p=>p.state==='unavailable')?'Shared reader accounting unavailable. Built-in maths remains available.':'Not configured. For remote InkPlot, choose Local on this device.'}</p></section>):null}
    {preferences.mode==='hosted'?<section className="assist-settings-card" aria-label="Approved hosted API reader">
      <h3>Hosted reader</h3>
      {hostedEnabled?<><label>Approved profile<select aria-label="Approved hosted profile" value={hostedSelected?hostedProfile?.id??'':''} onChange={e=>onHostedChange?.(capabilities.hosted_readers?.find(p=>p.id===e.target.value&&p.state==='configured')??null)}>
        <option value="">Choose an approved reader</option>{capabilities.hosted_readers!.map(p=><option value={p.id} key={p.id} disabled={p.state!=='configured'}>{p.label}{p.state==='unqualified'?' · Not qualified for spending':p.state==='unavailable'?' · Accounting unavailable':''}</option>)}</select></label>
        {!capabilities.hosted_readers!.some(p=>p.state==='configured')?<p role="status" className="workspace-inspector-note">{capabilities.hosted_readers!.some(p=>p.state==='unavailable')?'Hosted accounting is unavailable. Built-in tools remain available.':'Hosted reading is not qualified for approved spending limits. Built-in tools remain available.'}</p>:null}
        {hostedSelected?<p role="status" className="workspace-inspector-note">Configured · approved accounting limits; live connection not verified. {!reader.anySupported?'This profile does not support an enabled reading.':reader.anyOffered?'An enabled reading sends only the crop or question you approve.':'Automatic reading is disabled by your preferences.'}</p>:null}
      </>:<p className="workspace-inspector-note">No approved hosted reader yet. Ask the deployment operator to configure one.</p>}
    </section>:null}
    <fieldset className="assist-settings-card assist-settings-policy"><legend>Offer AI for</legend>
      <p className="workspace-inspector-note">Only enabled readings can be offered. Each requires separate approval.</p>
      {providerFeatures.filter(feature=>feature==='image_reading'||feature==='ink_reading').map(renderFeature)}
      {capabilities.word_problem?renderFeature('word_problem'):null}
      <details className="assist-reader-details"><summary>Other AI capabilities</summary><div className="assist-reader-form">{providerFeatures.filter(feature=>feature==='word_problem'&&!capabilities.word_problem||feature==='practice_authoring').map(renderFeature)}</div></details>
    </fieldset>
    <details className="assist-settings-card">
      <summary>Connection details and privacy</summary>
      <div className="assist-settings-setup"><p><strong>Presenting the board:</strong> {privateSharingGuidance}</p><p>Drafts stay out of the classroom and saved board. Only separately confirmed public content can be shared.</p>{reader.kind?<dl className="assist-settings-facts"><div><dt>Selected reader</dt><dd>{reader.kind==='local'?localState?.model?.name:(reader.selectedHosted??reader.selectedServer)?.label}</dd></div><div><dt>Pinned revision</dt><dd>{reader.kind==='local'?localState?.model?.digest:(reader.selectedHosted??reader.selectedServer)?.revision}</dd></div></dl>:null}<ProviderDetails status={status}/><p>The older language declarations are separate from the approved reading profiles above.</p><p><strong>Local:</strong> an explicitly approved reader on your device. The dedicated companion is paired in this workspace; review its output.</p>
        <p><strong>Server-local:</strong> optional self-host only, never accesses a remote teacher’s localhost.</p><p><strong>Hosted:</strong> an approved HTTPS API, pinned model revision and network destination, and a server-only credential reference.</p>
        <p>Both require a verified adapter, exact data bounds, per-request consent, usage/cost limits, privacy review and benchmark results. No arbitrary URL, hosted API key or operator credential can be entered or retrieved by this teacher view. The local companion lists installed model identities only.</p>
      </div>
    </details>
    <p className="workspace-inspector-note">Preferences reset when you close this workspace.</p>
    <button type="button" className="workspace-inspector-action" onClick={()=>onChange(initialProviderPreferences())}>Reset workspace preferences</button>
  </section>
}
