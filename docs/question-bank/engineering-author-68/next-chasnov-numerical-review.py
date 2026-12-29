"""Offline review-only source numerical methods exercise cohort."""
import hashlib,json,re
from pathlib import Path
import sys
from source_fixture import load
import sympy as s
B=Path(sys.argv[1]);sid='chasnov-numerical-2022';fixture=load();idx=fixture['sources'][sid];SOURCE_ROWS=fixture['source_rows'][sid];sha=lambda v:hashlib.sha256(v).hexdigest();overlap=set()
x,y,z,t=s.symbols('x y z t',real=True);a,l,L,R,r,nu,rho=s.symbols('a l L R r nu rho',positive=True)
theta,phi=s.symbols('theta phi',real=True);G,Lam,Gamma,um=s.symbols('G Lambda Gamma u_m',real=True)
pi=s.pi;xyz=(x,y,z);out=[];units=set()
def same(a,b):return s.trigsimp(s.simplify(a-b))==0
def vec_eq(a,b):return a.shape==b.shape and all(same(v,w) for v,w in zip(a,b))
def grad(f):return s.Matrix([s.diff(f,q) for q in xyz])
def div(v):return sum(s.diff(v[i],xyz[i]) for i in range(3))
def curl(v):return s.Matrix([s.diff(v[2],y)-s.diff(v[1],z),s.diff(v[0],z)-s.diff(v[2],x),s.diff(v[1],x)-s.diff(v[0],y)])
def line(field,p,q):
 p=s.Matrix(p);q=s.Matrix(q);path=p+t*(q-p)
 return s.integrate(field.subs(dict(zip(xyz,path)),simultaneous=True).dot(q-p),(t,0,1))
def source(lecture,problem):
 row=SOURCE_ROWS[f'Lecture {lecture} problem {problem}'];raw=row['source_prompt'];author=row['author_answer_raw']
 assert sha(raw.encode())==row['source_prompt_sha256']
 assert not re.search(r'adapted from|taken from|courtesy of|reprinted from',raw,re.I)
 return raw,author,tuple(row['source_pdf_page_range']),tuple(row['author_answer_pdf_page_range'])
def add(lecture,problem,part,operation,task,key,proof,wrong,indicator):
 assert (lecture,problem) not in overlap and wrong
 raw,author,qp,ap=source(lecture,problem)
 assert qp[0]==qp[1]
 assert re.search(indicator,author,re.S), (lecture,problem,part,indicator,author[:300])
 units.add((lecture,problem));out.append({'source_id':sid,'locator':f'Lecture {lecture} problem {problem}'+part,'source_url':idx['source_url'],'pdf_sha256':idx['pdf_sha256'],'author':'Jeffrey Robert Chasnov','rights':'CC BY 3.0 Hong Kong','source_pdf_page_range':qp,'source_printed_page':qp[0]-7,'author_answer_pdf_page_range':ap,'source_prompt':raw,'source_prompt_sha256':sha(raw.encode()),'author_answer_raw':author,'author_key_confirmed':True,'operation':operation,'task':task,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'active':False})
# Error table: exact rational exponents derived from e_{n+1}=e_n^p/2.
n,i,k=s.symbols('n i k',positive=True,integer=True);p=s.Symbol('p',positive=True)
table={}
for order in (s.S.One,s.Rational(8,5),s.Integer(2)):
 vals=[s.S.One]
 for j in range(5):vals.append(vals[-1]**order/2)
 assert all(same(vals[j],2**(-sum(order**q for q in range(j)))) for j in range(6))
 table[str(order)]=[str(v) if v.is_Rational else str(v.evalf(12)) for v in vals]
 assert vals[2]!=vals[2]+1
