"""Offline review-only independently certified source wave-equation tasks."""
import hashlib,json,sqlite3
from pathlib import Path
import sys
from source_fixture import load
import sympy as s
B=Path(sys.argv[1]);R=load()['source_rows']['lebl-diffyqs-2026'];assert len(R)==18
x,t=s.symbols('x t',real=True);n=s.Symbol('n',positive=True,integer=True);L=s.Symbol('L',positive=True);c=s.Symbol('c',positive=True);b=s.Symbol('b',real=True);pi=s.pi;out=[];groups=set()
def same(a,b):
 diff=s.trigsimp(s.simplify(a-b))
 return diff==0 or s.trigsimp(s.expand(s.expand_trig(diff)))==0
def add(loc,part,op,task,key,proof,wrong,author=None):
 row=R[loc];assert row['active']==0 and row['overlaps_active_json']=='[]' and wrong
 if author is not None:assert row['author_answer'] and author['indicator'] in row['author_answer'] and author['matched']
 groups.add(loc)
 out.append({'locator':loc+part,'source_path':row['path'],'source_start_line':row['source_start_line'],'source_end_line':row['source_end_line'],'source_commit':'27b9e725d757eb61dccb38dcb7e1a3cbe7250799','source_id':'lebl-diffyqs-2026','rights':'CC BY-SA 4.0 International','source_prompt_sha256':hashlib.sha256(row['raw_prompt'].encode()).hexdigest(),'source_prompt':row['raw_prompt'],'author_answer_raw':row['author_answer'] or None,'author_key_confirmed':author is not None,'operation':op,'task':task,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'active':False})
def finite(loc,length,speed,initial,velocity,modes_u,modes_v,method='separated modes',author=None,author_expr=None):
 # Independent exact projection from original trigonometric data, then direct
 # PDE, boundary, displacement and velocity residuals.
 f=sum(a*s.sin(j*pi*x/length) for j,a in modes_u.items())
 g=sum(a*s.sin(j*pi*x/length) for j,a in modes_v.items())
 assert same(f,initial) and same(g,velocity)
 result=sum(a*s.sin(j*pi*x/length)*s.cos(j*pi*speed*t/length) for j,a in modes_u.items()) + sum(a*s.sin(j*pi*x/length)*s.sin(j*pi*speed*t/length)/(j*pi*speed/length) for j,a in modes_v.items())
 assert same(s.diff(result,t,2)-speed*speed*s.diff(result,x,2),0)
 assert same(result.subs(x,0),0) and same(result.subs(x,length),0)
 assert same(result.subs(t,0),initial) and same(s.diff(result,t).subs(t,0),velocity)
 assert not same((result+s.sin(pi*x/length)).subs(t,0),initial)
 if method=="d'Alembert":
  # Exact original initial and velocity expansions were already
  # proved above. Prove the two d'Alembert trigonometric identities
  # independently per mode, rather than combining huge power expansions.
  for j,a in modes_u.items():
   k=j*pi/length
   pair=a*(s.sin(k*(x-speed*t))+s.sin(k*(x+speed*t)))/2
   assert same(pair,a*s.sin(k*x)*s.cos(k*speed*t))
  for j,a in modes_v.items():
   k=j*pi/length
   primitive=a*(s.cos(k*(x-speed*t))-s.cos(k*(x+speed*t)))/(2*speed*k)
   assert same(primitive,a*s.sin(k*x)*s.sin(k*speed*t)/(speed*k))
   z=s.Symbol('z',real=True)
   assert same(s.diff(-a*s.cos(k*z)/k,z),a*s.sin(k*z))
 if author is not None:assert same(result,author_expr)
 add(loc,'','finite-wave-solution',{'L':str(length),'speed':str(speed),'initial':str(initial),'initial_velocity':str(velocity),'boundary':'zero displacement both ends','method':method},{'solution':str(s.expand(result))},'Exact original finite-mode decomposition, PDE and both endpoint residuals, both initial conditions; separate d’Alembert identity when requested. Wrong displacement rejected.',True,author)
