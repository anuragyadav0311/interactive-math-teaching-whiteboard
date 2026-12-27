import type { Family,Tier } from './practiceClient.ts'

/** Local bibliography metadata only. No textbook prose, figures, exercises,
 * solutions, PDFs, embeddings, downloads, requests or provider prompt data.
 * Rights information verified against linked author/publisher pages; an
 * ingestion decision must separately bind an exact edition and permission. */
export type BranchId='algebra'|'calculus'|'linear-algebra'|'proofs'|'statistics'
export const mathBranches:Readonly<Record<BranchId,string>>={'algebra':'Algebra & functions','calculus':'Calculus','linear-algebra':'Linear algebra','proofs':'Proofs & discrete maths','statistics':'Probability & statistics'}
export type ReferenceBook={id:string;title:string;author:string;edition:string;license:string;rights:'permission_required'|'license_review'|'restricted'|'conflicting_notices';officialUrl:string;licenseUrl:string;verified:string}
export const referenceBooks:readonly ReferenceBook[]=[
  {id:'openstax-algebra-2e',title:'College Algebra',author:'Jay Abramson and contributors',edition:'2nd edition (2021; current online licensing notice)',license:'CC BY-NC-SA 4.0',rights:'permission_required',officialUrl:'https://openstax.org/books/college-algebra-2e/pages/1-introduction-to-prerequisites',licenseUrl:'https://openstax.org/books/college-algebra-2e/pages/preface',verified:'2026-12-27'},
  {id:'openstax-calculus-1',title:'Calculus, Volume 1',author:'Gilbert Strang, Edwin Herman and contributors',edition:'2016 volume; current online licensing notice',license:'CC BY-NC-SA 4.0',rights:'permission_required',officialUrl:'https://openstax.org/books/calculus-volume-1/pages/1-introduction',licenseUrl:'https://openstax.org/books/calculus-volume-1/pages/preface',verified:'2026-12-27'},
  {id:'openstax-calculus-2',title:'Calculus, Volume 2',author:'Gilbert Strang, Edwin Herman and contributors',edition:'2016 volume; current online licensing notice',license:'CC BY-NC-SA 4.0',rights:'permission_required',officialUrl:'https://openstax.org/books/calculus-volume-2/pages/1-introduction',licenseUrl:'https://openstax.org/books/calculus-volume-2/pages/preface',verified:'2026-12-27'},
  {id:'openstax-calculus-3',title:'Calculus, Volume 3',author:'Gilbert Strang, Edwin Herman and contributors',edition:'2016 volume; current online licensing notice',license:'CC BY-NC-SA 4.0',rights:'permission_required',officialUrl:'https://openstax.org/books/calculus-volume-3/pages/1-introduction',licenseUrl:'https://openstax.org/books/calculus-volume-3/pages/preface',verified:'2026-12-27'},
  {id:'active-calculus-2e',title:'Active Calculus Single Variable',author:'Matthew Boelkins',edition:'2nd edition (2025)',license:'CC BY-SA 4.0',rights:'license_review',officialUrl:'https://activecalculus.org/acs2e/',licenseUrl:'https://activecalculus.org/single/frontmatter-3.html',verified:'2026-12-27'},
  {id:'hefferon-linear-algebra',title:'Linear Algebra',author:'Jim Hefferon',edition:'Author-hosted online edition; exact revision not pinned',license:'CC BY-SA 3.0 US or GFDL (dual-licensed)',rights:'license_review',officialUrl:'https://hefferon.net/linearalgebra/',licenseUrl:'https://hefferon.net/source.html',verified:'2026-12-27'},
  {id:'hammack-book-of-proof',title:'Book of Proof',author:'Richard Hammack',edition:'3rd edition',license:'CC BY-NC-ND 4.0',rights:'restricted',officialUrl:'https://richardhammack.github.io/BookOfProof/',licenseUrl:'https://richardhammack.github.io/BookOfProof/',verified:'2026-12-27'},
  {id:'openstax-statistics-2e',title:'Introductory Statistics',author:'OpenStax authors',edition:'2nd edition; online and earlier PDF notices differ',license:'Current online CC BY-NC-SA 4.0; earlier PDF states CC BY 4.0',rights:'conflicting_notices',officialUrl:'https://openstax.org/books/introductory-statistics-2e/pages/1-introduction',licenseUrl:'https://openstax.org/books/introductory-statistics-2e/pages/preface',verified:'2026-12-27'},
]
export const rightsExplanation:Readonly<Record<ReferenceBook['rights'],string>>={
  permission_required:'Reference only. OpenStax requests written permission for generative-AI ingestion; noncommercial and share-alike terms also apply.',
  license_review:'Reference only. Attribution/share-alike and edition-specific rights review required before any content import.',
  restricted:'Reference only. Noncommercial, no-derivatives license; do not derive exercises from the text without permission.',
  conflicting_notices:'Reference only. Verify the exact revision and applicable license before any content import or adaptation.',
}