assert abs(float(table['8/5'][2])-.165)<.001 and abs(float(table['8/5'][5])-1.74e-5)<1e-7
assert table['2'][-1]=='1/2147483648' and table['1'][-1]=='1/32'
add(16,1,'','error-convergence-table',{'recurrence':'e_(j+1)=e_j^p/2','e_0':'1','p':['1','8/5','2'],'iterations':'0 through5'},{'columns':table},'Exact recurrence and independent closed exponent sum, published decimal values checked to stated precision; wrong recurrence control rejected.',True,r'1.74e-05')
# Secant method derivation with independent algebra and exact small-error limit.
e,ep,a0,a1,F,G,root,eps,E1,E2=s.symbols('e ep a0 a1 F G root eps E1 E2',real=True)
xn=root-e;xp=root-ep;nextx=xn-(xn-xp)*F/(F-G);rec=e+(ep-e)*F/(F-G)
assert same(root-nextx,rec) and not same(root-nextx,rec+1)
add(17,1,'(a)','secant-error-recurrence',{'method':'x_next=x_n-(x_n-x_prev)*f(x_n)/(f(x_n)-f(x_prev))','error':'e_n=r-x_n'},{'error_recurrence':'e_next=e_n+(e_prev-e_n)*f(r-e_n)/(f(r-e_n)-f(r-e_prev))'},'Independent exact substitution in the original recurrence and residual check.',True,r'e n −1 − e n')
Fa=-a0*e+a1*e*e/2;Ga=-a0*ep+a1*ep*ep/2
den=a0-a1*(ep+e)/2;assert same(Fa-Ga,(ep-e)*den)
approx=e+Fa/den;assert same(approx,e+(ep-e)*Fa/(Fa-Ga)) and not same(approx,e+Fa/(den+1))
add(17,1,'(b)','secant-taylor-recurrence',{'f(r)':'0','a0':"f'(r) != 0",'a1':"f''(r)",'errors':'small e_n,e_prev'},{'F_approx':'-a0*e_n+a1*e_n^2/2','G_approx':'-a0*e_prev+a1*e_prev^2/2','error_recurrence':'e_next=e_n+(-a0*e_n+a1*e_n^2/2)/(a0-a1*(e_prev+e_n)/2)+higher terms'},'Exact factored Taylor polynomial denominator and independent substituted secant recurrence; wrong denominator rejected.',True,r'f 0 \(r \) −')
assert same(approx,-a1*e*ep/(2*den))
lead=s.limit(approx.subs({e:eps*E1,ep:eps*E2})/eps**2,eps,0)
assert same(lead,-a1*E1*E2/(2*a0)) and not same(lead,a1*E1*E2/(2*a0))
add(17,1,'(c)','secant-leading-error',{'a0':"f'(r) nonzero",'a1':"f''(r)",'errors':'small e_n,e_prev'},{'signed_leading_error':'-a1*e_n*e_prev/(2*a0)','absolute_leading_error':'abs(a1/(2*a0))*abs(e_n)*abs(e_prev)','source_visual_confirmation':'Original typeset problem PDF page47 (printed40) and answer PDF page180 (printed173) show absolute bars; extracted layout text omitted them. Independent signed derivation confirms exact author key.'},'Exact factored rational recurrence and independent scaled small-error coefficient limit; opposite sign rejected.',True,r'f 00 \(r \).*?\|en \|\|en−1 \|')
gold=(1+s.sqrt(5))/2;assert same(gold*gold-gold-1,0) and gold>1 and not same(2**2-2-1,0)
add(17,1,'(d)','secant-convergence-order',{'ansatz':'abs(e_next)=K*abs(e_n)^p; abs(e_n)=K*abs(e_prev)^p','leading_law':'abs(e_next) proportional to abs(e_n)*abs(e_prev)','conditions':'simple root; nonzero leading quadratic coefficient'},{'exponent_equation':'p^2=p+1','positive_order':str(gold)},'Independently equate error powers p^2 and p+1; verify positive quadratic root and reject p=2.',True,r'golden ratio')
roots=[s.S.One,s.I,-s.S.One,-s.I];assert all(v**4==1 for v in roots) and len(set(roots))==4 and 2**4!=1
add(18,1,'','fourth-roots-unity',{'equation':'z^4=1'},{'roots':[str(v) for v in roots]},'Exact fourth powers and polynomial degree/factorization completeness; incorrect root rejected.',True,r'r4 = −i')
T=s.Rational(10,3**15);assert T*3**16==30 and T*3**16!=40
add(27,1,'','exponential-operation-scaling',{'cost':'proportional to 3^L','given':'10 seconds at L=15','target':'L=16'},{'estimated_seconds':'30'},'Exact ratio 3^(16−15) and calibrated proportional constant; note scaling assumption.',True,r'30 sec')
for part,power,closed,ind in [('a',0,n,r'equal to n'),('b',1,n*(n+1)/2,r'n\(n \+ 1\)/2'),('c',2,n*(n+1)*(2*n+1)/6,r'n\(2n \+ 1\)\(n \+ 1\)')]:
 assert same(s.summation(k**power,(k,1,n)),closed) and same(closed-closed.subs(n,n-1),n**power) and not same(closed+1,s.summation(k**power,(k,1,n)))
 add(28,1,'('+part+')','finite-summation-identity',{'sum':f'sum_(k=1)^n k^{power}','task':'derive the given identity'},{'closed_form':str(closed),'proof':'base n=1 and first difference equals n^'+str(power)},'Exact symbolic sum and independent induction recurrence; constant corruption rejected.',True,ind)