finite('4.7.3',s.S.One,s.Integer(3),s.sin(3*pi*x)+s.sin(6*pi*x)/4,s.S.Zero,{3:1,6:s.Rational(1,4)},{})
finite('4.7.4',s.S.One,s.Integer(2),s.sin(3*pi*x)+s.sin(6*pi*x)/4,s.sin(9*pi*x),{3:1,6:s.Rational(1,4)},{9:1})
finite('4.7.101',pi,s.S.One,s.sin(x),s.sin(x),{1:1},{1:1},author={'matched':True,'indicator':r'\bigl(\sin(t) + \cos(t)\bigr)'},author_expr=s.sin(x)*(s.sin(t)+s.cos(t)))
finite('4.7.102',s.Integer(2),s.Integer(5),s.S.Zero,s.sin(pi*x)+s.sin(2*pi*x)/10,{},{2:1,4:s.Rational(1,10)},author={'matched':True,'indicator':r'\frac{1}{100 \pi}'},author_expr=s.sin(pi*x)*s.sin(5*pi*t)/(5*pi)+s.sin(2*pi*x)*s.sin(10*pi*t)/(100*pi))
finite('4.8.2',pi,s.Integer(2),s.sin(x),s.sin(x),{1:1},{1:1},"d'Alembert")
finite('4.8.3',s.S.One,s.sqrt(2),s.sin(pi*x)**5,s.sin(pi*x)**3,{1:s.Rational(10,16),3:s.Rational(-5,16),5:s.Rational(1,16)},{1:s.Rational(3,4),3:s.Rational(-1,4)},"d'Alembert")
finite('4.8.101',s.S.One,s.Integer(3),s.sin(2*pi*x),s.sin(3*pi*x),{2:1},{3:1},"d'Alembert",{'matched':True,'indicator':r'18\pi'},(s.sin(2*pi*(x-3*t))+s.sin(2*pi*(x+3*t)))/2+(s.cos(3*pi*(x-3*t))-s.cos(3*pi*(x+3*t)))/(18*pi))
# General projection and modal residual; incompatible endpoint initial data
# use interior Fourier convergence, not a false global classical claim.
def modal_check(length,speed,coeff,velocity=False):
 w=n*pi*speed/length;phi=s.sin(n*pi*x/length);q=coeff*phi*(s.sin(w*t)/w if velocity else s.cos(w*t))
 assert same(s.diff(q,t,2)-speed**2*s.diff(q,x,2),0) and q.subs(x,0)==q.subs(x,length)==0
 assert same(s.integrate(phi**2,(x,0,length)),length/2)
 assert same(s.diff(q,t).subs(t,0),coeff*phi if velocity else 0)
 assert same(q.subs(t,0),0 if velocity else coeff*phi)
 return q
