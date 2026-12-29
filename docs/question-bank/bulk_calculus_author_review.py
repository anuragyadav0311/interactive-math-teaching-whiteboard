"""Review-only bounded source author integral-pair audit, no source activation."""
import hashlib,importlib.util, pathlib, json, re,sys,collections
import sympy as s
W=pathlib.Path(__file__).resolve().parents[2]; B=pathlib.Path(sys.argv[1]); OUT=pathlib.Path(sys.argv[2]); X=s.Symbol('x',real=True)
spec=importlib.util.spec_from_file_location('bulk',W/'docs/question-bank/bulk_stage.py');bulk=importlib.util.module_from_spec(spec);spec.loader.exec_module(bulk)
spec=importlib.util.spec_from_file_location('compiler',W/'docs/question-bank/compile.py');compiler=importlib.util.module_from_spec(spec);spec.loader.exec_module(compiler)
class Uncertified(ValueError):pass
def need(x,m):
 if not x:raise Uncertified(m)
FUN={'sin':s.sin,'cos':s.cos,'tan':s.tan,'cot':s.cot,'sec':s.sec,'csc':s.csc,'log':s.log,'exp':s.exp,'atan':s.atan}

def expand_tex(src):
 s0=re.sub(r'\s+','',src).replace('\\left','').replace('\\right','').replace('\\displaystyle','').replace('\\,','').replace('\\!','').replace('\\ ','').replace('\\cdot','*')
 def rec(t):
  out='';i=0
  while i<len(t):
   if t[i]=='\\':
    a=re.match(r'\\(frac|dfrac|tfrac|nicefrac|sqrt)\{',t[i:])
    if a:
     x,j=bulk.braced(t,i+a.end()-1);x=rec(x)
     if a.group(1)=='sqrt':out+='('+x+')^(1/2)';i=j;continue
     need(j<len(t) and t[j]=='{','missing fraction denominator');y,k=bulk.braced(t,j);out+='('+x+')/('+rec(y)+')';i=k;continue
    a=re.match(r'\\(arctan|sin|cos|tan|cot|sec|csc|ln|log|exp|pi)\b',t[i:]) or re.match(r'\\(arctan|sin|cos|tan|cot|sec|csc|ln|log|exp|pi)(?=[x^(0-9])',t[i:]);need(a is not None,'unsupported TeX command');out+=('log' if a.group(1)=='ln' else 'atan' if a.group(1)=='arctan' else a.group(1));i+=a.end();continue
   if t[i]=='{':
    x,j=bulk.braced(t,i);out+='('+rec(x)+')';i=j;continue
   need(t[i] not in '|_=[]&' and (t[i] in '0123456789xtez+-*/^().' or t[i].isalpha()),'unsupported domain/group syntax');out+=t[i];i+=1
  return out
 return rec(s0)

TOKEN=re.compile(r'\d+|logabs|atan|sin|cos|tan|cot|sec|csc|log|ln|exp|pi|[xezut]|[+\-*/^()]')
class Parser:
 def __init__(self,t):
  self.ts=TOKEN.findall(t);need(''.join(self.ts)==t and 0<len(self.ts)<=240,'unsupported token/variable');self.i=0
 def peek(self):return self.ts[self.i] if self.i<len(self.ts) else ''
 def take(self):v=self.peek();need(v,'unexpected end');self.i+=1;return v
 def parse(self):v=self.sum();need(not self.peek(),'unparsed remainder');return v
 def sum(self):
  a=self.term()
  while self.peek() in ('+','-'):
   op=self.take();a=(op,a,self.term())
  return a
 def term(self):
  a=self.unary()
  while self.peek() and self.peek() not in ('+','-',')'):
   op=self.take() if self.peek() in ('*','/') else '*';a=(op,a,self.unary())
  return a
 def unary(self):
  if self.peek() in ('+','-'):
   token=self.take();a=self.unary();return a if token=='+' else ('neg',a)
  return self.power()
 def power(self):
  a=self.atom()
  if self.peek()=='^':self.take();b=self.unary();return ('exp',b) if a==('e',) else ('pow',a,b)
  return a
 def atom(self):
  t=self.take()
  if t.isdigit():need(len(t)<=7,'number bound');return ('n',int(t))
  if t=='(':a=self.sum();need(self.take()==')','unbalanced calculation');return a
  if t=='x':return ('x',)
  if t in ('e','pi'):return (t,)
  if t in ('z','u','t'):raise Uncertified('unexpected source answer variable '+t)
  if t in FUN or t in ('ln','logabs'):
   f='log' if t=='ln' else t; exponent=None
   if self.peek()=='^':self.take();exponent=self.atom()
   need(self.peek()=='(','function argument must be grouped');a=self.atom();g=(f,a);return ('pow',g,exponent) if exponent else g
  raise Uncertified('unsupported atom '+t)