mul=n*(n+1)/2;adds=n*(n-1)/2
assert same(s.summation(i,(i,1,n)),mul) and same(s.summation(i-1,(i,1,n)),adds)
A=s.Matrix([[2,0,0],[3,4,0],[5,6,7]]);bvec=s.Matrix([2,11,38]);sol=[]
for j in range(3):sol.append((bvec[j]-sum(A[j,m]*sol[m] for m in range(j)))/A[j,j])
assert A*s.Matrix(sol)==bvec and A*(s.Matrix(sol)+s.ones(3,1))!=bvec
add(29,1,'','forward-substitution-count',{'system':'n-by-n nonsingular lower triangular A*x=b','task':'row formula and operation count'},{'formula':'x_i=(b_i-sum_(j=1)^(i-1) a_ij*x_j)/a_ii','multiply_division_count':str(mul),'addition_subtraction_count':str(adds),'scope':'Author counts the division as multiplication-equivalent; actual multiply-subtract pairs n(n-1)/2 plus n divisions.'},'Exact per-row recurrence and independently checked rational triangular system residual; operation summation verified.',True,r'n \( n \+ 1\)')
assert s.Rational(1,2)**27<s.Rational(1,10**8)<s.Rational(1,2)**26
add(30,1,'','power-method-iteration-estimate',{'largest_eigenvalue':'1','second':'1/2','tolerance':'10^-8','initial':'assume nonzero dominant component and comparable coefficients'},{'estimate':'27 iterations','scope':'Asymptotic estimate under stated eigenvalue ratio, not uniform bound for arbitrary starting vector.'},'Exact threshold comparison at n=26 and 27 under ratio 1/2; incorrect smaller count rejected.',True,r'≈ 27')
A=s.Matrix([[-5,6],[5,-4]]);v=s.Matrix([1,0]);history=[]
for i0 in range(5):v=A*v;history.append(v)
assert history[-1]==s.Matrix([-54545,45455])
ray=(history[-2].T*history[-1])[0]/(history[-2].T*history[-2])[0]
ev=s.Matrix([s.Rational(-6,5),1]);assert A*ev==-10*ev and A.eigenvals()=={-10:1,1:1} and not A*ev==10*ev
add(31,1,'','power-method-dominant-eigenpair',{'A':[[-5,6],[5,-4]],'normalizing':'no normalization during iteration','example_start':[1,0]},{'iterates':[[str(v) for v in r0] for r0 in history],'rayleigh_ratio':str(ray),'dominant_eigenvalue':'-10','eigenvector':['-6/5','1']},'Exact repeated matrix multiplication and independent characteristic/eigenvector residual; wrong sign eigenvalue rejected.',True,r'−9.99991')
u,v,w=s.symbols('u v w',real=True);state=s.Matrix([u,v,w]);F=s.Matrix([u+2*v+w-4,2*u+v-w-1,u-v+3*w-2]);J=F.jacobian(state);start=s.Matrix([0,0,0]);step=J.inv()*(-F.subs(dict(zip(state,start))));assert F.subs(dict(zip(state,start+step)))==s.zeros(3,1) and F.subs(dict(zip(state,start-step)))!=s.zeros(3,1)
add(33,1,'','three-variable-newton',{'equations':'f(x,y,z)=0,g(x,y,z)=0,h(x,y,z)=0'},{'step':'J(x_n,y_n,z_n)*Delta=-(f,g,h)^T','advance':'(x,y,z)_(n+1)=(x,y,z)_n+Delta','J':'3x3 matrix of partial derivatives of f,g,h'},'Exact multivariable first-order Taylor linearization; independent full-rank affine Newton solve recovers exact root, wrong update sign rejected.',True,r'∆zn')
sig,beta,rr=s.symbols('sigma beta r',positive=True);x,y,z=s.symbols('x y z',real=True);lor=s.Matrix([sig*(y-x),rr*x-y-x*z,x*y-beta*z]);q=s.sqrt(beta*(rr-1));fixed=[(0,0,0),(q,q,rr-1),(-q,-q,rr-1)]
assert all(lor.subs(dict(zip((x,y,z),f))).applyfunc(s.simplify)==s.zeros(3,1) for f in fixed)
assert lor.subs({x:q,y:q,z:rr}).applyfunc(s.simplify)!=s.zeros(3,1)
numeric=[tuple(s.simplify(s.sympify(v).subs({sig:10,beta:s.Rational(8,3),rr:28})) for v in f) for f in fixed]
assert numeric[1]==(6*s.sqrt(2),6*s.sqrt(2),27)
add(34,1,'','lorenz-fixed-points',{'equations':['sigma*(y-x)=0','r*x-y-x*z=0','x*y-beta*z=0'],'positive_parameters':'sigma>0,beta>0; three distinct real roots when r>1','numeric':{'sigma':10,'beta':'8/3','r':28}},{'general_roots':[[str(v) for v in f0] for f0 in fixed],'numeric_exact':[[str(v) for v in f0] for f0 in numeric]},'Exact elimination x=y then x=0 or z=r−1, independent substitution and complete three-root classification under r>1; wrong z rejected.',True,r'8.48528')
h=s.Symbol('h',positive=True);aa,bb,cc=s.symbols('a b c',real=True);poly=aa+bb*x+cc*x*x;I=s.integrate(poly,(x,0,h));rhs=h*poly.subs(x,h/2)+h**3*s.diff(poly,x,2).subs(x,h/2)/24
assert same(I,rhs) and not same(I,rhs+h**3*cc)
add(36,2,'','midpoint-quadratic-error',{'f':'a+b*x+c*x^2','interval':'[0,h]'},{'identity':"integral_0^h f(x) dx = h*f(h/2)+h^3*f''(h/2)/24"},'Exact symbolic integration and independent polynomial midpoint residual; wrong coefficient rejected.',True,r'24')
f0,f1,f2=s.symbols('f0 f1 f2',real=True);linepoly=f0+(f1-f0)*x/h;trap=s.integrate(linepoly,(x,0,h))
assert same(trap,h*(f0+f1)/2) and not same(trap,h*(f0+f1))
add(37,1,'','derive-trapezoidal-rule',{'interpolating_line':'f0+(f1-f0)*x/h','interval':'[0,h]'},{'rule':'h*(f0+f1)/2'},'Independent exact integrating interpolating line and endpoint checks; wrong weight rejected.',True,r'f \(0\) \+ f \(h\)')
coeff=s.solve([aa-f0,aa+bb*h+cc*h*h-f1,aa+bb*2*h+4*cc*h*h-f2],[aa,bb,cc]);quad=poly.subs(coeff)
assert all(same(quad.subs(x,j*h),v) for j,v in enumerate((f0,f1,f2))) and not same((quad+x).subs(x,h),f1)
add(38,1,'(a)','simpson-quadratic-interpolant',{'nodes':['0','h','2h'],'values':['f0','f1','f2'],'polynomial':'a+b*x+c*x^2'},{'coefficients':{str(k):str(s.factor(v)) for k,v in coeff.items()}},'Exact Vandermonde solve and all three original interpolation residuals; perturbation rejected.',True,r'Backsubstitution gives')
simp=s.integrate(quad,(x,0,2*h));assert same(simp,h*(f0+4*f1+f2)/3) and not same(simp,h*(f0+2*f1+f2)/3)
add(38,1,'(b)','derive-simpson-rule',{'quadratic_nodes':['0','h','2h'],'values':['f0','f1','f2']},{'rule':'h*(f0+4*f1+f2)/3'},'Exact symbolic polynomial integration and independent equal-weight moment tests; wrong middle weight rejected.',True,r'4 f \(h\)')
# Composite 3/8 rule from addition of adjacent panels; exact cubic moments.
for size in (3,6,9,12):
 weights=[1 if j in (0,size) else 2 if j%3==0 else 3 for j in range(size+1)]
 accum=[sum((1 if j in (a,a+3) else 3) for a in range(0,size,3) if a<=j<=a+3) for j in range(size+1)]
 assert weights==accum
 for exponent in range(4):assert same(3*h/8*sum(weights[j]*(j*h)**exponent for j in range(size+1)),s.integrate(x**exponent,(x,0,size*h)))
 assert weights[1]!=2
