/** Private direct bank retrieval. No board or model request, browser storage
 * or teacher-supplied text crosses this adapter. */
import {ApiError,apiRequest} from '../services/api.ts'

/** Explicit refusal, stale revision or invalid pinned bank: retire every private
 * result/page instead of leaving old version content exportable. */
export const bankAccessInvalidated=(error:unknown):boolean=>error instanceof ApiError&&[401,403,404,409,503].includes(error.status)
import {getSessionGeneration,isSessionCurrent} from '../services/session.ts'
export const bankTiers=['Easy','Standard','Challenge'] as const
export type BankTier=typeof bankTiers[number]
export type BankBranch={id:string;title:string;count:number}
export type BankTopic={id:string;branch:string;title:string;description:string;counts:Record<BankTier,number>}
export type BankMatch={id:string;topic:string;expressions:string[]}
export type BankSource={title:string;author:string;edition:string;rights:string;url:string}
export type BankSourceSummary={id:string;count:number;branches:Record<string,number>;source:BankSource}
export type BankCatalogue={schema_version:1|2;revision:string;count:number;sources:number;branches:BankBranch[];topics:BankTopic[];matching:BankMatch[];source_summary?:BankSourceSummary[]}
export type BankRecord={id:string;question:string[];answer:string[];verification:string;review_note:string;locator:string;source:BankSource}
export type BankSelection={schema_version:1|2;revision:string;topic:string;tier:BankTier;requested:number;available:number;questions:BankRecord[]}

