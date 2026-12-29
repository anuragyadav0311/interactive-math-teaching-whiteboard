"""Offline exact causal/distributional impulse and beam deflection review."""
import hashlib,json
from pathlib import Path
import sympy as s
from source_fixture import load_topic, beam_context
import sys
B=Path(sys.argv[1])
R=load_topic('Dirac delta and impulse response')
assert len(R)==13
context,file_hash=beam_context()
assert '-F \\delta(x-a)' in context and 'force is downward' in context and 'length of the beam is 2' in context and 'F=1' in context and 'y(2) = 0' in context
t=s.Symbol('t',positive=True);tau=s.Symbol('tau',nonnegative=True);z=s.Symbol('s',positive=True);x=s.Symbol('x',real=True)
out=[]
def same(a,b):return s.simplify(a-b)==0
def L(y):return s.simplify(s.laplace_transform(y,t,z,noconds=True))
def conv(f,g):return s.simplify(s.integrate(f.subs(t,tau)*g.subs(t,t-tau),(tau,0,t)))
def add(loc,op,operands,key,proof,wrong,author=None,context_receipt=None):
 row=R[loc];assert row['active']==0 and row['overlaps_active_json']=='[]' and wrong
 if author is not None:assert row['author_answer'] and author['indicator'] in row['author_answer'] and author['matched']
 out.append({'locator':loc,'source_path':row['path'],'source_start_line':row['source_start_line'],'source_end_line':row['source_end_line'],'source_commit':'27b9e725d757eb61dccb38dcb7e1a3cbe7250799','source_id':'lebl-diffyqs-2026','rights':'CC BY-SA 4.0 International','source_prompt_sha256':hashlib.sha256(row['raw_prompt'].encode()).hexdigest(),'source_prompt':row['raw_prompt'],'author_answer_raw':row['author_answer'] or None,'author_key_confirmed':author is not None,'operation':op,'operands':operands,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'source_context_receipt':context_receipt,'active':False})
def impulse(loc,coeff,g,amplitude=s.S.One,delay=s.S.Zero,author=None):
 degree=len(coeff)-1;assert same(sum(v*s.diff(g,t,j) for j,v in enumerate(coeff)),0)
 assert all(same(s.diff(g,t,j).subs(t,0),0) for j in range(degree-1))
 jump=amplitude/coeff[-1];assert same(s.diff(g,t,degree-1).subs(t,0),jump)
 assert not same(s.diff(2*g,t,degree-1).subs(t,0),jump)
 polynomial=sum(v*z**j for j,v in enumerate(coeff));assert same(L(g)*polynomial,amplitude)
 add(loc,'causal-impulse-response',{'operator_coefficients_ascending':[str(v) for v in coeff],'amplitude':str(amplitude),'delay':str(delay),'initial_convention':'zero pre-impulse left limits, not impossible post-impulse derivative zero'},
 {'causal_solution':'0 before t='+str(delay)+'; '+str(g.subs(t,t-delay))+' after impulse','jump_in_order_'+str(degree-1):str(jump)},
 'Exact homogeneous residual for positive time, lower derivative continuity and normalized highest derivative jump (distributional delta); independent unilateral transform. Incorrect doubled jump rejected.',True,author)
impulse('6.4.1',[1,1,1],2/s.sqrt(3)*s.exp(-t/2)*s.sin(s.sqrt(3)*t/2))
impulse('6.4.2',[1,2,1],t*s.exp(-t))
impulse('6.4.3',[4,0,1],2*s.sin(2*t),s.Integer(4),s.S.One)
g=t*s.exp(-t);key=conv(t*t,g)
assert same(L(key),2/(z**3*(z+1)**2)) and same(s.diff(key,t,2)+2*s.diff(key,t)+key,t*t) and key.subs(t,0)==0 and s.diff(key,t).subs(t,0)==0 and not same((key+1).subs(t,0),0)
add('6.4.5','given-impulse-forced-response',{'impulse':'t*exp(-t)','forcing':'t^2','initial':'zero pre-response'},{'solution':str(key)},'Exact convolution with given causal impulse response, independent original transfer product and zero-state ODE residual; wrong initial value rejected.',True)
# Unilateral Laplace of unit delta at origin is 1; shifted delta exp(-s*a).
def distribution_inverse(loc,F,deltas,regular,author=None):
 product=sum(a*s.exp(-z*d) for a,d in deltas)+L(regular)
 assert same(F,product) and not same(F,product+1/z)
 add(loc,'inverse-distribution-laplace',{'transform':str(F),'convention':'causal/unit delta at t=0 has unilateral transform1'},
 {'delta_terms':[{'amplitude':str(a),'location':str(d)} for a,d in deltas],'causal_regular_part':str(regular)},
 'Exact algebraic distribution transform of each impulse including shift, independent Laplace of ordinary causal part; altered regular constant rejected.',True,author)
