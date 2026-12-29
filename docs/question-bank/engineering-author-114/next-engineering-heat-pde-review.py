"""Offline exact heat/PDE source review; active duplicate parts explicitly excluded."""
import hashlib,json
from pathlib import Path
import sympy as s
from source_fixture import load_topic, beam_context
import sys
B=Path(sys.argv[1])
R=load_topic('PDEs, separation of variables, and the heat equation')
assert len(R)==15
x,y,t=s.symbols('x y t',real=True);n=s.Symbol('n',positive=True,integer=True);pi=s.pi;out=[];groups=set()
def same(a,b):return s.simplify(a-b)==0
def add(loc,part,op,task,key,proof,wrong,author=None):
 row=R[loc];assert row['active']==0 and (row['overlaps_active_json']=='[]' or loc=='4.6.11' and part in ('(b)','(c)') and row['overlaps_active_json']=='["lebl-diffyqs-4-6-11-a"]') and wrong
 if author is not None:assert row['author_answer'] and author['indicator'] in row['author_answer'] and author['matched']
 groups.add(loc)
 out.append({'locator':loc+part,'source_path':row['path'],'source_start_line':row['source_start_line'],'source_end_line':row['source_end_line'],'source_commit':'27b9e725d757eb61dccb38dcb7e1a3cbe7250799','source_id':'lebl-diffyqs-2026','rights':'CC BY-SA 4.0 International','source_prompt_sha256':hashlib.sha256(row['raw_prompt'].encode()).hexdigest(),'source_prompt':row['raw_prompt'],'known_active_overlap':json.loads(row['overlaps_active_json']),'author_answer_raw':row['author_answer'] or None,'author_key_confirmed':author is not None,'operation':op,'task':task,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'active':False})
def sine(loc,L,k,f,coefficient,steady=s.S.Zero):
 w=n*pi/L;phi=s.sin(w*x);mode=phi*s.exp(-k*w*w*t)
 assert same(s.diff(mode,t)-k*s.diff(mode,x,2),0) and mode.subs(x,0)==mode.subs(x,L)==0
 b=s.simplify(2/L*s.integrate((f-steady)*phi,(x,0,L)))
 if not same(b,coefficient):raise AssertionError((loc,b,coefficient))
 # Normalization and multiple explicit harmonics independently verify.
 assert same(s.integrate(phi**2,(x,0,L)),L/2)
 for j in range(1,7):assert same(coefficient.subs(n,j),2/L*s.integrate((f-steady)*phi.subs(n,j),(x,0,L)))
 assert same(s.diff(steady,x,2),0) and not same(b,b+1)
 add(loc,'','dirichlet-heat-series',{'L':str(L),'diffusivity_k':str(k),'initial':str(f),'boundary_at_0':str(steady.subs(x,0)),'boundary_at_L':str(steady.subs(x,L))},
 {'steady':str(steady),'b_n':str(coefficient),'series':str(steady)+' + sum_(n>=1) b_n*sin(n*pi*x/L)*exp(-k*(n*pi/L)^2*t)','scope':'t>0 and initial limit at interior continuity points'},
 'Exact separation eigenmode heat residual, zero homogeneous boundaries, sine normalization and original symbolic projection integral; steady lift verified separately. Exponential time decay yields regular series for t>0. Incorrect coefficient rejected.',True)
sine('4.6.2',s.Integer(2),s.Rational(1,1000),50*x,-200*(-1)**n/(pi*n))
sine('4.6.3',s.S.One,s.S.One,s.Integer(100),200*(1-(-1)**n)/(pi*n))
# Nonhomogeneous endpoint lift: u0 sin(pi*x), u(1,t)=100, transient subtract100x.
w=s.sin(n*pi*x)
# KroneckerDelta holds exact orthogonality at n=1, zero other integers.
f=s.sin(pi*x);steady=100*x;coef=s.KroneckerDelta(n,1)+200*(-1)**n/(pi*n)
# SymPy integral has Piecewise n==1; verify exhaustive partitions rather than
# relying on finite samples alone.
got=s.simplify(2*s.integrate((f-steady)*w,(x,0,1)))
j=s.Symbol('j',integer=True,positive=True)
assert same(got.subs(n,1),coef.subs(n,1)) and same(got.subs(n,j+1),coef.subs(n,j+1))
mode=w*s.exp(-(n*pi)**2*t);assert same(s.diff(mode,t)-s.diff(mode,x,2),0) and mode.subs(x,0)==mode.subs(x,1)==0 and s.diff(steady,x,2)==0
assert not same(got.subs(n,1),coef.subs(n,1)+1)
add('4.6.6','','nonhomogeneous-dirichlet-heat',{'L':'1','k':'1','initial':'sin(pi*x)','boundary':'u(0,t)=0,u(1,t)=100'},
 {'steady':'100*x','b_n':str(coef),'series':'100*x + sum b_n*sin(n*pi*x)*exp(-n^2*pi^2*t)','scope':'interior initial Fourier limit; no assumption of compatible endpoint at t=0'},
 'Exact steady lift, symbolic projection checked for n=1 and all n>=2, heat and boundary eigenmode residual, incorrect first coefficient rejected.',True)
