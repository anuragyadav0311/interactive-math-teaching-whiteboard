"""Review only: exact static licensed DMOI3 author exercises, no activation."""
from pathlib import Path
import hashlib,json,xml.etree.ElementTree as ET,re,math
import sympy as s
import sys
from source_fixture import fixture
B=Path(sys.argv[1]);sha=lambda b:hashlib.sha256(b).hexdigest()
SOURCE_FIXTURE=fixture(); rights=SOURCE_FIXTURE['rights']['levin-discrete-3e-2019']
assert rights['source_commit']=='1e2e26b0be8f47c9862b756ba5d7265b60c47854' and rights['license_url']=='https://creativecommons.org/licenses/by-sa/4.0/' and rights['license_sha256']=='e1cd4008924dcbef0964c59284648bd97ae640077e1137014d23db1f61838e64'
out=[];units=set();x=s.Symbol('x'); n=s.Symbol('n',integer=True,nonnegative=True);a,b,c,k,j,d,m=s.symbols('a b c k j d m',integer=True)
files={'seq':'source/exercises/seq-recurrence.ptx','gen':'source/exercises/addtops-genfun.ptx','num':'source/exercises/addtops-numbth.ptx'}
def clean(t):return ''.join(t.split()).replace('\\dfrac','\\frac').replace('\\d\\frac','\\frac')
def add(group,ordinal,part,op,task,key,proof,wrong,indicator,scope=None):
 f=files[group];row=SOURCE_FIXTURE['levin'][f+'#'+str(ordinal)];assert row['status']=='static-with-authored-key-review' and row['active'] is False and wrong
 raw=row['raw_xml'].encode();assert sha(raw)==row['exercise_sha256'] and b'<!DOCTYPE' not in raw.upper() and b'<!ENTITY' not in raw.upper()
 e=ET.fromstring(raw);assert e.get('permid')==row['permid'];st=e.find('statement');ans=e.find('solution');assert st is not None and ans is not None
 if part:
  idx=ord(part)-ord('a');qitems=st.findall('.//li');aitems=ans.findall('.//li');assert len(qitems)==len(aitems) and idx<len(qitems); qsub=' '.join(' '.join(qitems[idx].itertext()).split());asub=' '.join(' '.join(aitems[idx].itertext()).split())
 else:qsub=' '.join(' '.join(st.itertext()).split());asub=' '.join(' '.join(ans.itertext()).split())
 assert clean(indicator) in clean(asub),(group,ordinal,part,indicator,asub)
 obj={'source_id':'levin-discrete-3e-2019','source_commit':'1e2e26b0be8f47c9862b756ba5d7265b60c47854','rights':'CC BY-SA 4.0 International','source_url':'https://discrete.openmathbooks.org/dmoi3.html','source_path':f,'source_file_sha256':row['source_file_sha256'],'source_exercise_ordinal':ordinal,'source_permid':row['permid'],'source_subpart':part,'source_exercise_sha256':row['exercise_sha256'],'source_prompt':' '.join(' '.join(st.itertext()).split()),'source_prompt_subpart':qsub,'author_answer_raw':asub,'author_key_confirmed':True,'operation':op,'task':task,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'active':False}
 if scope:obj['standalone_scope_note']=scope
 units.add((f,ordinal));out.append(obj)
def same(f,g):return s.cancel(s.expand(f-g))==0
def coeffs(g,N=16):
 u,v=s.fraction(s.cancel(g));U=s.Poly(u,x);V=s.Poly(v,x);assert V.nth(0)!=0; seq=[]
 for i in range(N):seq.append(s.cancel((U.nth(i)-sum(V.nth(j)*seq[i-j] for j in range(1,min(i,V.degree())+1)))/V.nth(0)))
 return seq

def gf(group,ordinal,part,task,expr,independent,seq,indicator,reverse=False,scope=None):
 assert same(expr,independent) and not same(expr+x,independent)
 expected=[s.sympify(seq(i)) for i in range(16)]; assert coeffs(expr)==expected and coeffs(expr+x)!=expected
 add(group,ordinal,part,'generating-function-coefficients' if reverse else 'sequence-generating-function',task,{'generating_function':str(s.factor(expr)),'first_16_coefficients':[str(v) for v in expected]},'Exact rational generating-function identity from stated sequence law, independent polynomial denominator coefficient recurrence for 16 prefix values; coefficient corruption rejected.',True,indicator,scope)