distribution_inverse('6.4.6',(z*z+z+1)/(z*z),[(s.S.One,s.S.Zero)],1+t)
# Beam signs and endpoint conditions come from the exact same source's
# preceding declared support model; never infer a hidden convention.
def beam(loc,length,a,referenced=False):
 c=s.symbols('c0:8');left=sum(c[j]*x**j for j in range(4));right=sum(c[4+j]*x**j for j in range(4))
 eqs=[left.subs(x,0),s.diff(left,x,2).subs(x,0),right.subs(x,length),s.diff(right,x,2).subs(x,length)]
 eqs += [(s.diff(left,x,j)-s.diff(right,x,j)).subs(x,a) for j in range(3)]
 eqs += [(s.diff(right,x,3)-s.diff(left,x,3)).subs(x,a)+1]
 sol=s.solve(eqs,c);assert len(sol)==8
 p=s.expand(left.subs(sol));q=s.expand(right.subs(sol))
 # Independent truncated-power integration y=C*x+D*x^3-(x-a)^3 H/6.
 C,D=s.symbols('C D');base=C*x+D*x**3;end=base-(x-a)**3/6
 solve=s.solve([end.subs(x,length),s.diff(end,x,2).subs(x,length)],(C,D));assert len(solve)==2
 assert same(p,base.subs(solve)) and same(q,end.subs(solve))
 assert all(same((s.diff(p,x,j)-s.diff(q,x,j)).subs(x,a),0) for j in range(3))
 assert same((s.diff(q,x,3)-s.diff(p,x,3)).subs(x,a),-1)
 assert p.subs(x,0)==q.subs(x,length)==s.diff(p,x,2).subs(x,0)==s.diff(q,x,2).subs(x,length)==0
 assert (p+1).subs(x,0)!=0
 if referenced:
  original=-x/4+x**3/12
  assert same(p,original) and same(q,original-(x-1)**3/6)
 add(loc,'simply-supported-beam-point-load',{'length':str(length),'load_position':str(a),'point_load_downward':'1','EI':'1','sign':"vertical upward positive; y'''' = -delta(x-a)",'boundaries':"y(0)=y''(0)=y(L)=y''(L)=0"},{'left_polynomial':str(p),'right_polynomial':str(q),'domain':'0<=x<=L'},
 'Independent piecewise cubic linear system and fourfold truncated-power integration; four support conditions, first three continuity constraints and exact third-derivative jump -1; wrong support control rejected.',True,None,
 {'path':'ch-laplace.tex','file_sha256':file_hash,'model_and_reference_lines':'2020-2091','reference_example_key_matched':referenced})
beam('6.4.7',s.Integer(2),s.Integer(1),True);beam('6.4.8',s.S.One,s.Rational(3,4))
impulse('6.4.101',[0,0,1],t,author={'matched':True,'indicator':'$x(t) = t$'})
a=s.Symbol('a',real=True)
impulse('6.4.102',[a,1],s.exp(-a*t),author={'matched':True,'indicator':'$x(t) = e^{-at}$'})
g=s.exp(t)*s.sin(t);key=conv(s.exp(t),g);expected=s.exp(t)*(1-s.cos(t))
assert same(key,expected) and same(s.diff(key,t,2)-2*s.diff(key,t)+2*key,s.exp(t)) and same(L(key),L(s.exp(t))*L(g)) and key.subs(t,0)==0 and s.diff(key,t).subs(t,0)==0
assert not same((key+1).subs(t,0),0)
add('6.4.103','given-impulse-forced-response',{'impulse':'exp(t)*sin(t)','forcing':'exp(t)'},{'solution':str(key)},'Exact direct convolution, independent transfer product, corresponding original homogeneous kernel operator and zero-state verification.',True,{'matched':True,'indicator':'e^t (1-\\cos(t))'})
distribution_inverse('6.4.104',z*z/(z*z+1),[(s.S.One,s.S.Zero)],-s.sin(t),{'matched':True,'indicator':'\\delta(t) - \\sin(t)'})
distribution_inverse('6.4.105',(3*z*z*s.exp(-z)+2)/(z*z),[(s.Integer(3),s.S.One)],2*t,{'matched':True,'indicator':'3 \\delta(t-1) + 2 t'})
assert len(out)==12 and len({r['locator'] for r in out})==12
receipt={'schema':1,'review_only':True,'activated':False,'source':'Lebl Notes on Diffy Qs 6.12 exact source, CC BY-SA4','counts':{'reviewed_impulse_and_beam_tasks':len(out),'source_units':len(out),'author_key_parts_confirmed':sum(r['author_key_confirmed'] for r in out),'referenced_example_context_checked':1,'wrong_key_controls_refused':len(out),'proof_units_pending':1},'records':out}
p=B/'next-engineering-impulse-review.json'
with p.open('xb') as f:f.write((json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode())
print(json.dumps(receipt['counts'],sort_keys=True),hashlib.sha256(p.read_bytes()).hexdigest())