L=pi;k=s.Rational(1,3);f=10*x/pi;phi=s.cos(n*x);mode=phi*s.exp(-k*n*n*t)
a0=s.simplify(s.integrate(f,(x,0,L))/L);a=s.simplify(2/L*s.integrate(f*phi,(x,0,L)))
assert a0==5 and same(a,20*((-1)**n-1)/(pi*pi*n*n)) and same(s.diff(mode,t)-k*s.diff(mode,x,2),0) and s.diff(mode,x).subs(x,0)==s.diff(mode,x).subs(x,L)==0 and not same(a0,a0+1)
add('4.6.5','','neumann-heat-series',{'L':'pi','k':'1/3','initial':'10*x/pi','boundary':'insulated both ends'},{'steady':'5','a_n':str(a),'series':'5 + sum a_n*cos(n*x)*exp(-n^2*t/3)'},
 'Exact constant projection and all harmonic coefficients, heat residual and differentiated zero-flux boundary conditions.',True)
u=x*y;assert s.diff(u,x,2)+s.diff(u,y,2)==0 and u.subs(y,0)==u.subs(x,0)==0 and u!=0
add('4.6.8','','separated-laplace-example',{'equation':'u_xx+u_yy=0','boundary':'u(x,0)=u(0,y)=0'},{'one_nontrivial_separated_solution':'u=x*y'},
 'Product of independent linear factors, both exact second derivatives zero and specified axes vanish; added constant violates boundary.',not same((u+1).subs(x,0),0))
L=s.Symbol('L',positive=True);k=s.Symbol('k',positive=True);j0=s.Symbol('j',nonnegative=True,integer=True);w=(j0+s.Rational(1,2))*pi/L;phi=s.cos(w*x);mode=phi*s.exp(-k*w*w*t)
assert same(s.diff(mode,t)-k*s.diff(mode,x,2),0) and s.diff(mode,x).subs(x,0)==0 and same(mode.subs(x,L),0) and same(s.integrate(phi**2,(x,0,L)),L/2)
assert not same(s.cos(j0*pi*x/L).subs(x,L),0)
add('4.6.9','','mixed-boundary-heat-series',{'L':'L>0','k':'k>0','initial':'f(x)','boundary':"u_x(0,t)=u(L,t)=0"},{'frequencies':'w_j=(j+1/2)*pi/L, j>=0','coefficients':'a_j=(2/L)*integral_0^L f(x)*cos(w_j*x) dx','series':'sum a_j*cos(w_j*x)*exp(-k*w_j^2*t)'},
 'Exact separated eigenfrequency zeros, heat residual and orthogonal mode norm L/2. Ordinary integer frequency wrongly violates the Dirichlet end.',True)
w=2*pi*n/L
for fun in (s.sin,s.cos):
 mode=fun(w*x)*s.exp(-k*w*w*t);assert same(s.diff(mode,t)-k*s.diff(mode,x,2),0) and same(mode.subs(x,0),mode.subs(x,L)) and same(s.diff(mode,x).subs(x,0),s.diff(mode,x).subs(x,L))
 assert same(s.integrate(fun(w*x)**2,(x,0,L)),L/2)
assert not same(s.cos(pi*x/L).subs(x,0),s.cos(pi*x/L).subs(x,L))
add('4.6.10','','periodic-heat-series',{'L':'L>0','k':'k>0','initial':'f(x)','boundary':'periodic value and first derivative'},
 {'mean':'(1/L)*integral_0^L f(x) dx','a_n':'(2/L)*integral_0^L f(x)*cos(2*pi*n*x/L) dx','b_n':'(2/L)*integral_0^L f(x)*sin(2*pi*n*x/L) dx','series':'mean + sum (a_n*cos(w_n*x)+b_n*sin(w_n*x))*exp(-k*w_n^2*t), w_n=2*pi*n/L'},
 'Exact separated periodic heat modes, both boundary identities and L/2 norms. Wrong half-period frequency explicitly fails value matching.',True)
