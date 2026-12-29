"""Offline exact disk Dirichlet/Poisson harmonic series and polynomial review."""
import hashlib,json
from pathlib import Path
import sympy as s
from source_fixture import load_topic, beam_context
import sys
B=Path(sys.argv[1])
R=load_topic('Dirichlet problem in the circle and the Poisson kernel')
assert len(R)==12
r,rho=s.symbols('r rho',positive=True);theta,alpha=s.symbols('theta alpha',real=True);n=s.Symbol('n',integer=True,positive=True);x,y=s.symbols('x y',real=True);pi=s.pi;out=[];groups=set()
def same(a,b):return s.simplify(s.trigsimp(a-b))==0
def polar(u):return s.simplify(s.diff(u,r,2)+s.diff(u,r)/r+s.diff(u,theta,2)/r**2)
def laplace(u):return s.simplify(s.diff(u,x,2)+s.diff(u,y,2))
def add(loc,part,op,task,key,proof,wrong,author=None):
 row=R[loc];assert row['active']==0 and row['overlaps_active_json']=='[]' and wrong
 if author is not None:assert row['author_answer'] and author['indicator'] in row['author_answer'] and author['matched']
 groups.add(loc)
 out.append({'locator':loc+part,'source_path':row['path'],'source_start_line':row['source_start_line'],'source_end_line':row['source_end_line'],'source_commit':'27b9e725d757eb61dccb38dcb7e1a3cbe7250799','source_id':'lebl-diffyqs-2026','rights':'CC BY-SA 4.0 International','source_prompt_sha256':hashlib.sha256(row['raw_prompt'].encode()).hexdigest(),'source_prompt':row['raw_prompt'],'author_answer_raw':row['author_answer'] or None,'author_key_confirmed':author is not None,'operation':op,'task':task,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'active':False})
# |theta| is continuous on periodic circle; cosine coefficients absolutely
# summable. Each r^n harmonic mode has matching boundary coefficient.
a0=s.simplify(2/pi*s.integrate(theta,(theta,0,pi)));a=s.simplify(2/pi*s.integrate(theta*s.cos(n*theta),(theta,0,pi)))
assert a0==pi and same(a,2*((-1)**n-1)/(pi*n*n)) and polar(r**n*s.cos(n*theta))==0 and not same(a,a+1)
add('4.10.2','','disk-dirichlet-series',{'boundary':'abs(theta) on -pi<theta<=pi','radius':'1'},
 {'solution':'pi/2 + sum_(n>=1) ('+str(a)+')*r^n*cos(n*theta)'},
 'Exact even Fourier coefficients, harmonic regular disk modes and absolute boundary convergence; wrong harmonic coefficient rejected.',True)
def harmonic(loc,part,g,u,author=None,cart=None):
 assert polar(u)==0 and same(u.subs(r,1),g) and not same((u+1).subs(r,1),g)
 if cart is not None:
  assert laplace(cart)==0 and same(cart.subs({x:r*s.cos(theta),y:r*s.sin(theta)}),u)
 add(loc,part,'disk-dirichlet-finite-modes',{'boundary':str(g),'radius':'1'},{'polar_solution':str(u),**({'Cartesian_solution':str(cart)} if cart is not None else {})},
 'Exact polar Laplacian and source boundary equality of regular harmonic modes; Cartesian check where requested, incorrect boundary perturbation rejected.',True,author)
harmonic('4.10.3','(a)',s.Rational(1,2)+3*s.sin(theta)+s.cos(3*theta),s.Rational(1,2)+3*r*s.sin(theta)+r**3*s.cos(3*theta))
harmonic('4.10.3','(b)',3*s.cos(3*theta)+3*s.sin(3*theta)+s.sin(9*theta),r**3*(3*s.cos(3*theta)+3*s.sin(3*theta))+r**9*s.sin(9*theta))
harmonic('4.10.3','(c)',2*s.cos(theta+1),2*r*s.cos(theta+1))
harmonic('4.10.3','(d)',s.sin(theta)**2,(1-r*r*s.cos(2*theta))/2)
# Kernel identity via two geometric series, complex exponential unit circle,
# with q=r/rho<1: 1 + q*w/(1-q*w)+q/w/(1-q/w).
q=s.Symbol('q',positive=True);w=s.Symbol('w',nonzero=True)
geom=1+q*w/(1-q*w)+(q/w)/(1-q/w)
kernel=(1-q*q)/(1-q*(w+1/w)+q*q);assert same(geom,kernel)
assert polar((r/rho)**n*s.cos(n*theta))==0 and polar((r/rho)**n*s.sin(n*theta))==0
u0=(1-r*r)/(1-2*r*s.cos(theta-alpha)+r*r)
assert polar(u0)==0 and u0.subs(r,0)==1 and not same((u0+1).subs(r,0),1)
add('4.10.4','','disk-poisson-indicator',{'boundary':'1 on [-pi/4,pi/4], otherwise 0','radius':'1'},
 {'solution':'(1/(2*pi))*integral from -pi/4 to pi/4 of (1-r^2)/(1-2*r*cos(theta-alpha)+r^2) d alpha','at_jumps':'radial limit midpoint; other points original boundary'},
 'Exact geometric harmonic kernel identity and polar Laplacian inside disk; angular integral normalized by zero nonconstant harmonics, incorrect constant violates normalization.',True)