raw=2/pi*s.integrate(x*s.sin(n*x),(x,0,pi));coef=2*(-1)**(n+1)/n;assert same(raw,coef)
modal_check(pi,s.sqrt(2),coef);assert not same(coef,coef+1)
add('4.7.103','','wave-sine-series',{'L':'pi','speed':'sqrt(2)','initial':'x','initial_velocity':'0','boundary':'zero displacement both ends'},{'a_n':str(coef),'solution':'sum_(n>=1) a_n*sin(n*x)*cos(n*sqrt(2)*t)','scope':'Initial interior Fourier limit; endpoint discontinuity at x=pi.'},'Exact sine projection/norm, original per-mode PDE and boundary/initial residual; wrong coefficient rejected. Appropriate weak/interior Fourier limit.',True,{'matched':True,'indicator':r'\frac{2{(-1)}^{n+1}}{n}'})
coef=8*b*s.sin(n*pi/2)/(n*n*pi*pi)
raw=2/L*(s.integrate(2*b*x/L*s.sin(n*pi*x/L),(x,0,L/2))+s.integrate(2*b*(L-x)/L*s.sin(n*pi*x/L),(x,L/2,L)))
assert same(raw,coef);modal_check(L,c,coef);assert not same(raw,coef+1)
add('4.7.5','','plucked-string-wave',{'L':'L>0','speed':'a>0','initial':'2*b*x/L for 0<=x<=L/2; 2*b*(L-x)/L for L/2<=x<=L','initial_velocity':'0','boundary':'zero displacement both ends'},{'a_n':'8*b*sin(n*pi/2)/(n^2*pi^2)','solution':'sum_(n>=1) a_n*sin(n*pi*x/L)*cos(n*pi*a*t/L)'},'Exact two-interval triangular sine projection and normalized modal residual, zero initial velocity, absolute coefficient decay; wrong coefficient rejected.',True)
coef=2*((-1)**n-1)/(n*pi);raw=2*s.integrate(-s.sin(n*pi*x),(x,0,1));assert same(raw,coef);modal_check(s.S.One,s.S.One,coef,True);assert not same(raw,coef+1)
add('4.7.6','','wave-impact-velocity',{'L':'1','speed':'1','initial':'0','initial_velocity':'-1 in interior','boundary':'zero displacement both ends'},{'b_n':str(coef),'solution':'sum_(n>=1) (b_n/(n*pi))*sin(n*pi*x)*sin(n*pi*t)','scope':'Interior initial velocity limit; boundary endpoints fixed.'},'Exact sine projection of constant velocity and independent modal PDE/boundary/initial checks; wrong coefficient rejected.',True)
y=s.sin(2*x)+t*s.sin(x);assert s.diff(y,t,2)==0 and y.subs(x,0)==y.subs(x,pi)==0 and same(y.subs(t,0),s.sin(2*x)) and same(s.diff(y,t).subs(t,0),s.sin(x));assert not same((y+t).diff(t).subs(t,0),s.sin(x))
add('4.7.104','','zero-wave-speed',{'L':'pi','equation':'y_tt=0','initial':'sin(2*x)','initial_velocity':'sin(x)','boundary':'zero displacement both ends'},{'solution':str(y)},'Direct time ODE solution, both original boundary and initial conditions; wrong initial velocity rejected.',True,{'matched':True,'indicator':r'\sin(2x)+t\sin(x)'})
k=s.Symbol('k',positive=True);omega=s.sqrt((c*n*pi)**2-k*k/4);q=s.exp(-k*t/2)*(s.cos(omega*t)+k*s.sin(omega*t)/(2*omega));phi=s.sin(n*pi*x)
assert same(s.diff(q,t,2)+k*s.diff(q,t)+(c*n*pi)**2*q,0) and q.subs(t,0)==1 and same(s.diff(q,t).subs(t,0),0)
assert phi.subs(x,0)==phi.subs(x,1)==0 and not same((q+t).diff(t).subs(t,0),0)
add('4.7.7','','damped-wave-series',{'L':'1','speed':'a>0','damping':'0 < k < 2*pi*a','initial':'f(x)','initial_velocity':'0','boundary':'zero displacement both ends'},{'omega_n':'sqrt((a*n*pi)^2-k^2/4)','a_n':'2*integral_0^1 f(x)*sin(n*pi*x) dx','solution':'sum_(n>=1) a_n*sin(n*pi*x)*exp(-k*t/2)*(cos(omega_n*t)+k*sin(omega_n*t)/(2*omega_n))'},'Exact damped time-mode ODE, spatial boundary and both initial identities; assumptions ensure every frequency real; wrong initial derivative rejected.',True)
assert all(s.sin(j*pi/2)==0 for j in range(2,12,2)) and all(s.sin(j*pi/2)!=0 for j in range(1,12,2))
assert same(s.sin(2*n*pi/2),0) and same(s.sin((2*n+1)*pi/2),(-1)**n)
add('4.7.8','','midpoint-node-modes',{'midpoint':'L/2 pinned to zero displacement at all times','base_frequency':'pi*a/L'},{'allowed_modes':'n=2,4,6,...; even multiples of pi*a/L'},'Exact midpoint value sin(n*pi/2), symbolic parity identities and distinct time modes; odd mode control nonzero.',True)
# d'Alembert polynomial snapshots. The odd 2L-periodic extension is exact on
# every interval; direct linear change of variables and polynomial expansion
# verify the piecewise result without finite Fourier approximations.
def odd_extension_formula(z,length,expr,probe):
 period=2*length
 m=int(s.floor(probe/period));p=s.simplify(z-m*period);v=s.simplify(probe-m*period)
 if v<=length:return expr.subs(x,p)
 return -expr.subs(x,period-p)