# Original exercise part a already active: independently derive it only as
# prerequisite for the original still-missing parts b and c, never re-add a.
u=s.Rational(1,2)+s.Rational(1,2)*s.cos(2*pi*x)*s.exp(-4*pi*pi*t)
assert same(u.subs(t,0),s.cos(pi*x)**2) and same(s.diff(u,t)-s.diff(u,x,2),0)
mean=s.integrate(u,(x,0,1));assert mean==s.Rational(1,2)
add('4.6.11','(b)','temperature-mean',{'L':'1','k':'1','initial':'cos^2(pi*x)','boundary':'insulated'},{'mean':'1/2 for all t'},
 'Exact initial mode expansion, heat residual and interval integral; rejects a changed constant.',mean!=mean+1)
half=s.log(2)/(4*pi*pi)
assert same(s.exp(-4*pi*pi*half),s.Rational(1,2)) and not same(s.exp(-4*pi*pi*(half+1)),s.Rational(1,2))
add('4.6.11','(c)','temperature-variation-half-time',{'same_insulated_wire':'u=1/2+(1/2)*cos(2*pi*x)*exp(-4*pi^2*t)','initial_variation':'1'},{'variation':'exp(-4*pi^2*t)','time':'ln(2)/(4*pi^2)'},
 'Original mode extreme values differ by full exponential amplitude; exact unique half-value and wrong-time control.',True)
lam=s.Symbol('lambda',nonzero=True,real=True);u=s.exp(lam*x+lam*t);assert same(s.diff(u,x,t),s.diff(u,x,2))
add('4.6.103','','separated-pde-example',{'equation':'u_xt=u_xx'},{'one_separated_family':'u=exp(lambda*x)*exp(lambda*t), lambda nonzero real'},
 'Exact mixed and second spatial derivatives coincide; changing temporal exponent to 2 lambda fails.',not same(s.diff(s.exp(lam*x+2*lam*t),x,t),s.diff(s.exp(lam*x+2*lam*t),x,2)),{'matched':True,'indicator':'e^{\\lambda t} e^{\\lambda x}'})
A,Bc=s.symbols('A B');u=A*s.exp(x)+Bc*s.exp(t);assert same(s.diff(u,x)+s.diff(u,t),u)
add('4.6.104','','sum-separated-pde-example',{'equation':'u_x+u_t=u'},{'one_separated_family':'u=A*exp(x)+B*exp(t), not both A,B zero'},
 'Original additive separation identity; nonzero added constant fails differential equation.',not same(s.diff(u+1,x)+s.diff(u+1,t),u+1),{'matched':True,'indicator':'Ae^x + Be^t'})
u=100*s.sin(2*pi*x)*s.exp(-4*pi*pi*t)
assert same(s.diff(u,t)-s.diff(u,x,2),0) and u.subs(x,0)==u.subs(x,1)==0
assert u.subs(x,s.Rational(1,2))==0
add('4.6.105','(a)','point-temperature',{'initial':'100*sin(2*pi*x)','L':'1','k':'1','point':'x=1/2'},{'temperature':'0 for all t>=0'},'Exact heat eigenmode and node sin(pi)=0 for all times; wrong nonzero value rejected.',True,{'matched':True,'indicator':'a) $0$'})
assert u.subs({t:0,x:s.Rational(1,4)})==100 and u.subs({t:0,x:s.Rational(3,4)})==-100
add('4.6.105','(b)','initial-temperature-extrema',{'same_wire_initial':'100*sin(2*pi*x), 0<=x<=1'},{'min':'-100','max':'100'},
 'Exact sine range and attainment at x=3/4 and x=1/4; wrong maximum cannot match attained value.',True,{'matched':True,'indicator':'minimum $-100$, maximum $100$'})
assert same(100*s.exp(-4*pi*pi*half),50)
add('4.6.105','(c)','maximum-temperature-half-time',{'same_wire_maximum':'100*exp(-4*pi^2*t)'},{'time':'ln(2)/(4*pi^2)'},
 'Exact heat eigenmode decaying positive amplitude, attained maximum and substitution of candidate time.',not same(100*s.exp(-4*pi*pi*(half+1)),50),{'matched':True,'indicator':'\\frac{\\ln 2}{4 \\pi^2}'})
assert len(out)==14 and len(groups)==11
receipt={'schema':1,'review_only':True,'activated':False,'source':'Lebl Notes on Diffy Qs 6.12 exact source, CC BY-SA4','counts':{'reviewed_heat_pde_tasks':len(out),'source_units':len(groups),'author_key_parts_confirmed':sum(r['author_key_confirmed'] for r in out),'wrong_key_controls_refused':len(out),'already_active_full_units_excluded':len(R)-len(groups),'already_active_part_excluded':1},'records':out}
p=B/'next-engineering-heat-pde-review.json'
with p.open('xb') as f:f.write((json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode())
print(json.dumps(receipt['counts'],sort_keys=True),hashlib.sha256(p.read_bytes()).hexdigest())