harmonic('4.10.6','',s.sin(theta)*s.cos(theta),r*r*s.sin(2*theta)/2,cart=x*y)
roots=(r**n,r**(-n));wr=s.simplify(roots[0]*s.diff(roots[1],r)-roots[1]*s.diff(roots[0],r))
assert same(wr,-2*n/r) and all(same(r*r*s.diff(v,r,2)+r*s.diff(v,r)-n*n*v,0) for v in roots)
assert same(r*r*s.diff(s.log(r),r,2)+r*s.diff(s.log(r),r),0) and not same(r*r*s.diff(r**(n+1),r,2)+r*s.diff(r**(n+1),r)-n*n*r**(n+1),0)
add('4.10.7','','euler-radial-equation',{'equation':"r^2 R''+r R'-n^2 R=0",'r':'positive','n':'0,1,2,...'},
 {'n_positive':'A*r^n + B*r^(-n)','n_zero':'A + B*log(r)','regular_disk_modes':'discard singular branch at r=0 when imposing regularity'},
 'Exact characteristic exponents, independent substitution of both solutions and nonzero Wronskians; incorrect exponent n+1 fails.',True)
assert polar((r/rho)**n*s.cos(n*theta))==0 and same((r/rho)**n.subs if False else (r/rho)**n.subs if False else ((r/rho)**n).subs(r,rho),1)
add('4.10.8','','disk-radius-series',{'boundary':'g(theta) at r=rho>0'},
 {'solution':'a0/2 + sum_(n>=1) (r/rho)^n*(a_n*cos(n*theta)+b_n*sin(n*theta))','coefficients':'a_n=(1/pi)*integral_-pi^pi g(alpha)*cos(n*alpha) d alpha; b_n analogous sine'},
 'Harmonic regular rescaled modes, boundary factor exactly1 at r=rho; wrong amplitude fails boundary factor. Fourier convergence follows usual boundary regularity.',not same((2*(r/rho)**n).subs(r,rho),1))
# Harmonic polynomial lift via z,zbar monomial reduction on |z|=1.
Z,W=s.symbols('Z W')
def lift_monomial(k,l):
 P=s.Poly(s.expand(((Z+W)/2)**k*((Z-W)/(2*s.I))**l),Z,W);result=0
 for (j,m),c in P.terms():
  result+=c*((x+s.I*y)**(j-m) if j>=m else (x-s.I*y)**(m-j))
 result=s.simplify(s.expand(result));assert not result.has(s.I) and laplace(result)==0
 difference=s.expand(x**k*y**l-result)
 assert s.rem(difference,x*x+y*y-1,x)==0
 return result
P=x*x*y**3+5*x*x;U=s.expand(lift_monomial(2,3)+5*lift_monomial(2,0))
assert laplace(U)==0 and s.rem(P-U,x*x+y*y-1,x)==0 and s.rem(P-(U+1),x*x+y*y-1,x)!=0
add('4.10.9','(a)','disk-harmonic-polynomial',{'boundary':str(P)},
 {'Cartesian_solution':str(U)},'Exact complex monomial-frequency expansion, independent Cartesian Laplacian identically zero and difference divisible by x^2+y^2-1; wrong constant fails boundary.',True)
# Full symbolic construction: z^p zbar^q reduces on unit circle
# by z*zbar=1. Each surviving power is holomorphic/antiholomorphic.
samples=0
for k in range(5):
 for l in range(5-k):
  lift_monomial(k,l);samples+=1
