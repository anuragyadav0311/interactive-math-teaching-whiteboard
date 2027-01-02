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
const labels:Record<ProviderFeature,string>={
  word_problem:'Word problem interpretation',
  image_reading:'Image and equation recognition',
  ink_reading:'Handwriting recognition',
  practice_authoring:'Model-assisted question authoring',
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
        return <label key={feature} className="assist-settings-feature"><span>{labels[feature]}</span>
          <select aria-label={labels[feature]+' preference'} value={policy} onChange={e=>onChange(preferFeature(preferences,feature,e.target.value))}><option value="never">Do not offer</option><option value="ask">Ask each time (when connected)</option></select>
          <small className="assist-settings-unavailable">{availability}</small>
        </label>
  }
  const featureControls=<>
    <p className="workspace-inspector-note">Ask each time lets you approve individual requests.</p>
    {providerFeatures.filter(feature=>feature==='image_reading'||feature==='ink_reading').map(renderFeature)}
    {capabilities.word_problem?renderFeature('word_problem'):null}
    <details className="assist-reader-details"><summary>Other capabilities</summary><div className="assist-reader-form">{providerFeatures.filter(feature=>feature==='word_problem'&&!capabilities.word_problem||feature==='practice_authoring').map(renderFeature)}</div></details>
  </>
  return <section className="assist-settings" aria-label="AI settings">
    <div className="assist-settings-disconnected" role="status">
      <Icon name="info" size={16}/><div><strong>{reader.kind?reader.label:'No AI model connected'}</strong><p>{!reader.kind?'Built-in maths tools are ready.':!reader.anySupported?'No enabled reading matches this reader.':reader.anyOffered?'Approve each reading request before sending.':'No automatic reading offered under these preferences.'}</p></div>
    </div>
    <div className="assist-settings-card">
      <label>Reading mode<select aria-label="Reading mode (Preferred provider mode)" value={preferences.mode} onChange={e=>onChange(preferMode(preferences,e.target.value))}>
        <option value="disabled">Built-in tools only</option><option value="local">On this device</option><option value="same_host">On the InkPlot server</option><option value="hosted">Hosted reader</option><option value="operator">Use deployment preference</option>
      </select></label>
      {preferences.mode!=='disabled'&&preferences.mode!=='hosted'&&preferences.mode!=='same_host'&&!localEnabled?<p className="workspace-inspector-note" role="status" aria-label="Preferred provider availability">{explanation[selectedRoute(preferences,status)]}</p>:null}
    </div>
    {localEnabled?<LocalCompanionSettings state={localState} onChange={onLocalChange!} isCurrent={isCurrent!} semanticEnabled={capabilities.word_problem===true} visualEnabled={capabilities.image===true||capabilities.ink===true}/>:null}
    {preferences.mode==='same_host'?(sameHostEnabled?<SameHostSettings roomId={roomId!} state={sameHostState} onChange={onSameHostChange!} isCurrent={isCurrent!}/>:<section className="assist-settings-card"><h3>Server-local reader</h3><p className="workspace-inspector-note">{capabilities.same_host_readers?.some(p=>p.state==='unavailable')?'Shared reader accounting unavailable. Built-in maths remains available.':'Not configured. For remote InkPlot, choose Local on this device.'}</p></section>):null}
    {preferences.mode==='hosted'?<section className="assist-settings-card" aria-label="Approved hosted API reader">
      <h3>Hosted reader</h3>
      {hostedEnabled?<><label>Approved profile<select aria-label="Approved hosted profile" value={hostedSelected?hostedProfile?.id??'':''} onChange={e=>onHostedChange?.(capabilities.hosted_readers?.find(p=>p.id===e.target.value&&p.state==='configured')??null)}>
        <option value="">Choose an approved reader</option>{capabilities.hosted_readers!.map(p=><option value={p.id} key={p.id} disabled={p.state!=='configured'}>{p.label}{p.state==='unqualified'?' · Not qualified for spending':p.state==='unavailable'?' · Accounting unavailable':''}</option>)}</select></label>
        {!capabilities.hosted_readers!.some(p=>p.state==='configured')?<p role="status" className="workspace-inspector-note">{capabilities.hosted_readers!.some(p=>p.state==='unavailable')?'Hosted accounting is unavailable. Built-in tools remain available.':'Hosted reading is not qualified for approved spending limits. Built-in tools remain available.'}</p>:null}
        {hostedSelected?<p role="status" className="workspace-inspector-note">Configured · approved accounting limits; live connection not verified. {!reader.anySupported?'This profile does not support an enabled reading.':reader.anyOffered?'An enabled reading sends only the crop or question you approve.':'Automatic reading is disabled by your preferences.'}</p>:null}
      </>:<p className="workspace-inspector-note" role="status" aria-label="Preferred provider availability">{status?explanation[selectedRoute(preferences,status)]:'No approved hosted reader yet.'}</p>}
    </section>:null}
    {preferences.mode!=='disabled'?<fieldset className="assist-settings-card assist-settings-policy"><legend>Reading permissions</legend>{featureControls}</fieldset>:<details className="assist-settings-card"><summary>Reading permissions</summary><div className="assist-settings-setup">{featureControls}</div></details>}
    <details className="assist-settings-card">
      <summary>Connection details and privacy</summary>
      <div className="assist-settings-setup"><p><strong>Presenting the board:</strong> {privateSharingGuidance}</p><p>Drafts stay out of the classroom and saved board. Only separately confirmed public content can be shared.</p>{reader.kind?<dl className="assist-settings-facts"><div><dt>Selected reader</dt><dd>{reader.kind==='local'?localState?.model?.name:(reader.selectedHosted??reader.selectedServer)?.label}</dd></div><div><dt>Pinned revision</dt><dd>{reader.kind==='local'?localState?.model?.digest:(reader.selectedHosted??reader.selectedServer)?.revision}</dd></div></dl>:null}<ProviderDetails status={status}/><p>The older language declarations are separate from the approved reading profiles above.</p><p><strong>Local:</strong> an explicitly approved reader on your device. The dedicated companion is paired in this workspace; review its output.</p>
        <p><strong>Server-local:</strong> optional self-host only, never accesses a remote teacher’s localhost.</p><p><strong>Hosted:</strong> an approved HTTPS API, pinned model revision and network destination, and a server-only credential reference.</p>
        <p>Both require a verified adapter, exact data bounds, per-request consent, usage/cost limits, privacy review and benchmark results. No arbitrary URL, hosted API key or operator credential can be entered or retrieved by this teacher view. The local companion lists installed model identities only.</p>
        <button type="button" className="workspace-inspector-action" onClick={()=>onChange(initialProviderPreferences())}>Reset workspace preferences</button>
        <p>Preferences reset when you close this workspace.</p>
      </div>
    </details>
  </section>
}