def expr_and_derivative(t):
 k=t[0]
 if k=='n':return s.Integer(t[1]),s.Integer(0)
 if k=='x':return X,s.Integer(1)
 if k=='e':return s.E,s.Integer(0)
 if k=='pi':return s.pi,s.Integer(0)
 a,da=expr_and_derivative(t[1])
 if k=='neg':return -a,-da
 if k=='logabs':return s.log(s.Abs(a)),da/a
 if k in FUN:
  v=FUN[k](a);f={'sin':s.cos(a),'cos':-s.sin(a),'tan':s.sec(a)**2,'cot':-s.csc(a)**2,'sec':s.sec(a)*s.tan(a),'csc':-s.csc(a)*s.cot(a),'log':1/a,'exp':s.exp(a),'atan':1/(1+a*a)}[k];return v,f*da
 b,db=expr_and_derivative(t[2]);
 if k=='+':return a+b,da+db
 if k=='-':return a-b,da-db
 if k=='*':return a*b,da*b+a*db
 if k=='/':need(b!=0,'literal zero denominator');return a/b,(da*b-a*db)/(b*b)
 if k=='pow':need(b.is_Rational and abs(b)<=64 and db==0,'bounded constant exponent only');return a**b,b*a**(b-1)*da
 raise Uncertified('unsupported operation')

def parse(t):
 ast=Parser(expand_tex(t)).parse();a,da=expr_and_derivative(ast);need(a.is_real is not False and not (a.free_symbols-{X}),'unexpected free symbols');return a,da

def integral(t):
 t=' '.join(t.split()).replace('\\displaystyle','').strip();m=re.fullmatch(r'\\int\s*(.*?)\s*(?:\\,\s*|\\\s*)?dx\s*',t);need(m is not None,'not explicit indefinite x integral');return m.group(1).rstrip('\\ ').replace('\\,','').strip()

def math_nodes(xml):
 root=bulk.parse_xml(xml);return [bulk.norm(''.join(e.itertext())) for e in root.iter() if (bulk.local_xml_name(e.tag) in ('m','me','mrow') or bulk.local_xml_name(e.tag)=='md' and not any(bulk.local_xml_name(k.tag)=='mrow' for k in e)) and '\\int' in ''.join(e.itertext())]

# Complete explicit authored integral groups selected; only evaluated algebraic
# answer subparts, not claims that the source's explanatory parts are accepted.
selection={'source/exercises/ez-5-3.xml':{'ordinal-11-9dd7ade2e365ffd4','ordinal-12-cab06da59f4b45db','ordinal-13-967f639bc5d83756'},'source/exercises/ez-5-4.xml':{'ordinal-14-ec831a0741cadd76','ordinal-15-14849e1b7d370c5b'},'source/exercises/ez-5-5.xml':{'ordinal-6-9c02229eaca696b6','ordinal-7-3761f877da633284'}}
doc=bulk.load_manifest();src=next(x for x in doc['sources'] if x['id']==bulk.ACTIVE_ID);files={f['path']:f for f in src['files']};topics={}
for path in files:
 if bulk.ACTIVE_SECTION.fullmatch(path):
  f=files[path];t=bulk.read_pinned(B,src['directory']+'/'+path,f['sha256'],f['bytes']);topics.update(bulk.active_topics({path:t}))
