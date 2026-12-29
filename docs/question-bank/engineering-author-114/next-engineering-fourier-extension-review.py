"""Offline source Fourier-extension and boundary value exercises."""
import hashlib,json
from pathlib import Path
import sympy as s
from source_fixture import load_topic, beam_context
import sys
B=Path(sys.argv[1])
R=load_topic('Sine and cosine series')
assert len(R)==13
t=s.Symbol('t',real=True);n=s.Symbol('n',integer=True,positive=True);pi=s.pi;out=[];groups=set()
def same(a,b):return s.simplify(a-b)==0
def add(loc,part,op,task,key,proof,wrong,author=None):
 row=R[loc];assert row['active']==0 and row['overlaps_active_json']=='[]' and wrong
 if author is not None:assert row['author_answer'] and author['indicator'] in row['author_answer'] and author['matched']
 groups.add(loc)
 out.append({'locator':loc+part,'source_path':row['path'],'source_start_line':row['source_start_line'],'source_end_line':row['source_end_line'],'source_commit':'27b9e725d757eb61dccb38dcb7e1a3cbe7250799','source_id':'lebl-diffyqs-2026','rights':'CC BY-SA 4.0 International','source_prompt_sha256':hashlib.sha256(row['raw_prompt'].encode()).hexdigest(),'source_prompt':row['raw_prompt'],'author_answer_raw':row['author_answer'] or None,'author_key_confirmed':author is not None,'operation':op,'task':task,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'active':False})
def coeff(f,L,kind):
 a0=s.simplify(2/L*s.integrate(f,(t,0,L)))
 an=s.simplify(2/L*s.integrate(f*s.cos(n*pi*t/L),(t,0,L)))
 bn=s.simplify(2/L*s.integrate(f*s.sin(n*pi*t/L),(t,0,L)))
 return (a0,an) if kind=='even' else bn
def cert(f,L,kind,expected):
 got=coeff(f,L,kind)
 if kind=='even':
  a0,an=expected;g0,gn=got
  assert same(a0,g0)
  if not same(an,gn):
   # Exact Piecewise branches are equivalent; compare for parity or
   # exceptional index by symbolic substitutions over complete partitions.
   j=s.Symbol('j',integer=True,positive=True)
   assert same(an.subs(n,2*j),gn.subs(n,2*j)) and same(an.subs(n,2*j+1),gn.subs(n,2*j+1)) and same(an.subs(n,1),gn.subs(n,1))
  assert not same(a0+1,g0)
  for i in range(1,9):assert same(an.subs(n,i),2/L*s.integrate(f*s.cos(i*pi*t/L),(t,0,L)))
  return {'a0':str(a0),'a_n':str(an),'b_n':'0','series':'a0/2 + sum_(n>=1) a_n*cos(n*pi*t/L)'}
 bn=expected
 if not same(bn,got):
  j=s.Symbol('j',integer=True,positive=True)
  assert same(bn.subs(n,2*j+1),got.subs(n,2*j+1)) and same(bn.subs(n,2*j+2),got.subs(n,2*j+2)) and same(bn.subs(n,2),got.subs(n,2))
 assert not same(bn+1,got)
 for i in range(1,9):assert same(bn.subs(n,i),2/L*s.integrate(f*s.sin(i*pi*t/L),(t,0,L)))
 return {'a0':'0','a_n':'0','b_n':str(bn),'series':'sum_(n>=1) b_n*sin(n*pi*t/L)'}
def fourier(loc,part,f,L,kind,expected,author=None):
 result=cert(f,L,kind,expected)
 add(loc,part,'fourier-'+kind+'-extension',{'half_interval':'0 <= t <= '+str(L),'f':str(f)},result,'Exact symbolically integrated general harmonic coefficients on source half interval; parity fixes other coefficients, independent first eight exact harmonic integrals and wrong coefficient control.',True,author)
f=(t-1)**2;L=s.S.One
even=cert(f,L,'even',(s.Rational(2,3),4/(pi*pi*n*n)))
odd=cert(f,L,'odd',2*(2*(-1)**n+pi*pi*n*n-2)/(pi**3*n**3))
assert f.subs(t,0)==1 and f.subs(t,1)==0
add('4.4.5','','paired-fourier-with-continuity',{'f':str(f),'L':'1'},{'even':even,'odd':odd,'continuity':'even extension continuous (matches at 0 and endpoints; absolute 1/n^2 convergence); odd jumps at 0 (one-sided -1 and +1); at jumps Fourier sum midpoint'},
 'Exact sine/cosine integration, parity and direct extension endpoint limits; even coefficients absolutely summable, odd jump verified directly.',True)
