"""Offline exact complete source convolution/zero-state ODE review."""
import hashlib,json
from pathlib import Path
import sympy as s
from source_fixture import load_topic, beam_context
import sys
B=Path(sys.argv[1])
R=load_topic('Convolution')
assert len(R)==13
t=s.Symbol('t',positive=True);tau=s.Symbol('tau',nonnegative=True);z=s.Symbol('s',positive=True)
out=[]
def same(a,b):return s.simplify(a-b)==0
def conv(f,g):return s.simplify(s.integrate(f.subs(t,tau)*g.subs(t,t-tau),(tau,0,t)))
def L(f):return s.simplify(s.laplace_transform(f,t,z,noconds=True))
def add(loc,op,operands,key,proof,wrong,author=None):
 row=R[loc];assert row['active']==0 and row['overlaps_active_json']=='[]' and wrong
 if author is not None:assert row['author_answer'] and author['matched'] and author['indicator'] in row['author_answer']
 out.append({'locator':loc,'source_path':row['path'],'source_start_line':row['source_start_line'],'source_end_line':row['source_end_line'],'source_commit':'27b9e725d757eb61dccb38dcb7e1a3cbe7250799','source_id':'lebl-diffyqs-2026','rights':'CC BY-SA 4.0 International','source_prompt_sha256':hashlib.sha256(row['raw_prompt'].encode()).hexdigest(),'source_prompt':row['raw_prompt'],'author_answer_raw':row['author_answer'] or None,'author_key_confirmed':author is not None,'operation':op,'operands':operands,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'active':False})
# Delay step: integrate only 0 <= tau <= t-1; direct Laplace shift.
delay=(t-1)**3/3;g=s.Piecewise((0,t<1),(delay,True));assert same(s.integrate(tau**2,(tau,0,t-1)),delay)
assert same(s.integrate(delay.subs(t,t+1)*s.exp(-z*(t+1)),(t,0,s.oo)),2*s.exp(-z)/z**4)
assert not same(s.diff(delay+1,t),s.diff(delay,t)+1) and delay.subs(t,1)==0 and (delay+1).subs(t,1)!=0
add('6.3.1','causal-convolution',{'f':'t^2','g':'unit step u(t-1)','t_domain':'t>=0'},{'result':'0 for 0<=t<1; (t-1)^3/3 for t>=1'},'Direct causal integration with delayed support, independent exact Laplace shift product, continuity/zero onset rejects wrong constant.',True)
def direct(loc,f,g,expected,author=None):
 integ=conv(f,g);assert same(integ,expected) and same(L(expected),L(f)*L(g)) and not same(expected+1,integ)
 add(loc,'causal-convolution',{'f':str(f),'g':str(g),'t_domain':'t>=0'},{'result':str(expected)},'Independent definite convolution integral and exact product of unilateral Laplace transforms; altered result rejected.',True,author)
direct('6.3.2',t,s.sin(t),t-s.sin(t))
# Zero-state Green kernels are checked on t>=0. With zero data the convolution
# derivative theorem supplies the whole arbitrary forcing solution.
m=s.Symbol('m',positive=True);r1,r2=s.symbols('r1 r2',negative=True);alpha=s.Symbol('alpha',negative=True);beta=s.Symbol('beta',positive=True)
def kernel(loc,coeff,formula,mapping,description,author=None):
 order=len(coeff)-1
 residual=sum(c*s.diff(formula,t,i) for i,c in enumerate(coeff));assert same(residual,0)
 assert all(same(s.diff(formula,t,i).subs(t,0),0) for i in range(order-1));norm=1/coeff[-1];assert same(s.diff(formula,t,order-1).subs(t,0),norm)
 assert not same(s.diff(2*formula,t,order-1).subs(t,0),norm)
 add(loc,'zero-state-ode-convolution',{'differential_operator_coefficients_ascending':[str(c) for c in coeff],'mapping':mapping,'conditions':description,'forcing':'f(t) (as given)'},{'kernel':str(formula),'solution':'integral from 0 to t of f(tau)*g(t-tau) d tau'},'Exact homogeneous kernel differential residual, zero lower initial derivatives, normalized highest boundary derivative; Leibniz differentiation of causal convolution yields forcing. Incorrect doubled impulse normalization rejected.',True,author)