old=json.load(open(W/'docs/question-bank/reviewed-exercises.json')); old_funcs=[]
for q in old['questions']:
 if q['kind']=='antiderivative':
  m=compiler.Math(q['positive']);v=m.symbol(q['variables'][0]);old_funcs.append((q['id'],m.parse(q['expressions'][0]).subs(v,X)))
received=[];rejected=[];correction_reviews=[];counts=collections.Counter();new_funcs=[]
def explicit_trig_log_abs(f,answer):
 # Four exact author cases; the log|g| derivative theorem is valid on the
 # complete open source domain g real, differentiable, nonzero. We do not
 # accept arbitrary abs expressions or erase source poles.
 raw=re.sub(r'\s+','',answer).replace('\\left','').replace('\\right','')
 m=re.fullmatch(r'(-?)\\ln(?:\(\|(.+)\|\)|\|(.+)\|)',raw);need(m is not None,'unsupported absolute-log source form')
 sign=-1 if m.group(1) else 1;g,dg=parse(m.group(2) or m.group(3));d=sign*dg/g
 cases=[(s.tan(X),s.sec(X),1,'x != pi/2 + k*pi (k integer)','sec(x) is finite/nonzero whenever cos(x) != 0'),(s.cot(X),s.csc(X),-1,'x != k*pi (k integer)','csc(x) is finite/nonzero whenever sin(x) != 0'),(s.sec(X),s.sec(X)+s.tan(X),1,'x != pi/2 + k*pi (k integer)','(1+sin(x))/cos(x) cannot be zero where cos(x) != 0, since sin(x)=-1 implies cos(x)=0'),(s.csc(X),s.csc(X)+s.cot(X),-1,'x != k*pi (k integer)','(1+cos(x))/sin(x) cannot be zero where sin(x) != 0, since cos(x)=-1 implies sin(x)=0')]
 entry=next((c for c in cases if f==c[0] and s.simplify(g-c[1])==0 and sign==c[2]),None);need(entry is not None,'unapproved absolute-log domain identity')
 A=sign*s.log(s.Abs(g));formal=sign*s.log(g)
 need(s.trigsimp(s.simplify(d-f))==0 and s.trigsimp(s.simplify(s.diff(formal,X)-f))==0,'source absolute-log derivative mismatch')
 need(s.trigsimp(s.simplify(d+1-f))!=0 and s.trigsimp(s.simplify(s.diff(formal+X,X)-f))!=0,'wrong absolute-log derivative mutation')
 return A,entry[3],entry[4]
def explicit_rational_log_abs(f,answer):
 # Only the exact source's three partial-fraction exercise parts. All logs
 # have literal linear arguments and all zeros must match actual rational
 # denominator poles. Formal log derivative on nonzero real intervals equals
 # real log|g| derivative; do not silently choose one branch.
 raw=re.sub(r'\s+','',answer).replace('\\left','').replace('\\right','')
 args=[]
 def log_replace(m):
  arg=m.group(1);g,_=parse(arg);need(s.Poly(g,X).degree()==1,'only exact linear log argument');args.append(g);return 'logabs('+arg+')'
 rewritten=re.sub(r'\\ln\|([^|]+)\|',log_replace,raw);need(args and '|' not in rewritten,'unsupported rational log absolute form')
 A,d=parse(rewritten);den=s.denom(s.cancel(f));roots=s.solveset(den,X,domain=s.S.Reals);need(isinstance(roots,s.FiniteSet) and 1<=len(roots)<=4,'unreviewed rational poles')
 log_roots=s.FiniteSet(*(next(iter(s.solveset(g,X,domain=s.S.Reals))) for g in args));need(log_roots==roots,'author log zero/pole mismatch')
 domain=s.Complement(s.S.Reals,roots);need(s.calculus.util.continuous_domain(f,X,s.S.Reals)==domain and s.calculus.util.continuous_domain(A,X,s.S.Reals)==domain,'author real domains differ')
 formal=A.xreplace({s.log(s.Abs(g)):s.log(g) for g in args});need(s.simplify(d-f)==0 and s.simplify(s.diff(formal,X)-f)==0,'rational log absolute derivative mismatch')
 need(s.simplify(d+1-f)!=0 and s.simplify(s.diff(formal+X,X)-f)!=0,'wrong radical/log mutation accepted')
 return A,str(domain),'Every exact linear log argument zero matches the real rational denominator pole set '+str(roots)+'; no extra singularity.'