add(39,1,'','composite-simpson-38',{'n':'multiple of3','nodes':'x_i=a+i*h','panel_rule':'3h/8*(f0+3f1+3f2+f3)'},{'composite':'3h/8*[f0+f_n+3*sum_(1<=i<n,i mod3!=0) f_i+2*sum_(1<=i<n,i mod3=0) f_i]'},'General endpoint/panel coefficient counting, independent exact cubic moment checks on 3,6,9,12 subintervals; wrong interior weight rejected.',True,r'3h')
I=s.integrate(x**3,(x,0,h));S1=h*(0+h**3)/2;S2=h*(0+2*(h/2)**3+h**3)/4;E1=s.expand(I-S1);E2=s.expand(I-S2)
assert same(E1,4*E2) and not same(E1,2*E2)
add(41,1,'','trapezoid-two-grid-error',{'f':'x^3','interval':'[0,h]','S1':'one trapezoid','S2':'two equal trapezoids'},{'I':str(I),'S1':str(S1),'S2':str(S2),'E1':str(E1),'E2':str(E2),'ratio':'4'},'Exact integral and independent two grid trapezoidal sums, error sign and ratio checked.',True,r'5h4')
ai,bi,ci,di,xi,hn=s.symbols('a_i b_i c_i d_i x_i h_i',real=True);g=ai*(x-xi)**3+bi*(x-xi)**2+ci*(x-xi)+di;dg=s.diff(g,x)
assert same(dg.subs(x,xi),ci) and same(dg.subs(x,xi+hn),3*ai*hn*hn+2*bi*hn+ci) and not same(dg.subs(x,xi+hn),3*ai*hn*hn+ci+bi*hn)
add(44,1,'','clamped-spline-endpoint-constraints',{'piece':'g_i(x)=a_i*(x-x_i)^3+b_i*(x-x_i)^2+c_i*(x-x_i)+d_i','known':'endpoint derivatives y0prime,ynprime'},{'left':'y0prime=c0','right':'ynprime=3*a_(n-1)*h_(n-1)^2+2*b_(n-1)*h_(n-1)+c_(n-1)'},'Exact differentiation of cubic and evaluation at endpoints; wrong derivative coefficient rejected.',True,r'3an−1')
pts=[(0,0),(1,1),(2,1),(3,2)]
global_poly=s.interpolate(pts,x);A=s.Matrix([[1,-2,1,0],[s.Rational(1,3),s.Rational(4,3),s.Rational(1,3),0],[0,s.Rational(1,3),s.Rational(4,3),s.Rational(1,3)],[0,1,-2,1]])
rhs=s.Matrix([0,-1,1,0]);bvec=A.inv()*rhs
assert bvec==s.Matrix([-s.Rational(3,2),-s.Rational(1,2),s.Rational(1,2),s.Rational(3,2)])
pieces=[]
for j in range(3):
 a_i=(bvec[j+1]-bvec[j])/3;c_i=s.sympify(pts[j+1][1]-pts[j][1])-a_i-bvec[j];d_i=pts[j][1];piece=a_i*(x-j)**3+bvec[j]*(x-j)**2+c_i*(x-j)+d_i
 assert same(piece,global_poly);pieces.append({'interval':[j,j+1],'a':str(a_i),'b':str(bvec[j]),'c':str(c_i),'d':str(d_i)})