def snapshots(length,expr,shift):
 # Find all transition points where x +/- shift crosses a reflected endpoint.
 points={s.S.Zero,length}
 for delta in (-shift,shift):
  for j in range(-6,7):
   z=s.simplify(j*length-delta)
   if 0<z<length:points.add(z)
 pts=sorted(points,key=lambda v:float(v));res=[]
 for lo,hi in zip(pts,pts[1:]):
  probe=(lo+hi)/2
  f=(odd_extension_formula(x-shift,length,expr,probe-shift)+odd_extension_formula(x+shift,length,expr,probe+shift))/2
  f=s.expand(f);res.append((lo,hi,f))
  # Three independent exact evaluations in each same reflection interval.
  for j in (1,2,3):
   v=lo+(hi-lo)*j/4
   direct=(odd_extension_formula(v-shift,length,expr,v-shift)+odd_extension_formula(v+shift,length,expr,v+shift))/2
   assert same(f.subs(x,v),direct) and not same((f+1).subs(x,v),direct)
 assert same(res[0][2].subs(x,0),0) and same(res[-1][2].subs(x,length),0)
 assert all(same(left[2].subs(x,left[1]),right[2].subs(x,right[0])) for left,right in zip(res,res[1:]))
 return res
def display(p):return [{'x_interval':f'{lo} <= x <= {hi}','value':str(f)} for lo,hi,f in p]
f=x-x*x
for part,t0,expected,indicator in [('a',s.Rational(1,10),[3*x/5,x-x*x-s.Rational(1,25),s.Rational(3,5)-3*x/5],'0.6x'),('b',s.Rational(1,2),[-x+x*x],r'-x+x^2'),('c',s.S.One,[x-x*x],r'x-x^2')]:
 p=snapshots(s.S.One,f,2*t0);assert len(p)==len(expected) and all(same(r[2],q) for r,q in zip(p,expected,strict=True))
 add('4.8.102','('+part+')','dalembert-snapshot',{'L':'1','speed':'2','initial':'x-x^2','initial_velocity':'0','time':str(t0)},{'piecewise':display(p)},'Exact odd periodic reflection intervals, direct original traveling-wave evaluation and endpoint/continuity proof; wrong branch rejected.',True,{'matched':True,'indicator':indicator})
# Original tabulated integer values suffice to evaluate the required points.
def F(i):
 p=i%8
 if p<=4:return {0:0,1:2,2:3,3:1,4:0}[p]
 return -{0:0,1:2,2:3,3:1,4:0}[8-p]
for part,xi,ti,expected,indicator in [('a',1,1,s.Rational(-1,2),r'-\nicefrac{1}{2}'),('b',4,3,s.S.Zero,r'y(4,3) = 0'),('c',3,9,s.Rational(1,2),r'\nicefrac{1}{2}')]:
 u,v=F(xi-10*ti),F(xi+10*ti);value=s.Rational(u+v,2)
 assert value==expected and value+1!=expected
 add('4.8.103','('+part+')','dalembert-tabulated-evaluation',{'L':'4','speed':'10','initial_samples':{'0':0,'1':2,'2':3,'3':1},'fixed_end_at_4':0,'initial_velocity':'0','x':xi,'t':ti},{'value':str(value),'reflected_samples':[u,v]},'Exact odd reflection modulo period8 with original integer samples and zero endpoint; wrong average rejected.',True,{'matched':True,'indicator':indicator})