const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const txt=(v:unknown,max=512,allowEmpty=false):v is string=>typeof v==='string'&&(allowEmpty||v.length>0)&&v.length<=max&&!Array.from(v).some(c=>{const cp=c.codePointAt(0)!;return cp<32||cp>=127&&cp<=159||cp>=0x202a&&cp<=0x202e||cp>=0x2066&&cp<=0x2069})
const slug=(v:unknown):v is string=>typeof v==='string'&&v.length<=80&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v)
const rev=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const count=(v:unknown,min=0,max=3000):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max
const lines=(v:unknown,max=10):v is string[]=>Array.isArray(v)&&v.length>0&&v.length<=max&&v.every(t=>txt(t))
const unique=(ids:string[])=>new Set(ids).size===ids.length
const bad=()=>{throw new Error('Invalid or unavailable reviewed question bank.')}
const tiers=bankTiers as readonly string[]
const reviewedAuthorPdfs=new Set(['differential-equations-for-engineers','numerical-methods-for-engineers','matrix-algebra-for-engineers','vector-calculus-for-engineers'].map(name=>'https://www.math.hkust.edu.hk/~machas/'+name+'.pdf'))
const ccByRights='CC BY 3.0 Hong Kong; adapted question, independently prepared key; https://creativecommons.org/licenses/by/3.0/hk/'
const reviewedJohnsonPdf='https://www.ece.rice.edu/~dhj/courses/elec241/col10040.pdf'
const ccBy1Rights='CC BY 1.0 Generic; adapted question, independently prepared key; https://creativecommons.org/licenses/by/1.0/'
const reviewedShareAlikePdfs=new Set(['https://www.jirka.org/diffyqs/diffyqs.pdf','https://www.jirka.org/ca/ca.pdf'])
const ccBySaRights='CC BY-SA 4.0 International; adapted question and checked key licensed CC BY-SA 4.0; https://creativecommons.org/licenses/by-sa/4.0/'
// Only three exactly reviewed new editions and their applicable licenses.
// Do not allow an entire origin, another year/edition, or a mutable Git ref.
const ccBy4TranslatedRights='CC BY 4.0 International; translated question and independently checked key; https://creativecommons.org/licenses/by/4.0/'
const distinctReviewedEditions:readonly BankSource[]=[
  {title:'Discrete Mathematics: An Open Introduction',author:'Oscar Levin',edition:'Third edition (2019), exact dmoi3 edition',rights:ccBySaRights,url:'https://discrete.openmathbooks.org/dmoi3.html'},
  {title:'Active Calculus Multivariable',author:'Nicholas Long, Mitchel T. Keller, Steven Schlicker',edition:'Second edition, August 2026, published author HTML',rights:ccBySaRights,url:'https://activecalculus.org/multi2e/'},
  {title:'Continuous- and Discrete-Time Signals and Systems – A Tutorial Featuring Computational Examples',author:'Frank Schultz (main author), Robert Hauser, University of Rostock',edition:'Author release v0.6 (2025)',rights:ccBy4TranslatedRights,url:'https://github.com/spatialaudio/signals-and-systems-exercises/tree/d2d9357c6ebe1c0b9e7cb23498f7e219bdf9c42e'},
]
function safeSource(v:unknown):boolean {
  if(!exact(v,['title','author','edition','rights','url'])||!txt(v.title,180)||!txt(v.author,180)||!txt(v.edition,180)||!txt(v.rights,240)||!txt(v.url,300))return false
  try {const u=new URL(v.url);return !u.username&&!u.password&&!u.search&&!u.hash&&(distinctReviewedEditions.some(s=>s.url===u.href&&s.title===v.title&&s.author===v.author&&s.edition===v.edition&&s.rights===v.rights)||u.origin==='https://www.gutenberg.org'&&u.pathname.startsWith('/files/')||u.href==='https://onlinestatbook.com/2/index.html'||reviewedAuthorPdfs.has(u.href)&&v.rights===ccByRights&&v.author==='Jeffrey Robert Chasnov'||u.href===reviewedJohnsonPdf&&v.rights===ccBy1Rights&&v.title==='Fundamentals of Electrical Engineering I'&&v.author==='Don H. Johnson'&&v.edition==='Rice University / Connexions, 2016 author PDF'||reviewedShareAlikePdfs.has(u.href)&&v.rights===ccBySaRights&&v.author==='Jiří Lebl'||u.href==='https://activecalculus.org/single/'&&v.rights===ccBySaRights&&v.author==='Matthew Boelkins'&&v.title==='Active Calculus Single Variable'&&v.edition==='Second edition, 2025, pinned official author repository'||u.href==='https://upload.wikimedia.org/wikipedia/commons/2/2b/Choice_and_chance%3B_an_elementary_treatise_on_permutations%2C_combinations%2C_and_probability%2C_with_640_exercises_%28IA_cu31924002940280%29.pdf')}catch{return false}
}
export function decodeBankCatalogue(value:unknown):BankCatalogue{
  if(!(exact(value,['schema_version','revision','count','sources','branches','topics','matching'])||exact(value,['schema_version','revision','count','sources','branches','topics','matching','source_summary']))||value.schema_version!==1||!rev(value.revision)||!count(value.count,1)||!count(value.sources,1,100)||!Array.isArray(value.branches)||![5,6].includes(value.branches.length)||!Array.isArray(value.topics)||value.topics.length>120||!Array.isArray(value.matching)||value.matching.length!==value.count)return bad()
  const branches=value.branches
  if(branches.some(b=>!exact(b,['id','title','count'])||!slug(b.id)||!txt(b.title,100)||!count(b.count))||!unique(branches.map(b=>b.id))||branches.reduce((sum,b)=>sum+b.count,0)!==value.count)return bad()
  const expectedBranches=['calculus','algebra','linear-algebra','statistics','proofs',...(branches.length===6?['engineering']:[])]
  if(!expectedBranches.every(id=>branches.some(b=>b.id===id)))return bad()
  if(Object.hasOwn(value,'source_summary')){
    const sourceSummary=value.source_summary
    if(!Array.isArray(sourceSummary)||sourceSummary.length!==value.sources||sourceSummary.some(r=>{
      if(!exact(r,['id','count','branches','source'])||!slug(r.id)||!count(r.count,1)||!exact(r.branches,expectedBranches)||!safeSource(r.source))return true
      const byBranch=r.branches
      return expectedBranches.some(k=>!count(byBranch[k]))||expectedBranches.reduce((sum,k)=>sum+Number(byBranch[k]),0)!==r.count
    })||!unique(sourceSummary.map(r=>r.id))||sourceSummary.reduce((sum,r)=>sum+r.count,0)!==value.count||branches.some(b=>sourceSummary.reduce((sum,r)=>sum+Number(r.branches[b.id]),0)!==b.count))return bad()
  }else if(branches.length!==5)return bad()
  const topics=value.topics
  if(topics.some(t=>{
    if(!exact(t,['id','branch','title','description','counts'])||!slug(t.id)||!branches.some(b=>b.id===t.branch)||!txt(t.title,100)||!txt(t.description,240)||!exact(t.counts,['Easy','Standard','Challenge']))return true
    const counts=t.counts
    return bankTiers.some(k=>!count(counts[k]))
  })||!unique(topics.map(t=>t.id)))return bad()
  const matching=value.matching
  if(matching.some(m=>!exact(m,['id','topic','expressions'])||!slug(m.id)||!topics.some(t=>t.id===m.topic)||!lines(m.expressions,4))||!unique(matching.map(m=>m.id)))return bad()
  const sum=topics.reduce((s,t)=>s+bankTiers.reduce((n,k)=>n+t.counts[k],0),0)
  if(sum!==value.count||topics.some(t=>matching.filter(m=>m.topic===t.id).length!==bankTiers.reduce((n,k)=>n+t.counts[k],0)))return bad()
  return value as unknown as BankCatalogue
}
export function decodeBankSelection(value:unknown,query:{revision:string;topic:string;tier:BankTier;count:number;exclude_ids:string[]},catalogue:BankCatalogue):BankSelection{
  if(!exact(value,['schema_version','revision','topic','tier','requested','available','questions'])||value.schema_version!==1||value.revision!==query.revision||value.topic!==query.topic||value.tier!==query.tier||value.requested!==query.count||!count(value.available)||!Array.isArray(value.questions)||value.questions.length!==Math.min(value.available,query.count))return bad()
  if(value.questions.some(q=>!exact(q,['id','question','answer','verification','review_note','locator','source'])||!slug(q.id)||query.exclude_ids.includes(q.id)||!catalogue.matching.some(m=>m.id===q.id&&m.topic===query.topic)||!lines(q.question,12)||!lines(q.answer)||!txt(q.verification)||!txt(q.review_note,512,true)||!txt(q.locator,180)||!safeSource(q.source))||!unique(value.questions.map(q=>q.id)))return bad()
  const topic=catalogue.topics.find(t=>t.id===query.topic)
  if(!topic||value.available>topic.counts[query.tier])return bad()
  return value as unknown as BankSelection
}
function path(room:string){
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(room))return bad()
  return '/rooms/'+encodeURIComponent(room)+'/assistance/v1/question-bank'
}
type IndexedMetadata={schema_version:2;revision:string;count:number;sources:number;topics:number;branches:BankBranch[];page_limits:{topics:number;sources:number;matching:number}}
type IndexedPageKind='topics'|'sources'|'matching'
const expectedBranches=['calculus','algebra','linear-algebra','statistics','proofs','engineering']
const indexedCount=(v:unknown,min=0,max=100000):v is number=>count(v,min,max)
export function decodeIndexedMetadata(value:unknown):IndexedMetadata{
  if(!exact(value,['schema_version','revision','count','sources','topics','branches','page_limits'])||value.schema_version!==2||!rev(value.revision)||!indexedCount(value.count,1)||!count(value.sources,1,1000)||!count(value.topics,1,2000)||!Array.isArray(value.branches)||value.branches.length!==6||!exact(value.page_limits,['topics','sources','matching'])||value.page_limits.topics!==100||value.page_limits.sources!==100||value.page_limits.matching!==128)return bad()
  const branches=value.branches
  if(branches.some(b=>!exact(b,['id','title','count'])||!slug(b.id)||!txt(b.title,100)||!indexedCount(b.count))||!unique(branches.map(b=>b.id))||!expectedBranches.every(id=>branches.some(b=>b.id===id))||branches.reduce((n,b)=>n+b.count,0)!==value.count)return bad()
  return value as unknown as IndexedMetadata
}
const validIndexedTopic=(t:unknown):t is BankTopic=>{
  if(!exact(t,['id','branch','title','description','counts'])||!slug(t.id)||typeof t.branch!=='string'||!expectedBranches.includes(t.branch)||!txt(t.title,100)||!txt(t.description,240)||!exact(t.counts,['Easy','Standard','Challenge']))return false
  const counts=t.counts;return bankTiers.every(k=>indexedCount(counts[k]))
}
const validIndexedSource=(r:unknown):r is BankSourceSummary=>{
  if(!exact(r,['id','count','branches','source'])||!slug(r.id)||!indexedCount(r.count,1)||!exact(r.branches,expectedBranches)||!safeSource(r.source))return false
  const by=r.branches;return expectedBranches.every(k=>indexedCount(by[k]))&&expectedBranches.reduce((n,k)=>n+Number(by[k]),0)===r.count
}
const validIndexedMatch=(r:unknown,topics:ReadonlySet<string>):r is BankMatch=>exact(r,['id','topic','expressions'])&&slug(r.id)&&slug(r.topic)&&topics.has(r.topic)&&lines(r.expressions,4)
type Paged<T>={rows:T[];next:string|null}
export function decodeIndexedPage<T extends {id:string}>(value:unknown,kind:IndexedPageKind,revision:string,after:string,limit:number,valid:(v:unknown)=>v is T):Paged<T>{
  if(!exact(value,['schema_version','revision',kind,'next'])||value.schema_version!==2||value.revision!==revision||!Array.isArray(value[kind]))return bad()
  const rows=value[kind] as unknown[]
  if(rows.length>limit||!rows.every(valid))return bad()
  let previous=after
  for(const row of rows){if(row.id<=previous)return bad();previous=row.id}
  const next=value.next
  if(next!==null&&(!slug(next)||rows.length!==limit||next!==previous||next<=after))return bad()
  return {rows,next}
}
async function indexedFetch<T>(room:string,suffix:string,decode:(v:unknown)=>T,signal?:AbortSignal){
  const gen=getSessionGeneration(),value=await apiRequest<unknown>(path(room)+'/v2'+suffix,{cache:'no-store',signal})
  if(!isSessionCurrent(gen)||signal?.aborted)return bad()
  return decode(value)
}
async function scanPages<T extends {id:string}>(room:string,kind:IndexedPageKind,revision:string,total:number,limit:number,valid:(v:unknown)=>v is T,consume:(rows:T[],seen:number)=>void,signal?:AbortSignal){
  let after='',seen=0
  const gen=getSessionGeneration()
  // Monotonic validated cursor + exact total; neither a skipped nor repeated
  // page can silently produce partial local matching or catalogue coverage.
  for(let calls=0;calls<=Math.ceil(total/limit);calls++){
    if(!isSessionCurrent(gen)||signal?.aborted)return bad()
    const query=new URLSearchParams({revision,limit:String(limit),...(after?{after}:{})})
    const page=await indexedFetch(room,'/'+kind+'?'+query,v=>decodeIndexedPage(v,kind,revision,after,limit,valid),signal)
    if(!isSessionCurrent(gen)||signal?.aborted)return bad()
    seen+=page.rows.length
    if(seen>total)return bad()
    consume(page.rows,seen)
    if(page.next===null){if(seen!==total)return bad();return}
    if(seen>=total)return bad()
    after=page.next
  }
  return bad()
}
export async function questionBankCatalogue(room:string,signal?:AbortSignal,indexed=false):Promise<BankCatalogue>{
  if(!indexed){
    const gen=getSessionGeneration(),value=await apiRequest<unknown>(path(room),{cache:'no-store',signal})
    if(!isSessionCurrent(gen))return bad()
    return decodeBankCatalogue(value)
  }
  const gen=getSessionGeneration(),meta=await indexedFetch(room,'',decodeIndexedMetadata,signal),topics:BankTopic[]=[]
  if(!isSessionCurrent(gen)||signal?.aborted)return bad()
  await scanPages(room,'topics',meta.revision,meta.topics,meta.page_limits.topics,validIndexedTopic,rows=>topics.push(...rows),signal)
  const byBranch=new Map<string,number>()
  for(const t of topics)byBranch.set(t.branch,(byBranch.get(t.branch)??0)+bankTiers.reduce((n,k)=>n+t.counts[k],0))
  if(meta.branches.some(b=>(byBranch.get(b.id)??0)!==b.count))return bad()
  return {schema_version:2,revision:meta.revision,count:meta.count,sources:meta.sources,branches:meta.branches,topics,matching:[]}
}
export async function indexedSourceSummary(room:string,catalogue:BankCatalogue,signal?:AbortSignal){
  if(catalogue.schema_version!==2)return bad()
  const sources:BankSourceSummary[]=[]
  await scanPages(room,'sources',catalogue.revision,catalogue.sources,100,validIndexedSource,rows=>sources.push(...rows),signal)
  if(sources.reduce((n,r)=>n+r.count,0)!==catalogue.count||catalogue.branches.some(b=>sources.reduce((n,r)=>n+r.branches[b.id],0)!==b.count))return bad()
  return sources
}
export async function questionBankCurrentRevision(room:string,indexed:boolean,signal?:AbortSignal){
  return indexed?(await indexedFetch(room,'',decodeIndexedMetadata,signal)).revision:(await questionBankCatalogue(room,signal)).revision
}
export function decodeIndexedSelection(value:unknown,query:{revision:string;topic:string;tier:BankTier;count:number;exclude_ids:string[]},catalogue:BankCatalogue):BankSelection{
  if(!exact(value,['schema_version','revision','topic','tier','requested','available','questions'])||value.schema_version!==2||value.revision!==query.revision||value.topic!==query.topic||value.tier!==query.tier||value.requested!==query.count||!indexedCount(value.available)||!Array.isArray(value.questions)||value.questions.length!==Math.min(value.available,query.count))return bad()
  const topic=catalogue.topics.find(t=>t.id===query.topic)
  if(!topic||value.available>topic.counts[query.tier])return bad()
  const records:BankRecord[]=[]
  for(const q of value.questions){
    if(!exact(q,['id','question','answer','verification','review_note','locator','source','topic','tier'])||!slug(q.id)||q.topic!==query.topic||q.tier!==query.tier||query.exclude_ids.includes(q.id)||!lines(q.question,12)||!lines(q.answer)||!txt(q.verification)||!txt(q.review_note,512,true)||!txt(q.locator,180)||!safeSource(q.source))return bad()
    const record=q as unknown as BankRecord&{topic:string;tier:BankTier}
    if(catalogue.source_summary&&!catalogue.source_summary.some(s=>Object.keys(s.source).every(k=>s.source[k as keyof BankSource]===record.source[k as keyof BankSource])))return bad()
    const {id,question,answer,verification,review_note,locator,source}=record
    records.push({id,question,answer,verification,review_note,locator,source})
  }
  if(!unique(records.map(q=>q.id)))return bad()
  return {schema_version:2,revision:query.revision,topic:query.topic,tier:query.tier,requested:query.count,available:value.available,questions:records}
}
function bankQuery(catalogue:BankCatalogue,topic:string,tier:BankTier,n:number,excluded:readonly string[]){
  const indexed=catalogue.schema_version===2
  if(!count(n,1,10)||!tiers.includes(tier)||!catalogue.topics.some(t=>t.id===topic)||excluded.length>256||!unique([...excluded])||excluded.some(id=>!slug(id)||!indexed&&!catalogue.matching.some(q=>q.id===id)))return bad()
  return {schema_version:catalogue.schema_version,revision:catalogue.revision,topic,tier,count:n,exclude_ids:[...excluded]}
}
export async function availableBank(room:string,catalogue:BankCatalogue,topic:string,tier:BankTier,n:number,excluded:readonly string[],signal?:AbortSignal){
  const query=bankQuery(catalogue,topic,tier,n,excluded),gen=getSessionGeneration()
  const value=await apiRequest<unknown>(path(room)+(query.schema_version===2?'/v2':'')+'/availability',{method:'POST',body:JSON.stringify(query),cache:'no-store',signal})
  const limit=catalogue.topics.find(t=>t.id===topic)?.counts[tier]
  if(!isSessionCurrent(gen)||signal?.aborted||!exact(value,['schema_version','revision','topic','tier','available'])||value.schema_version!==query.schema_version||value.revision!==query.revision||value.topic!==topic||value.tier!==tier||limit===undefined||!indexedCount(value.available,0,limit))return bad()
  return value.available
}
export async function retrieveBank(room:string,catalogue:BankCatalogue,topic:string,tier:BankTier,n:number,excluded:readonly string[],signal?:AbortSignal){
  const indexed=catalogue.schema_version===2
  const gen=getSessionGeneration()
  const query=bankQuery(catalogue,topic,tier,n,excluded)
  const value=await apiRequest<unknown>(path(room)+(indexed?'/v2':''),{method:'POST',body:JSON.stringify(query),cache:'no-store',signal})
  if(!isSessionCurrent(gen))return bad()
  return indexed?decodeIndexedSelection(value,query,catalogue):decodeBankSelection(value,query,catalogue)
}