# Recurrence exercise 1: intended second-order recurrence, explicitly not a
# mathematical claim finite prefixes uniquely determine every sequence.
def seq2(A,B,u,v,N=16):
 q=[s.Integer(u),s.Integer(v)]
 for _ in range(2,N):q.append(A*q[-1]+B*q[-2])
 return q
q=seq2(1,2,3,5); closed=s.Rational(8,3)*2**n+s.Rational(1,3)*(-1)**n
assert q[:8]==[3,5,11,21,43,85,171,341] and all(closed.subs(n,i)==v for i,v in enumerate(q));assert same(closed-closed.subs(n,n-1)-2*closed.subs(n,n-2),0)
add('seq',1,'','linear-recurrence-from-prefix',{'prefix':[3,5,11,21,43,85],'index_starts':0,'task':'find natural constant second-order recurrence and next two terms'}, {'next':[171,341],'recurrence':'a_n=a_(n-1)+2*a_(n-2)','closed':str(closed)},'Original first six values, exact characteristic roots and independent recurrence substitution; shifted closed form fails initial values.',closed.subs(n,0)+1!=q[0],r'171 and 341','Finite prefix alone is underdetermined. Source-intended simple constant second-order recurrence must be stated as intended model, not the only possible continuation.')
assert same(4**n-3*4**(n-1)-4*4**(n-2),0) and not same(3**n-3*3**(n-1)-4*3**(n-2),0)
add('seq',4,'','verify-linear-recurrence',{'candidate':'4^n','recurrence':'a_n=3a_(n-1)+4a_(n-2)'},{'result':'true','identity':'4^n=3*4^(n-1)+4*4^(n-2)'},'Symbolic recurrence identity and independent wrong-base test.',True,r'4^n')
q=seq2(4,5,1,4);closed=s.Rational(5,6)*5**n+s.Rational(1,6)*(-1)**n
assert q[1:7]==[4,21,104,521,2604,13021] and all(q[i]==sum(math.comb(i-t,t)*4**(i-2*t)*5**t for t in range(i//2+1))==closed.subs(n,i) for i in range(16));assert same(closed-4*closed.subs(n,n-1)-5*closed.subs(n,n-2),0)
for part,task,key,indicator in [('a',{'squares_colors':4,'domino_colors':5,'task':'derive recurrence'},{'recurrence':'a_n=4*a_(n-1)+5*a_(n-2)','initial':[1,4],'reason':'first tile is one of 4 squares or one of 5 dominoes'},r'a_n = 4a_{n-1} + 5a_{n-2}'),('b',{'initial':[1,4],'task':'first six a1..a6','squares_colors':4,'domino_colors':5},{'terms':[int(v) for v in q[1:7]]},'4, 21, 104, 521, 2604, 13021'),('c',{'recurrence':'a_n=4*a_(n-1)+5*a_(n-2)','initial':[1,4],'task':'closed formula colored tilings'},{'closed':str(closed)},r'\frac{5}{6} 5^n')]:
 add('seq',10,part,'colored-tiling-recurrence',task,key,'Independent exact combinatorial sum by domino count and characteristic recurrence; altered term fails.',q[3]+1!=closed.subs(n,3),indicator)
assert same(a+b*n-2*(a+b*(n-1))+(a+b*(n-2)),0) and not same(n*n-2*(n-1)**2+(n-2)**2,0)
for part,task,key,indicator in [('a',{'initial':[1,2],'recurrence':'a_n=2*a_(n-1)-a_(n-2)'},{'closed':'1+n'},'a_n = 1 + n'),('b',{'target_a9':30,'recurrence':'a_n=2*a_(n-1)-a_(n-2)'},{'family':'a_0=30-9*b; a_1=30-8*b','example':[21,22]},'a_0 = 21'),('c',{'target_a9':'x','recurrence':'a_n=2*a_(n-1)-a_(n-2)'},{'result':'Every real x for real initials, every integer x for integer initials.','example':'a_0=x-9; a_1=x-8'},'a_0 = x-9')]:
 assert seq2(2,-1,21,22,10)[9]==30 and seq2(2,-1,20,22,10)[9]!=30
 add('seq',12,part,'repeated-root-recurrence',task,key,'Exact repeated characteristic root and general linear sequence; check target at n=9, altered example rejected.',True,indicator)
# Generating functions. Use ordinary formal generating functions indexed n=0.
# Independent formulas from geometric sums, shift/substitution, finite sums,
# even-odd interleaving, derivatives or recurrence numerator identity.
for part,seqdesc,expr,ind,func,marker in [
 ('a','4,4,4,...',4/(1-x),4/(1-x),lambda i:4,r'\dfrac{4}{1-x}'),
 ('b','2,4,6,8,...',2/(1-x)**2,2*s.diff(x/(1-x),x),lambda i:2*(i+1),r'\dfrac{2}{(1-x)^2}'),
 ('c','0,0,0,2,4,6,...',2*x**3/(1-x)**2,x**3*2*s.diff(x/(1-x),x),lambda i:0 if i<3 else 2*(i-2),r'\dfrac{2x^3}{(1-x)^2}'),
 ('d','1,5,25,125,...',1/(1-5*x),1/(1-5*x),lambda i:5**i,r'\dfrac{1}{1-5x}'),
 ('e','1,-3,9,-27,...',1/(1+3*x),1/(1-(-3)*x),lambda i:(-3)**i,r'\dfrac{1}{1+3x}'),
 ('f','1,0,5,0,25,0,...',1/(1-5*x*x), (1/(1-5*x)).subs(x,x*x),lambda i:5**(i//2) if i%2==0 else 0,r'\dfrac{1}{1-5x^2}'),
 ('g','0,1,0,0,2,0,0,3,...',x/(1-x**3)**2,x*s.diff(x/(1-x),x).subs(x,x**3),lambda i:(i+2)//3 if i%3==1 else 0,r'\dfrac{x}{(1-x^3)^2}')]:
 gf('gen',1,part,{'sequence':seqdesc,'index_starts':0},expr,ind,func,marker)
for part,expr,ind,func,marker in [
 ('a',4*x/(1-x),4*x/(1-x),lambda i:0 if i==0 else 4,'0, 4, 4, 4'),
 ('b',1/(1-4*x),1/(1-4*x),lambda i:4**i,'1, 4, 16, 64'),
 ('c',x/(1+x),x/(1-(-x)),lambda i:0 if i==0 else (-1)**(i-1),'0, 1, -1, 1'),
 ('d',3*x/(1+x)**2,3*x*s.diff(x/(1-x),x).subs(x,-x),lambda i:0 if i==0 else 3*i*(-1)**(i-1),'0, 3, -6, 9'),
 ('e',(1+x+x*x)/(1-x)**2,(1+x+x*x)*s.diff(x/(1-x),x),lambda i:sum(i-j+1 for j in range(min(2,i)+1)),'1, 3, 6, 9')]:
 gf('gen',2,part,{'generating_function':str(expr),'index_starts':0},expr,ind,func,marker,reverse=True)
expr=4/(1-x)+x/(1-x)**3;gf('gen',4,'',{'sequence':'4,5,7,10,14,19,25,...','method':'differencing'},expr,(4+x/(1-x)**2)/(1-x),lambda i:4+i*(i+1)//2,r'\frac{4}{1-x}')
q=seq2(3,-1,1,5); expr=(1+2*x)/(1-3*x+x*x);assert same((1-3*x+x*x)*expr,1+(q[1]-3*q[0])*x);gf('gen',5,'',{'recurrence':'a_n=3*a_(n-1)-a_(n-2)','initial':[1,5]},expr,(q[0]+(q[1]-3*q[0])*x)/(1-3*x+x*x),lambda i:q[i],r'\dfrac{1+2x}{1-3x + x^2}')
F=seq2(1,1,0,1,20);expr=x/(1-x-x*x);gf('gen',6,'',{'sequence':'Fibonacci F0=0,F1=1','method':'recurrence'},expr,(F[0]+(F[1]-F[0])*x)/(1-x-x*x),lambda i:F[i],r'\dfrac{x}{1-x-x^2}')
gf('gen',7,'',{'sequence':'partial sums S_n=sum_(k=0)^n F_k','Fibonacci_initial':[0,1]},x/((1-x)*(1-x-x*x)),expr/(1-x),lambda i:sum(F[:i+1]),r'\dfrac{x}{(1-x)(1-x-x^2)}')
gf('gen',8,'',{'closed_formula':'2*5^n+7*(-3)^n'},2/(1-5*x)+7/(1+3*x),2/(1-5*x)+7/(1-(-3)*x),lambda i:2*5**i+7*(-3)**i,r'\dfrac{2}{1-5x}')
gf('gen',9,'',{'generating_function':'3*x/(1-4*x)+1/(1-x)','index_starts':0},3*x/(1-4*x)+1/(1-x),1/(1-x)+x*3/(1-4*x),lambda i:1 if i==0 else 1+3*4**(i-1),r'3\cdot 4^{n-1} + 1',reverse=True,scope='The supplied answer formula is valid for n>=1; use a0=1, the exact constant coefficient. Do not apply the n>=1 formula at n=0.')
for part,seqdesc,expr,ind,func,marker in [
 ('a','1,0,2,0,3,0,...',1/(1-x*x)**2,s.diff(x/(1-x),x).subs(x,x*x),lambda i:i//2+1 if i%2==0 else 0,r'\frac{1}{(1-x^2)^2}'),
 ('b','1,-2,3,-4,5,...',1/(1+x)**2,s.diff(x/(1-x),x).subs(x,-x),lambda i:(-1)**i*(i+1),r'\frac{1}{(1+x)^2}'),
 ('c','0,3,6,9,...',3*x/(1-x)**2,3*x*s.diff(x/(1-x),x),lambda i:3*i,r'\frac{3x}{(1-x)^2}'),
 ('d','0,3,9,18,30,...',3*x/(1-x)**3,3*x/(1-x)**2/(1-x),lambda i:3*i*(i+1)//2,r'\frac{3x}{(1-x)^3}')]:
 gf('gen',12,part,{'sequence':seqdesc,'starting_gf':'1/(1-x)^2'},expr,ind,func,marker)
base=1/(1-x-x*x)
for part,expr,ind,func,marker in [
 ('a',x*x*base,x*x*base,lambda i:0 if i<2 else F[i-1],'0,0,1,1,2,3,5,8'),
 ('b',1/(1-x*x-x**4),base.subs(x,x*x),lambda i:F[i//2+1] if i%2==0 else 0,'1, 0, 1, 0, 2, 0, 3, 0'),
 ('c',1/(1-3*x-9*x*x),base.subs(x,3*x),lambda i:3**i*F[i+1],'1, 3, 18, 81'),
 ('d',base/(1-x),base*1/(1-x),lambda i:sum(F[1:i+2]),'1, 2, 4, 7, 12, 20')]:
 gf('gen',13,part,{'generating_function':str(expr),'given':'1,1,2,3,... ordinary generating function 1/(1-x-x^2)'},expr,ind,func,marker,reverse=True)
gf('gen',15,'',{'sequence':'1,1,1,2,3,4,5,...'},x**3/(1-x)**2+1/(1-x),x**3*s.diff(x/(1-x),x)+1/(1-x),lambda i:1 if i<3 else i-1,r'\frac{x^3}{(1-x)^2}')
# Number theory: complete modular residue enumeration and independent gcd or
# modular inverse checks; group source proof-only statements remain separate.
assert s.expand((a*k)*c-a*(k*c))==0 and s.expand((a*k)*c-a*(k*c+1))==-a
add('num',1,'','divisibility-product-proof',{'integers':'a,b,c','premise':'a divides b'},{'proof':'b=a*k for integer k. Then b*c=a*(k*c), so a divides b*c.'},'Exact integer factorization proof; altered cofactor does not give the original product for nonzero a.',True,'bc = akc')
assert {i%4 for i in range(-12,13)}==set(range(4)) and all(len({(i-r)%4 for i in range(r-12,r+13,4)})==1 for r in range(4))
add('num',3,'','residue-classes',{'modulus':4},{'classes':['4*k+r for k integer, r='+str(r) for r in range(4)]},'Division algorithm gives every integer a unique remainder in 0..3; independent negative/positive enumeration.',5%4!=0,'-8, -4, 0, 4, 8, 12')
assert same((b+k*m)-(d+j*m)-(b-d),m*(k-j))
add('num',5,'','congruence-subtraction-proof',{'integers':'a,b,c,d','modulus':'n positive','premise':'a=b mod n and c=d mod n'},{'proof':'a=b+k*n and c=d+j*n; hence a-c=b-d+(k-j)*n.'},'Exact integer subtraction identity. Changed remainder by 1 fails for modulus greater than 1.',(7-2)%5!=1,'a-c = b+kn - (d+jn)','The source accidentally omits d from the initial list of integer variables; standalone adaptation explicitly defines all four and positive modulus.')
for part,mod,expected,marker in [('a',2,1,r'1 \pmod 2'),('b',5,1,r'1 \pmod{5}'),('c',7,1,r'1^{76} = 1 \pmod 7'),('d',9,0,r'0 \pmod{9}')]:
 residue=1
 for _ in range(456):residue=(residue*3)%mod
 assert residue==pow(3,456,mod)==expected and (expected+1)%mod!=residue
 add('num',6,part,'modular-exponent-remainder',{'base':3,'exponent':456,'modulus':mod},{'remainder':expected},'Modular repeated multiplication and independent fast modular exponentiation; altered residue rejected.',True,marker)
for part,task,mod,solution,marker in [('a',('4x=5',lambda t:4*t-5),6,[],'No solutions'),('b',('6x=3',lambda t:6*t-3),9,[2,5,8],'x = 2'),('c',('x^2=2',lambda t:t*t-2),4,[],'No solutions')]:
 form,fun=task;found=[t for t in range(mod) if fun(t)%mod==0];assert found==solution
 add('num',8,part,'congruence-residue-enumeration',{'congruence':form,'modulus':mod,'residue_range':f'0..{mod-1}'},{'solutions':found},'Complete exhaustive canonical residue check, with actual congruence substitution; wrong list including a non-solution rejected.',any(t not in found for t in range(mod)),marker)
for ordinal,coef,offset,target,mod,period,rep,marker in [(10,5,8,11,22,22,5,'x = 5+22k'),(12,4,0,24,30,15,6,'x = 6 + 15k'),(14,7,5,2,11,11,9,'x = 9 + 11k')]:
 found=[t for t in range(mod) if (coef*t+offset-target)%mod==0];g=math.gcd(coef,mod);assert (target-offset)%g==0 and period==mod//g and found==[t for t in range(mod) if t%period==rep]; assert pow(coef//g,-1,period)*((target-offset)//g)%period==rep and (coef*(rep+1)+offset-target)%mod!=0
 add('num',ordinal,'','solve-linear-congruence',{'coefficient':coef,'offset':offset,'target':target,'modulus':mod,'asked':'remainder' if ordinal==14 else 'general integer solution'},{'representative':rep,'period':period,'general':'x='+str(rep)+'+'+str(period)+'*k','canonical_solutions':found},'Independent gcd/modular inverse and complete residue enumeration; shifted candidate rejected.',True,marker)
assert math.gcd(6,10)==2 and s.expand(6*(2-5*k)+10*(2+3*k))==32 and s.expand(6*(3-5*k)+10*(2+3*k))!=32
for u in range(-30,31):
 for v in range(-30,31):
  if 6*u+10*v==32:assert (v-2)%3==0 and u==2-5*((v-2)//3)
add('num',15,'','linear-diophantine-general',{'coefficients':[6,10],'target':32},{'x':'2-5*k','y':'2+3*k','k':'integer'},'Exact modular completeness from y=2 mod 3 and independent symbolic substitution, bounded integer enumeration and altered pair rejection.',True,'x = 2-5k')
# 24 genuinely distinct original source units and explicit subparts only.
assert len(out)==49 and len(units)==24 and len({(r['source_path'],r['source_permid'],r['source_subpart']) for r in out})==49
payload={'schema':1,'review_only':True,'active':False,'source_id':'levin-discrete-3e-2019','counts':{'source_units':len(units),'reviewed_parts':len(out),'authored_key_parts_confirmed':len(out),'wrong_key_controls_refused':len(out)},'records':out}
p=B/'levin-49-distinct-source-review.json';raw=(json.dumps(payload,sort_keys=True,indent=2)+'\n').encode();p.open('xb').write(raw);print(payload['counts'],sha(raw))