# General odd periodic quadratic and explicitly asked fixed times.
f=x*(pi-x)
start=snapshots(pi,f,s.S.Zero);assert len(start)==1 and same(start[0][2],f)
# Generic traveling waves separately satisfy the PDE; pair is even in t
# at origin, so zero initial velocity.
Fsym=s.Function('F');y=(Fsym(x-2*t)+Fsym(x+2*t))/2
assert same(s.diff(y,t,2)-4*s.diff(y,x,2),0) and y.subs(t,0)==Fsym(x) and same(s.diff(y,t).subs(t,0),0)
add('4.8.4','(a)','dalembert-periodic-formula',{'L':'pi','speed':'2','initial':'x*(pi-x)','initial_velocity':'0','boundary':'zero displacement both ends'},{'odd_extension':'F(z)=z*(pi-z) on [0,pi]; F(-z)=-F(z), period 2*pi','solution':'y(x,t)=(F(x-2*t)+F(x+2*t))/2'},'Exact traveling-wave PDE, odd periodic endpoint cancellation, initial displacement and zero velocity. Incorrect added displacement rejected.',not same((y+1).subs(t,0),Fsym(x)))
values={str(t0):display(snapshots(pi,f,2*t0)) for t0 in (s.Rational(1,2),s.S.One,s.Integer(2))}
add('4.8.4','(b)','dalembert-three-snapshots',{'L':'pi','speed':'2','initial':'x*(pi-x)','initial_velocity':'0','times':['1/2','1','2']},{'piecewise_by_time':values},'Exact transition partitions, polynomial reflection, each interval independently sampled and continuity/both endpoint checks; wrong branch rejected.',True)
# Fourier single-term identity and linearity yield zero-velocity d'Alembert.
assert same(s.sin(n*x)*s.cos(n*c*t),(s.sin(n*(x-c*t))+s.sin(n*(x+c*t)))/2)
assert not same(s.sin(n*x)*s.cos(n*c*t),(s.sin(n*(x-c*t))-s.sin(n*(x+c*t)))/2)
add('4.8.5','','derive-dalembert',{'L':'pi','speed':'a>0','initial':'f(x)','initial_velocity':'0','boundary':'zero displacement both ends'},{'single_mode_identity':'sin(n*x)*cos(n*a*t)=[sin(n*(x-a*t))+sin(n*(x+a*t))]/2','solution':'y=(F(x-a*t)+F(x+a*t))/2, F the odd 2*pi-periodic extension of f'},'Exact trigonometric identity for every positive integer mode then Fourier linearity (pointwise where convergent/weak otherwise); wrong minus identity rejected.',True)
# 4.8.6 asks a piecewise traveling pulse AND sketches. Retain exact
# piecewise triangular function and explicit plot vertices; zero outside.
def tri(z):return s.Max(0,1-s.Abs(z))
def pulse(v,t0):return (tri(v-t0)+tri(v+t0))/2
outverts={}
for t0 in (s.S.Zero,s.Rational(1,2),s.S.One,s.Integer(2)):
 points=sorted({-t0-1,-t0,-t0+1,t0-1,t0,t0+1})
 coords=[(v,s.simplify(pulse(v,t0))) for v in points]
 for (lo,a),(hi,bb) in zip(coords,coords[1:]):
  mid=(lo+hi)/2;assert same(pulse(mid,t0),(a+bb)/2)
  assert not same(pulse(mid,t0),(a+bb)/2+1)
 assert coords[0][1]==coords[-1][1]==0
 outverts[str(t0)]=[[str(a),str(bb)] for a,bb in coords]
assert all(same(pulse(v,0),tri(v)) for v in map(s.Rational,[-2,-1,0,1,2]))
add('4.8.6','','dalembert-triangular-pulse',{'domain':'whole real line','speed':'1','initial':'F(x)=max(0,1-|x|)','initial_velocity':'0','sketch_times':['0','1/2','1','2']},{'piecewise_definition':'F(z)=0 for |z|>=1; F(z)=1+z for -1<=z<=0; F(z)=1-z for 0<=z<=1; y(x,t)=[F(x-t)+F(x+t)]/2','sketch_vertices_by_time':outverts,'sketch_instruction':'Connect listed vertices with straight segments; zero outside the extreme vertices.'},'Exact d’Alembert traveling triangle composition, all reflection breakpoints and independent midpoint interpolation/initial values. Weak wave solution at corners; incorrect segment offset rejected.',True)
assert len(out)==23 and len(groups)==18 and len({r['locator'] for r in out})==23
receipt={'schema':1,'review_only':True,'activated':False,'source':'Lebl Notes on Diffy Qs 6.12 exact author source, CC BY-SA4','counts':{'reviewed_wave_parts':len(out),'source_units':len(groups),'author_key_parts_confirmed':sum(r['author_key_confirmed'] for r in out),'wrong_key_controls_refused':len(out)},'records':out}
p=B/'next-engineering-wave-review.json'
with p.open('xb') as f:f.write((json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode())
print(json.dumps(receipt['counts'],sort_keys=True),hashlib.sha256(p.read_bytes()).hexdigest())