/** Optional literal teacher-excerpt matching only. Words remain in this tab.
 * A short scalar RHS is never an exclusion. This is not OCR or semantic similarity. */
const normalize=(s:string)=>s.normalize('NFKC').replace(/[−–]/g,'-').replace(/[×·]/g,'*').replace(/\*\*/g,'^').replace(/\s+/g,'')
const topicKeywords:Readonly<Record<string,readonly string[]>>={
  'eng-numerical-ode':['euler method','heun method','runge-kutta','rk4','numerical ode'],'eng-boundary-eigen':['spatial eigenvalue','boundary eigenvalue','dirichlet','neumann','periodic boundary'],'eng-optimization':['least squares','least-squares','normal equations','pipe flow','optimization'],
  'eng-ode-general':['homogeneous ode','fundamental solution','wronskian'],'eng-complex-cr':['cauchy-riemann','complex differentiability','holomorphic'],'eng-complex-laurent':['laurent series','annulus of convergence'],'eng-complex-residues':['residue theorem','contour integration'],'eng-first-order':['separable ode','first-order differential equation','integrating factor'],'eng-characteristic':['characteristic equation','characteristic root'],'eng-second-order':['second-order differential equation','initial value problem','particular solution'],'eng-laplace':['laplace transform','inverse laplace'],'eng-fourier':['fourier series','square wave'],'eng-pde':['partial differential equation','diffusion equation','heat equation'],'eng-vector-calculus':['gradient','divergence','curl','laplacian'],'eng-matrix-operations':['matrix inverse','matrix multiplication','lu decomposition'],'eng-eigen':['eigenvalue','eigenvector'],'eng-root-finding':['bisection','newton method','secant method'],'eng-interpolation':['interpolation','gauss-legendre','quadrature'],
  'bulk-linear-system-solutions':['inconsistent system','affine solution','linear system'],'bulk-linear-inverse-systems':['inverse matrix method'],'bulk-linear-basis-span':['basis','spanning subset'],'bulk-linear-nullspace':['nullspace','rank-nullity'],'bulk-linear-gram-schmidt':['gram-schmidt','orthogonal basis'],
  'bulk-calculus-trig-integrals':['trigonometric integral'],'bulk-calculus-radical-integrals':['radical integral','substitution'],'bulk-calculus-combined-integrals':['integration by parts','substitution'],'bulk-calculus-rational-integrals':['partial fractions','rational integral'],
  'powers':['power rule','fractional powers'], 'polynomial-derivatives':['polynomial derivative','differentiating polynomials'],
  'products-quotients':['product rule','quotient rule'], 'chain-rule':['chain rule'],
  'higher-derivatives':['second derivative','higher derivative'], 'trig-derivatives':['trigonometric derivative','logarithmic derivative'],
  'partial-derivatives':['partial derivative'], 'indefinite-integrals':['indefinite integral','antiderivative'],
  'integration-methods':['integration by parts','integration by substitution','partial fractions'],
  'trig-integrals':['trigonometric integral'], 'exponential-log-integrals':['exponential integral','logarithmic integral'],
  'continuity-nature':['removable discontinuity','infinite discontinuity','continuity'],'implicit-derivatives':['implicit differentiation','implicit derivative'],'telescoping-series':['telescoping series'], 'finite-limits':['finite limit','indeterminate form','two-sided limit'],'infinite-limits':['limit at infinity'],
  'area-mean':['area under the curve','area between curves','mean ordinate','definite integral'],
  'improper-integrals':['improper integral'],'volume-revolution':['volume of revolution','disk method'],
  'geometric-series':['geometric series'],'stationary-points':['stationary point','local extrema','local maximum','local minimum'],
  'quadratic-equations':['quadratic equation'],'rational-equations':['rational equation'],
  'collect-terms':['collect like terms','collecting like terms'],'projection-trig':['trigonometric projection','projection angle'],
  'linear-systems':['simultaneous equations','linear system'],'linear-systems-fractions':['fractional linear system'],
  'solid-volume':['prism volume','solid geometry','pyramid volume'],
  'determinants':['determinant','vandermonde determinant'],'linear-systems-three':['three-variable system','cramer rule'],
  'statistics-centers':['central tendency','mean and median','geometric mean'],'statistics-transform':['variance transformation','standard deviation transformation'],
  'statistics-covariance':['covariance','pearson correlation'],'statistics-normal':['normal distribution','z-score','normal approximation'],
  'statistics-confidence':['confidence interval'],'statistics-regression':['linear regression','regression line'],
  'letter-probability':['finite sample space','letter probability'],'position-probability':['position probability','adjacent positions'],
  'binomial-probability':['binomial distribution','bernoulli trial'],'multinomial-probability':['multinomial distribution'],
  'discrete-linear-recurrences':['recurrence relation','recurrence equations','characteristic roots','repeated root'],
  'discrete-generating-functions':['generating function','generating functions','formal power series'],
  'discrete-divisibility-proofs':['divisibility proof','congruence proof'],
  'discrete-modular-arithmetic':['modular arithmetic','modular exponentiation','residue class','modulo'],
  'discrete-diophantine-equations':['diophantine','integer equation'],
  'calculus-triple-integrals':['triple integral','iterated integral','cylindrical coordinates','spherical coordinates'],
  'calculus-volume-centroid':['solid centroid','center of mass','volume integral'],
  'calculus-change-variables':['jacobian','change of variables','multiple integral'],
  'calculus-lagrange-optimization':['lagrange multiplier','constrained optimization','cobb-douglas'],
  'eng-z-transform-causal':['z-transform','z transform','region of convergence','pole-zero diagram'],
  'eng-z-transfer-response':['z-domain','z domain','unit step response','impulse response','transfer function'],
  'number-divisibility':['greatest common divisor','least common multiple','euclidean algorithm'],
  'combinatorial-counting':['permutations and combinations','combinatorial counting'],'combinatorial-parity':['parity','odd sum','even sum']
}
const hasTopicWords=(plain:string,phrase:string)=>plain.includes(phrase.toLowerCase())
export function matchLocalExcerpt(catalogue:BankCatalogue,source:string):{ids:string[];topics:string[]} {
  const input=source.slice(0,16000),plain=input.toLowerCase()
  // One complete formula per line (or semicolon-separated). No substring
  // matching: a different coefficient, exponent or surrounding expression
  // must not be excluded just because it contains a reviewed expression.
  const chunks=new Set(input.split(/[;\n]/).flatMap(line=>[normalize(line),normalize(line.replace(/^\s*(?:differentiate|solve|integrate|simplify|example)\s*[:.-]?\s*/i,''))]).filter(Boolean))
  const ids=catalogue.matching.filter(row=>{
    const e=row.expressions
    const topic=catalogue.topics.find(t=>t.id===row.topic)
    const pairs=topic?.id==='quadratic-equations'||topic?.id==='rational-equations'?e.length===2?[e.join('=')]:[]:
      topic?.id==='linear-systems'||topic?.id==='linear-systems-fractions'?e.length===4?[e[0]+'='+e[1],e[2]+'='+e[3]]:[]:e
    const found=(formula:string)=>{
      const q=normalize(formula)
      return q.length>=3&&/[A-Za-z]/.test(q)&&chunks.has(q)
    }
    return pairs.length>0&&pairs.every(found)
  }).map(row=>row.id)
  const topics=catalogue.topics.filter(t=>hasTopicWords(plain,t.title)||topicKeywords[t.id]?.some(keyword=>hasTopicWords(plain,keyword))||catalogue.matching.some(r=>r.topic===t.id&&ids.includes(r.id))).map(t=>t.id)
  return {ids,topics}
}

/** Fetch only bounded answer-free rows when the teacher explicitly opts into
 * matching. The teacher's source text never enters a request; only revision
 * and cursor do. An aborted or failed scan produces no partial exclusions. */
export async function matchIndexedLocalExcerpt(room:string,catalogue:BankCatalogue,source:string,signal?:AbortSignal,onProgress?:(seen:number,total:number)=>void){
  if(catalogue.schema_version!==2)return bad()
  const topics=new Set(catalogue.topics.map(t=>t.id)),ids=new Set<string>(),suggested=new Set<string>()
  const valid=(v:unknown):v is BankMatch=>validIndexedMatch(v,topics)
  await scanPages(room,'matching',catalogue.revision,catalogue.count,128,valid,(rows,seen)=>{
    const matches=matchLocalExcerpt({...catalogue,matching:rows},source)
    for(const id of matches.ids)ids.add(id)
    for(const topic of matches.topics)suggested.add(topic)
    onProgress?.(seen,catalogue.count)
  },signal)
  return {ids:[...ids],topics:catalogue.topics.filter(t=>suggested.has(t.id)).map(t=>t.id)}
}