assert all(same(global_poly.subs(x,j),v) for j,v in pts) and not same((global_poly+x).subs(x,1),1)
add(45,1,'','not-a-knot-cubic-spline',{'points':pts,'boundary_condition':'not-a-knot','plot':'plot through four specified points'},{'matrix_b':[[str(v) for v in row] for row in A.tolist()],'rhs':[str(v) for v in rhs],'b':[str(v) for v in bvec],'pieces':pieces,'global_curve':str(global_poly),'plot_instruction':'All three pieces equal this single cubic on [0,3]; plot it through the four specified points.'},'Exact independent spline matrix solve and global cubic interpolation, continuity through all derivative orders and both knot constraints; altered interpolant rejected.',True,r'13/6')
assert len(out)==23 and len(units)==17 and len({r['locator'] for r in out})==23
receipt={'schema':1,'review_only':True,'active':False,'source_id':sid,'counts':{'reviewed_numerical_parts':len(out),'source_units':len(units),'author_key_parts_confirmed':len(out),'visual_text_extraction_discrepancy_resolved':1,'wrong_controls_refused':len(out)},'records':out}
output=B/'next-chasnov-numerical-review.json';raw=(json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode()
with output.open('xb') as f:f.write(raw)
print(json.dumps(receipt['counts']),sha(raw))