def exact_derivative(f,A,d):need(s.simplify(d-f)==0 and s.simplify(s.diff(A,X)-f)==0,'source authored antiderivative conflicts with independent derivative')
for path,ids in selection.items():
 f=files[path];data=bulk.read_pinned(B,src['directory']+'/'+path,f['sha256'],f['bytes']);rows,_=bulk.extract_active(path,data,topics);found={r['locator'] for r in rows if r['locator'] in ids};need(found==ids,'source list changed')
 for row in rows:
  if row['locator'] not in ids:continue
  prompts={};answers={};counts['authored_exercise_groups']+=1
  for n in math_nodes(row['prompt']):
   try:
    raw=integral(n);f,df=parse(raw);key=s.srepr(f);prompts.setdefault(key,(raw,f))
   except (Uncertified,ValueError,bulk.StageError) as e:rejected.append({'group':row['locator'],'prompt':n,'reason':str(e)})
  for n in math_nodes(row['author_answer']):
   if '=' not in n:continue
   l,r=n.split('=',1)
   try:
    raw=integral(l);f,_=parse(raw);ans=re.sub(r'\+\s*C\s*\.?\s*$','',r.strip());need(ans!=r.strip(),'missing explicit integration constant');answers[s.srepr(f)]=(ans,n)
   except (Uncertified,ValueError,bulk.StageError) as e:rejected.append({'group':row['locator'],'source_answer':n,'reason':str(e)})
  for i,(key,(raw,f)) in enumerate(prompts.items(),1):
   counts['recognized_distinct_integral_prompts']+=1
   try:
    need(key in answers,'no exact paired authored antiderivative');answer,source_answer=answers[key]
    if '|' in answer and row['locator'] in ('ordinal-11-9dd7ade2e365ffd4','ordinal-6-9c02229eaca696b6'):
     if row['locator']=='ordinal-11-9dd7ade2e365ffd4':A,domain,reason=explicit_trig_log_abs(f,answer);counts['explicit_log_abs_domain_checks']+=1
     else:A,domain,reason=explicit_rational_log_abs(f,answer);counts['explicit_rational_log_abs_domain_checks']+=1
     counts['wrong_key_controls_refused']+=1
     duplicate=next((id for id,g in old_funcs+new_funcs if s.simplify(g-f)==0),None);need(duplicate is None,'equivalent active/already certified source '+str(duplicate));ident=f'boelkins-active-5-{path.split("-")[-1].split(".")[0]}-{row["xml_ordinal"]}-{i}';new_funcs.append((ident,f));received.append({'id':ident,'origin':'Active Calculus Single Variable 2e, Matthew Boelkins (2025), exact official author source','rights':'CC BY-SA 4.0 International','source_url':src['original_url'],'source_commit':src['commit'],'source_path':path,'source_locator':row['locator'],'source_xml_ordinal':row['xml_ordinal'],'prompt_tex':raw,'author_answer_tex':answer,'exact_source_answer_math':source_answer,'normalized_integrand':str(f),'normalized_verified_author_key':str(A),'real_domain':domain,'verified_open_intervals':domain,'verification':"Exact real-domain log|g| derivative g'/g where g is differentiable and nonzero; separate formal symbolic log differentiation and exact identity agree. "+reason,'active':False});counts['verified_review_only']+=1;continue
    A,der=parse(answer)
    exact_derivative(f,A,der)
    bad,bd=parse(answer+'+x')
    try:exact_derivative(f,bad,bd);raise AssertionError('wrong antiderivative mutation accepted')
    except Uncertified:counts['wrong_key_controls_refused']+=1
    # Restrict new pass to globally smooth real functions, or explicit x != 0
    # in this source's x ln(x²) example. Radical/log abs domain work remains
    # separately staged instead of silently choosing one integration interval.
    fd=s.calculus.util.continuous_domain(f,X,s.S.Reals);ad=s.calculus.util.continuous_domain(A,X,s.S.Reals)
    real_domain=s.Intersection(fd,ad);allowed=(s.S.Reals,s.Union(s.Interval.open(-s.oo,0),s.Interval.open(0,s.oo)))
    if real_domain not in allowed:
     # Three exact author radical examples. Verify the differentiable open
     # real intervals explicitly, not all-real or a single arbitrary branch.
     radicals=[(X*s.sqrt(X-1),s.Interval(1,s.oo)),(X**2*s.sqrt(X-1),s.Interval(1,s.oo)),(X*s.sqrt(X**2-1),s.Union(s.Interval(-s.oo,-1),s.Interval(1,s.oo)))]
     expected=next((d for g,d in radicals if s.simplify(g-f)==0),None)
     need(expected is not None and real_domain==expected,'nontrivial real domain requires separate review')
     dd=s.Intersection(s.calculus.util.continuous_domain(der,X,s.S.Reals),s.calculus.util.continuous_domain(s.diff(A,X),X,s.S.Reals))
     need(real_domain.interior.is_subset(dd) is True,'radical derivative domain not proved');counts['explicit_radical_interval_checks']+=1
    verified_interval=real_domain.interior
    duplicate=next((id for id,g in old_funcs+new_funcs if s.simplify(g-f)==0),None);need(duplicate is None,'equivalent active or already certified source '+str(duplicate));ident=f'boelkins-active-5-{path.split("-")[-1].split(".")[0]}-{row["xml_ordinal"]}-{i}'
    new_funcs.append((ident,f));received.append({'id':ident,'origin':'Active Calculus Single Variable 2e, Matthew Boelkins (2025), exact official author source','rights':'CC BY-SA 4.0 International','source_url':src['original_url'],'source_commit':src['commit'],'source_path':path,'source_locator':row['locator'],'source_xml_ordinal':row['xml_ordinal'],'prompt_tex':raw,'author_answer_tex':answer,'exact_source_answer_math':source_answer,'normalized_integrand':str(f),'normalized_verified_author_key':str(A),'real_domain':str(real_domain),'verified_open_intervals':str(verified_interval),'verification':'Strict token parser, independent elementary symbolic derivative rules, separate SymPy diff and exact equality; authored answer independently checked. Evaluation subpart only, pedagogical method review remains before product activation.','active':False});counts['verified_review_only']+=1
   except (Uncertified,ValueError,NotImplementedError,bulk.StageError) as e:
    rejected.append({'group':row['locator'],'prompt':raw,'reason':str(e)});counts['unverified_or_duplicate']+=1
    if row['locator']=='ordinal-14-ec831a0741cadd76' and str(e)=='unexpected source answer variable z' and s.simplify(f-s.exp(2*X)*s.sin(s.exp(X)))==0:
     # Do not silently overwrite an author key with an unrelated variable.
     # Independent integration by parts after u=exp(x), ∫u sin(u)du,
     # gives the following corrected mathematical candidate; author-key
     # mismatch remains a review gate. Exact proof does not activate a record.
     candidate,cd=parse(r'\sin(e^x)-e^x\cos(e^x)');exact_derivative(f,candidate,cd)
     correction_reviews.append({'source_path':path,'source_locator':row['locator'],'original_integrand':str(f),'original_author_key':answers[key][0],'independently_derived_candidate':str(candidate),'reason':'Source key contains z where original integral variable and exponential substitution imply e^x; separate teacher/source correction review required','active':False})
out={'source':src['id'],'source_commit':src['commit'],'active_added':0,'pending_review':True,'counts':dict(counts),'verified_review_only':received,'source_key_correction_reviews':correction_reviews,'rejected':rejected};p=OUT;p.open('x').write(json.dumps(out,indent=2,sort_keys=True,ensure_ascii=False)+'\n');print(json.dumps({'counts':dict(counts),'verified':[{'id':r['id'],'integrand':r['normalized_integrand'],'key':r['normalized_verified_author_key']} for r in received],'rejections':rejected},indent=2,sort_keys=True))