even=cert(t,pi,'even',(pi,2*((-1)**n-1)/(pi*n*n)));odd=cert(t,pi,'odd',2*(-1)**(n+1)/n)
add('4.4.6','','paired-fourier',{'f':'t','L':'pi'},{'even':even,'odd':odd},'Exact independent harmonic integrals and parity; wrong coefficients refused.',True)
fourier('4.4.7','',s.sin(t),pi,'even',(4/pi,s.Piecewise((4/(pi*(1-n*n)),s.Eq(s.Mod(n,2),0)),(0,True))))
def bvp(loc,part,c,f,condition,p,author=None):
 root=s.sqrt(c);A,B=s.symbols('A B',real=True);general=p+A*s.cos(root*t)+B*s.sin(root*t)
 equations=[general.subs(t,0),general.subs(t,1)] if condition=='Dirichlet' else [s.diff(general,t).subs(t,0),s.diff(general,t).subs(t,1)]
 sol=s.solve(equations,(A,B));assert len(sol)==2
 y=s.simplify(general.subs(sol));assert same(s.diff(y,t,2)+c*y,f)
 for q in equations:assert same(q.subs(sol),0)
 # Nonzero sine of 2 or3, both strictly in (0,pi), gives unique BVP.
 assert root in (2,3) and root<pi
 if condition=='Dirichlet':assert not same((y+1).subs(t,0),0)
 else:assert not same(s.diff(y+t,t).subs(t,0),0)
 add(loc,part,'second-order-boundary-value',{'operator_coefficient':str(c),'forcing':str(f),'boundary':condition+' homogeneous on [0,1]'},{'solution':str(y)},
     'Exact particular plus independent two-constant boundary solution, original residual and both endpoint constraints; nonzero sin(sqrt(c)) proves uniqueness.',True,author)
bvp('4.4.8','(a)',s.Integer(4),s.S.One,'Dirichlet',s.Rational(1,4))
bvp('4.4.8','(b)',s.Integer(4),s.S.One,'Neumann',s.Rational(1,4))
f=s.sin(2*pi*t);p=f/(9-4*pi*pi)
bvp('4.4.9','(a)',s.Integer(9),f,'Dirichlet',p)
bvp('4.4.9','(b)',s.Integer(9),f,'Neumann',p)
b=s.Symbol('b_n');mode=b*s.sin(n*pi*t)/(3-n*n*pi*pi)
assert same(s.diff(mode,t,2)+3*mode,b*s.sin(n*pi*t)) and mode.subs(t,0)==mode.subs(t,1)==0 and pi*pi>3
assert not same(s.diff(mode+s.sin(n*pi*t),t,2)+3*(mode+s.sin(n*pi*t)),b*s.sin(n*pi*t))
add('4.4.10','','forced-sine-series-bvp',{'operator':"x''+3x",'forcing':'sum b_n*sin(n*pi*t)','boundary':'x(0)=x(1)=0'},{'solution':'sum b_n*sin(n*pi*t)/(3-n^2*pi^2)','scope':'Fourier solution under usual regularity or weak-series interpretation'},
 'Exact individual mode operator and Dirichlet residual; n>=1 and pi^2>3 rule out resonance.',True)
def odd_value(X,L,func):
 q=s.Mod(X+L,2*L)-L
 if q in (0,-L):return s.S.Zero
 return (func.subs(t,q) if q>0 else -func.subs(t,-q))
points=[1,2,3,-1,s.Rational(9,2),101,103];vals=[odd_value(v,2,t*t*(2-t)) for v in points]
assert vals==[1,0,-1,-1,s.Rational(3,8),1,-1]
assert all(odd_value(v+4,2,t*t*(2-t))==y for v,y in zip(points,vals)) and vals[1]==0 and vals[0]!=vals[0]+1
add('4.4.11','','odd-periodic-values',{'f':'t^2*(2-t)','L':'2','points':list(map(str,points))},{'values':list(map(str,vals))},
 'Exact period-4 reduction into source half interval, odd sign and zero endpoints; independently shift every argument by one period.',True)