export type GenerationPlan={family:Family;tier:Tier}
export type CatalogueTopic={id:string;branch:BranchId;title:string;keywords:string;description:string;referenceIds:readonly string[];generator:GenerationPlan|null}
const algebra=['openstax-algebra-2e'] as const
const derivative=['active-calculus-2e','openstax-calculus-1'] as const
export const mathTopics:readonly CatalogueTopic[]=[
  {id:'linear-one-step',branch:'algebra',title:'One-step linear equations',keywords:'algebra linear solve integers basic beginner inverse equation',description:'One inverse step with integer values.',referenceIds:algebra,generator:{family:'linear',tier:'Easy'}},
  {id:'linear-both-sides',branch:'algebra',title:'Linear equations on both sides',keywords:'linear solve variables both sides simplify intermediate',description:'Collect a variable appearing on both sides, then solve.',referenceIds:algebra,generator:{family:'linear',tier:'Standard'}},
  {id:'linear-rational',branch:'algebra',title:'Linear equations with fractions',keywords:'rational coefficients fractions denominators linear challenge',description:'Work with noninteger rational coefficients on both sides.',referenceIds:algebra,generator:{family:'linear',tier:'Challenge'}},
  {id:'quadratic-factors',branch:'algebra',title:'Quadratics: integer factorisation',keywords:'quadratic roots factorization factors polynomial x^2 beginner',description:'Solve monic quadratics with two distinct integer roots.',referenceIds:algebra,generator:{family:'quadratic',tier:'Easy'}},
  {id:'quadratic-nonmonic',branch:'algebra',title:'Quadratics: nonmonic and repeated roots',keywords:'quadratic rational repeated roots discriminant nonmonic intermediate',description:'Handle a leading coefficient or repeated roots.',referenceIds:algebra,generator:{family:'quadratic',tier:'Standard'}},
  {id:'quadratic-discriminant',branch:'algebra',title:'Quadratics: discriminants and finite parameters',keywords:'quadratic discriminant parameter roots challenge classify',description:'Classify real roots; selected finite parameter cases are checked independently.',referenceIds:algebra,generator:{family:'quadratic',tier:'Challenge'}},
  {id:'algebra-functions',branch:'algebra',title:'Functions, inequalities and exponentials',keywords:'functions inequality rational exponential logarithm trigonometry',description:'Broader functions and inequalities need additional question and answer verification.',referenceIds:algebra,generator:null},
  {id:'derivative-power',branch:'calculus',title:'Derivatives: power rule',keywords:'calculus derivative differentiation polynomial monomial power rule',description:'Differentiate a single nonconstant monomial.',referenceIds:derivative,generator:{family:'derivative',tier:'Easy'}},
  {id:'derivative-polynomial',branch:'calculus',title:'Derivatives: polynomial combinations',keywords:'calculus derivative differentiation polynomial sum terms',description:'Combine power-rule results for two nonconstant polynomial terms.',referenceIds:derivative,generator:{family:'derivative',tier:'Standard'}},
  {id:'derivative-chain',branch:'calculus',title:'Derivatives: supported chain rule',keywords:'calculus derivative differentiation chain rule sine cosine exponential composite',description:'Differentiate sin, cos or exp of a supported polynomial.',referenceIds:derivative,generator:{family:'derivative',tier:'Challenge'}},
  {id:'critical-quadratic',branch:'calculus',title:'Critical points: quadratic extrema',keywords:'calculus stationary critical maxima minima local extrema quadratic derivative optimization',description:'Find and classify the single stationary point of a real quadratic.',referenceIds:derivative,generator:{family:'critical',tier:'Easy'}},
  {id:'critical-cubic',branch:'calculus',title:'Critical points: two cubic extrema',keywords:'calculus stationary critical maxima minima local extrema cubic derivative optimization',description:'Find both exact stationary points of a cubic and classify each.',referenceIds:derivative,generator:{family:'critical',tier:'Standard'}},
  {id:'critical-challenge',branch:'calculus',title:'Critical points: repeated, absent and irrational',keywords:'calculus stationary critical inflection cubic no roots irrational surd derivative',description:'Distinguish repeated stationary inflections, no real stationary point and irrational critical pairs.',referenceIds:derivative,generator:{family:'critical',tier:'Challenge'}},
  {id:'calculus-limits',branch:'calculus',title:'Limits and continuity',keywords:'limit continuity indeterminate calculus',description:'Dedicated exact-limit practice and independent verification are not implemented.',referenceIds:derivative,generator:null},
  {id:'integral-polynomial-easy',branch:'calculus',title:'Polynomial integrals: indefinite monomials',keywords:'calculus polynomial integration integrals antiderivative indefinite power rule',description:'Find an exact primitive of a single integer term, including the arbitrary constant.',referenceIds:derivative,generator:{family:'integral',tier:'Easy'}},
  {id:'integral-polynomial-standard',branch:'calculus',title:'Polynomial integrals: finite definite integrals',keywords:'calculus polynomial integration integrals fundamental theorem definite exact area',description:'Integrate a polynomial sum between ordered integer endpoints and verify exact substitution.',referenceIds:derivative,generator:{family:'integral',tier:'Standard'}},
  {id:'integral-polynomial-challenge',branch:'calculus',title:'Polynomial integrals: rational and signed bounds',keywords:'calculus polynomial integration integrals rational fractions reversed equal endpoints indefinite definite signed',description:'Use rational terms and finite rational endpoints; preserve orientation, include equal endpoints and indefinite cases.',referenceIds:derivative,generator:{family:'integral',tier:'Challenge'}},
  {id:'calculus-integrals',branch:'calculus',title:'Integrals and accumulation',keywords:'calculus integration integral antiderivative area volume',description:'General nonpolynomial, improper and accumulation/volume problems require further verification. Bounded polynomial integrals are available separately.',referenceIds:['active-calculus-2e','openstax-calculus-2'],generator:null},
  {id:'calculus-series',branch:'calculus',title:'Sequences, series and differential equations',keywords:'series sequences convergence taylor power differential equations',description:'Convergence, approximation, and differential-equation practice are reference topics only.',referenceIds:['openstax-calculus-2'],generator:null},
  {id:'calculus-multi',branch:'calculus',title:'Multivariable and vector calculus',keywords:'partial derivative gradient multiple integral vectors surface multivariable',description:'Multi-variable claims and domains need dedicated verification.',referenceIds:['openstax-calculus-3'],generator:null},
  {id:'linear-algebra-systems',branch:'linear-algebra',title:'Systems of equations: unique 2×2',keywords:'linear algebra matrix gaussian elimination linear systems two variables',description:'Solve a unique 2×2 integer system by exact elimination.',referenceIds:['hefferon-linear-algebra'],generator:{family:'system',tier:'Easy'}},
  {id:'linear-algebra-systems-3x3',branch:'linear-algebra',title:'Systems of equations: unique 3×3',keywords:'linear algebra matrix gaussian elimination linear systems three variables rational',description:'Solve a unique 3×3 system with a rational solution.',referenceIds:['hefferon-linear-algebra'],generator:{family:'system',tier:'Standard'}},
  {id:'linear-algebra-systems-rank',branch:'linear-algebra',title:'Systems of equations: rank and consistency',keywords:'linear algebra matrix gaussian elimination linear systems rank nullspace inconsistent underdetermined',description:'Classify unique, inconsistent or underdetermined exact 2×2 or 3×3 systems and give the complete solution.',referenceIds:['hefferon-linear-algebra'],generator:{family:'system',tier:'Challenge'}},
  {id:'linear-algebra-matrices',branch:'linear-algebra',title:'Matrix operations and inverse',keywords:'linear algebra matrices inverse determinant matrix multiplication',description:'Standalone matrix operations need their own exact verified task contracts; structured linear systems are available separately.',referenceIds:['hefferon-linear-algebra'],generator:null},
  {id:'linear-algebra-spaces',branch:'linear-algebra',title:'Vector spaces, determinants and eigenvalues',keywords:'vector space basis dimension determinant eigenvalue eigenvector linear transformation',description:'Reference only; no unchecked linear-algebra keys are generated.',referenceIds:['hefferon-linear-algebra'],generator:null},
  {id:'proof-logic',branch:'proofs',title:'Logic, sets and proof techniques',keywords:'logic proof sets theorem mathematical induction direct contradiction discrete',description:'Proof and logic questions require structured correctness review beyond algebra.',referenceIds:['hammack-book-of-proof'],generator:null},
  {id:'proof-counting',branch:'proofs',title:'Counting, relations and number theory',keywords:'counting combinatorics relations number theory integers congruence',description:'Reference only; a dedicated discrete-maths verifier is needed.',referenceIds:['hammack-book-of-proof','openstax-algebra-2e'],generator:null},
  {id:'statistics-probability',branch:'statistics',title:'Probability and distributions',keywords:'probability statistics binomial normal distribution random variable',description:'Probability and distribution practice need exact assumptions and independent checks.',referenceIds:['openstax-statistics-2e'],generator:null},
  {id:'statistics-inference',branch:'statistics',title:'Descriptive statistics and inference',keywords:'statistics mean variance regression sample inference hypothesis confidence',description:'Data tasks, formulas and statistical assumptions need dedicated verification.',referenceIds:['openstax-statistics-2e'],generator:null},
]
const normalize=(value:string)=>value.normalize('NFKC').toLowerCase().trim()
/** Local metadata retrieval only. No user search or source text leaves this component. */
export function findTopics(query:string,branch:BranchId|'all'='all'):readonly CatalogueTopic[]{
  const terms=normalize(query.slice(0,100)).split(/\s+/).filter(Boolean)
  return mathTopics.filter(topic=>{
    if(branch!=='all'&&topic.branch!==branch)return false
    const books=referencesFor([topic])
    const searchable=normalize([topic.title,topic.keywords,topic.description,mathBranches[topic.branch],...books.flatMap(book=>[book.title,book.author])].join(' '))
    return terms.every(term=>searchable.includes(term))
  })
}
export function referencesFor(topics:readonly CatalogueTopic[]):readonly ReferenceBook[]{
  const ids=new Set(topics.flatMap(topic=>topic.referenceIds))
  return referenceBooks.filter(book=>ids.has(book.id))
}
/** Fail closed: only the fifteen independently verified family/difficulty pairs can
 * configure the real practice request. No arbitrary source or book payload. */
export function generationPlan(topicId:string):GenerationPlan|null{
  const plan=mathTopics.find(topic=>topic.id===topicId)?.generator
  return plan?{...plan}:null
}