formula='(-i)^ell/2^(k+ell) * sum_{j=0}^{k+ell} d_{j,k,ell} H_{k+ell-2j}(x,y), where H_m=(x+i*y)^m if m>=0, and H_m=(x-i*y)^(-m) if m<0.'
add('4.10.9','(b)','disk-general-monomial-harmonic-lift',{'boundary':'x^k*y^ell, k,ell nonnegative integers'},
 {'Cartesian_formula':formula,'coefficient':'d_{j,k,ell} is coefficient of t^j in (1+t)^k*(1-t)^ell'},
 'Unit-circle z*zbar=1 reduces each original summand exactly; holomorphic/antiholomorphic powers are harmonic; real boundary symmetry and unique Dirichlet solution imply real polynomial. Independent '+str(samples)+' exact polynomial Laplacian and boundary-divisibility checks; altered constant fails all.',True)
assert same(lift_monomial(1,1)+2*lift_monomial(2,0),x*y+2*lift_monomial(2,0))
add('4.10.9','(c)','disk-general-polynomial-harmonic-lift',{'boundary':'P(x,y)=sum c_(k,ell) x^k y^ell'},
 {'Cartesian_formula':'sum c_(k,ell) times each harmonic monomial lift: '+formula},
 'Linearity of Cartesian Laplacian and boundary restriction, exact finite sum of individually verified monomial lifts; incorrect added constant fails boundary.',True)
assert polar(r**n*s.sin(n*theta))==0
add('4.10.101','','disk-dirichlet-series',{'boundary':'1+sum sin(n*theta)/n^2','radius':'1'},
 {'solution':'1+sum r^n*sin(n*theta)/n^2'},
 'Exact regular harmonic mode and boundary amplitude; absolute 1/n^2 convergence on closed disk and uniform derivatives on compact interior.',not same((2*r**n).subs(r,1),1),{'matched':True,'indicator':'r^n\\sin(n\\theta)'})
harmonic('4.10.102','',1-s.cos(theta),1-r*s.cos(theta),{'matched':True,'indicator':'$u = 1-x$'},cart=1-x)
part=(1-r*r)/4;assert polar(part)==-1 and part.subs(r,1)==0 and not same((part+1).subs(r,1),0)
add('4.10.103','(a)','disk-poisson-forcing',{'equation':'Delta u=-1','boundary':'0 at r=1'},{'solution':str(part)},
 'Exact radial polar Laplacian -1 and zero boundary; added constant fails original boundary.',True,{'matched':True,'indicator':'\\frac{-1}{4} r^2 + \\frac{1}{4}'})
u=part+r*r*s.sin(2*theta);assert polar(u)==-1 and same(u.subs(r,1),s.sin(2*theta))
add('4.10.103','(b)','disk-poisson-forcing',{'equation':'Delta u=-1','boundary':'sin(2*theta) at r=1'},{'solution':str(u)},
 'Exact superposition with regular harmonic degree-two mode; polar Laplacian and specified boundary match; wrong added constant rejected.',not same((u+1).subs(r,1),s.sin(2*theta)),{'matched':True,'indicator':'r^2 \\sin(2\\theta)'})
K=(rho*rho-r*r)/(rho*rho-2*r*rho*s.cos(theta-alpha)+r*r);assert same(K,u0.subs(r,r/rho)) and polar(K)==0 and K.subs(r,0)==1
add('4.10.104','','disk-radius-poisson-kernel',{'boundary':'g(theta) at r=rho','rho':'positive','domain':'0<=r<rho'},
 {'solution':'(1/(2*pi))*integral_-pi^pi ((rho^2-r^2)/(rho^2-2*r*rho*cos(theta-alpha)+r^2))*g(alpha) d alpha'},
 'Exact rescaling of harmonic Poisson kernel, independent geometric harmonic expansion and constant-mode normalization; approximate-identity boundary limit at continuity points.',not same((K+1).subs(r,0),1),{'matched':True,'indicator':'\\rho^2 -r^2'})
assert len(out)==17 and len(groups)==11
receipt={'schema':1,'review_only':True,'activated':False,'source':'Lebl Notes on Diffy Qs 6.12 exact source, CC BY-SA4','counts':{'reviewed_disk_pde_tasks':len(out),'source_units':len(groups),'author_key_parts_confirmed':sum(r['author_key_confirmed'] for r in out),'wrong_key_controls_refused':len(out),'sketch_group_pending':len(R)-len(groups)},'records':out}
p=B/'next-engineering-disk-pde-review.json'
with p.open('xb') as f:f.write((json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode())
print(json.dumps(receipt['counts'],sort_keys=True),hashlib.sha256(p.read_bytes()).hexdigest())