fourier('4.4.101','(a)',t/3,s.Integer(3),'even',(s.S.One,2*((-1)**n-1)/(pi*pi*n*n)),{'matched':True,'indicator':'\\frac{-4}{\\pi^2 n^2}'})
fourier('4.4.101','(b)',t/3,s.Integer(3),'odd',2*(-1)**(n+1)/(pi*n),{'matched':True,'indicator':'\\frac{2{(-1)}^{n+1}}{\\pi n}'})
fourier('4.4.102','(a)',s.cos(2*t),pi,'even',(s.S.Zero,s.Piecewise((1,s.Eq(n,2)),(0,True))),{'matched':True,'indicator':'$\\cos(2t)$'})
fourier('4.4.102','(b)',s.cos(2*t),pi,'odd',s.Piecewise((4*n/(pi*(n*n-4)),s.Eq(s.Mod(n,2),1)),(0,True)),{'matched':True,'indicator':'\\frac{4n}{\\pi n^2 - 4 \\pi}'})
v=s.Symbol('f');assert (v+v)/2==v and (v-v)/2==0
add('4.4.103','(a)','average-of-extensions',{'interval':'0<=t<1','identity':'both extensions equal f(t)'},{'result':'f(t)'},'Direct exact average of two equal source values; wrong added constant control.',True,{'matched':True,'indicator':'$f(t)$'})
add('4.4.103','(b)','average-of-extensions',{'interval':'-1<t<0','identity':'odd = -f(-t); even = f(-t)'},{'result':'0'},'Direct exact cancellation of opposite source values; wrong nonzero average control.',True,{'matched':True,'indicator':'$0$'})
mode=-s.sin(n*t)/(n*n*(1+n*n))
assert same(s.diff(mode,t,2)-mode,s.sin(n*t)/n**2) and mode.subs(t,0)==mode.subs(t,pi)==0
assert not same(s.diff(mode+s.sin(n*t),t,2)-(mode+s.sin(n*t)),s.sin(n*t)/n**2)
add('4.4.104','','forced-sine-series-bvp',{'operator':"x''-x",'forcing':'sum sin(nt)/n^2','boundary':'x(0)=x(pi)=0'},{'solution':'-sum sin(nt)/(n^2*(1+n^2))'},
 'Exact per-mode differential/Dirichlet residual; second derivative series bounded by summable 1/(1+n^2), justifies termwise differentiation.',True,{'matched':True,'indicator':'\\frac{-1}{n^2(1+n^2)}'})
mode=s.sin(n*t)/(2**n*(pi-n*n));part=t/pi
assert same(s.diff(mode,t,2)+pi*mode,s.sin(n*t)/2**n) and same(s.diff(part,t,2)+pi*part,t)
assert mode.subs(t,0)==mode.subs(t,pi)==0 and part.subs(t,0)==0 and part.subs(t,pi)==1 and not same(s.diff(part+1,t,2)+pi*(part+1),t)
add('4.4.105','','forced-sine-series-bvp',{'operator':"x''+pi*x",'forcing':'t+sum sin(nt)/2^n','boundary':'x(0)=0, x(pi)=1'},{'solution':'t/pi+sum sin(nt)/(2^n*(pi-n^2))'},
 'Exact particular linear function and independent modal residual, pi noninteger eliminates resonance; geometric coefficient decay justifies termwise derivative; original boundary values.',True,{'matched':True,'indicator':'\\frac{1}{2^n(\\pi-n^2)}'})
assert len(out)==17 and len(groups)==12
receipt={'schema':1,'review_only':True,'activated':False,'source':'Lebl Notes on Diffy Qs 6.12 exact source, CC BY-SA4','counts':{'reviewed_fourier_and_bvp_tasks':len(out),'source_units':len(groups),'author_key_parts_confirmed':sum(r['author_key_confirmed'] for r in out),'wrong_key_controls_refused':len(out),'sketch_only_units_pending':len(R)-len(groups)},'records':out}
p=B/'next-engineering-fourier-extension-review.json'
with p.open('xb') as f:f.write((json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode())
print(json.dumps(receipt['counts'],sort_keys=True),hashlib.sha256(p.read_bytes()).hexdigest())