kernel('6.3.3',[m*r1*r2,-m*(r1+r2),m],(s.exp(r1*t)-s.exp(r2*t))/(m*(r1-r2)),{'r1,r2':'(-c +/- sqrt(c^2-4km))/(2m), distinct real negative'},'m,c,k>0 and c^2>4km')
kernel('6.3.4',[m*(alpha**2+beta**2),-2*m*alpha,m],s.exp(alpha*t)*s.sin(beta*t)/(m*beta),{'alpha':'-c/(2m)','beta':'sqrt(4km-c^2)/(2m)'},'m,c,k>0 and c^2<4km')
r=s.Symbol('r',negative=True)
kernel('6.3.5',[m*r*r,-2*m*r,m],t*s.exp(r*t)/m,{'r':'-c/(2m)'},'m,c,k>0 and c^2=4km')
def volterra(loc,g):
 X=s.cancel(L(g)/(1-z/(z*z+1)))
 candidate=s.simplify(s.inverse_laplace_transform(X,z,t))
 assert t in candidate.free_symbols and same(L(candidate),X) and same(L(candidate),L(g)+L(candidate)*z/(z*z+1))
 # h=x-g and h''+h=x'. Check both necessary initial conditions of
 # h=cos*x and uniqueness of the original linear Volterra equation.
 h=candidate-g;assert same(s.diff(h,t,2)+h,s.diff(candidate,t)) and same(h.subs(t,0),0) and same(s.diff(h,t).subs(t,0),candidate.subs(t,0))
 assert not same((candidate+1-g).subs(t,0),0)
 add(loc,'volterra-convolution-equation',{'g':str(g),'kernel':'cos(t)','equation':'x(t)=g(t)+(cos*x)(t)'},{'solution':str(candidate),'laplace_X':str(X)},'Exact rational Laplace equation and independent transformed homogeneous differential identity with original causal initial conditions; wrong starting value rejected.',True)
volterra('6.3.6',s.exp(-t));volterra('6.3.7',s.cos(t))
def inverse(loc,transform,f,g,expected,author=None):
 assert same(conv(f,g),expected) and same(L(f)*L(g),transform) and same(L(expected),transform) and not same(L(expected+1),transform)
 add(loc,'inverse-laplace-by-convolution',{'transform':str(transform),'f':str(f),'g':str(g)},{'inverse':str(expected)},'Exact partial product, direct convolution of inverse factors, independent Laplace of candidate; altered constant rejected.',True,author)
inverse('6.3.8',z/(z*z+4)**2,s.cos(2*t),s.sin(2*t)/2,t*s.sin(2*t)/4)
# Gaussian force specific from source; kernel using homogeneous equation.
g=s.sinh(s.sqrt(2)*t)/s.sqrt(2)
assert same(s.diff(g,t,2)-2*g,0) and g.subs(t,0)==0 and s.diff(g,t).subs(t,0)==1
assert s.diff(2*g,t).subs(t,0)!=1
add('6.3.9','zero-state-ode-convolution',{'operator':"x''-2x",'forcing':'exp(-t^2)','initial':'x(0)=0, x\'(0)=0'},{'kernel':str(g),'solution':'integral from 0 to t of exp(-tau^2)*sinh(sqrt(2)*(t-tau))/sqrt(2) d tau'},'Exact Green-kernel homogeneous derivative and normalized initial derivative; convolution derivative theorem gives source forcing without attempting Gaussian Laplace.',True)
direct('6.3.101',s.cos(t),s.exp(-t),(s.cos(t)+s.sin(t)-s.exp(-t))/2,{'matched':True,'indicator':'\\cos t + \\sin t - e^{-t}'})
inverse('6.3.102',5/(z**4+z*z),5*t,s.sin(t),5*t-5*s.sin(t),{'matched':True,'indicator':'5t-5\\sin t'})
key=(s.sin(t)-t*s.cos(t))/2
assert same(conv(s.sin(t),s.sin(t)),key) and same(s.diff(key,t,2)+key,s.sin(t)) and key.subs(t,0)==0 and s.diff(key,t).subs(t,0)==0
assert not same((key+1).subs(t,0),0)
add('6.3.103','zero-state-ode-convolution',{'operator':"x''+x",'forcing':'sin(t)','initial':'zero value and first derivative'},{'solution':str(key)},'Exact sine convolution, independent original ODE residual and both zero initial values; altered initial value rejected.',True,{'matched':True,'indicator':'\\sin t - t \\cos t'})
kernel('6.3.104',[0,1,0,1],1-s.cos(t),{},'third order x\'\'\'+x\'=f(t), zero initial value/first/second derivative',{'matched':True,'indicator':'1 - \\cos (t-\\tau)'})
assert len(out)==13 and len({r['locator'] for r in out})==13
receipt={'schema':1,'review_only':True,'activated':False,'source':'Lebl Notes on Diffy Qs 6.12 exact source, CC BY-SA4','counts':{'reviewed_convolution_tasks':len(out),'source_units':len(R),'author_key_subparts_confirmed':sum(r['author_key_confirmed'] for r in out),'wrong_key_controls_refused':sum(r['wrong_key_control_refused'] for r in out)},'records':out}
p=B/'next-engineering-convolution-review.json'
with p.open('xb') as f:f.write((json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode())
print(json.dumps(receipt['counts'],sort_keys=True),hashlib.sha256(p.read_bytes()).hexdigest())
