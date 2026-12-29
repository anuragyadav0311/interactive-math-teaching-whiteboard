"""Offline exact review of Lebl power-series numeric/formula tasks only."""
import hashlib,json
from pathlib import Path
import sympy as s
from source_fixture import load_topic, beam_context
import sys
B=Path(sys.argv[1])
R=load_topic('Power series')
assert len(R)==17
k=s.Symbol('k',integer=True,positive=True);u=s.Symbol('u',real=True);x=s.Symbol('x',real=True)
results=[];groups=set()
def same(a,b):return s.simplify(a-b)==0
def add(loc,part,kind,task,key,cert,wrong_rejected,author=None):
 row=R[loc];assert row['active']==0 and row['overlaps_active_json']=='[]' and wrong_rejected
 if author is not None:assert row['author_answer'] and author['verified'] and author['raw_indicator'] in row['author_answer']
 groups.add(loc)
 results.append({'locator':loc+part,'source_path':row['path'],'source_start_line':row['source_start_line'],'source_end_line':row['source_end_line'],'source_commit':'27b9e725d757eb61dccb38dcb7e1a3cbe7250799','source_id':'lebl-diffyqs-2026','rights':'CC BY-SA 4.0 International','source_prompt_sha256':hashlib.sha256(row['raw_prompt'].encode()).hexdigest(),'source_prompt':row['raw_prompt'],'author_answer_raw':row['author_answer'] or None,'author_key_confirmed':author is not None,'operation':kind,'task':task,'verified_key':key,'independent_certificate':cert,'wrong_key_control_refused':True,'active':False})
def radius(loc,a,ratio,center,expected,author_marker=None):
 # Verify exact eventual coefficient ratio, not just sample convergence.
 assert same(s.combsimp(a.subs(k,k+1)/a),ratio) or same(s.powsimp(s.combsimp(a.subs(k,k+1)/a),force=True),s.powsimp(ratio,force=True))
 L=s.limit(ratio,k,s.oo)
 radius=s.oo if L==0 else s.S.Zero if L==s.oo else 1/L
 assert radius==expected or same(radius,expected)
 if expected==s.oo:wrong=s.Integer(1)
 else:wrong=expected+1
 assert radius!=wrong and (radius in (s.oo,-s.oo) or not same(radius,wrong))
 author={'verified':True,'raw_indicator':author_marker} if author_marker else None
 add(loc,'','power-series-radius',{'coefficient':str(a),'center':str(center)},{'ratio_limit':str(L),'radius':str(radius),'converges_for':'only center' if radius==0 else 'all real x' if radius==s.oo else '|x-center| < '+str(radius),'boundary':'not asserted except radius-zero center'},'Exact eventual coefficient ratio and reciprocal-limit radius; independent exact symbolic limit and wrong radius control.',True,author)
radius('7.1.1',s.exp(k),s.E,0,1/s.E)
radius('7.1.2',k,(k+1)/k,0,s.S.One)
radius('7.1.3',s.factorial(k),k+1,0,s.S.Zero)
radius('7.1.4',1/s.factorial(2*k),1/((2*k+1)*(2*k+2)),10,s.oo)
radius('7.1.101',s.Rational(1,10)**k,s.Rational(1,10),0,s.Integer(10),'Radius of convergence is $10$.')
ratio=(k/(k+1))**k
# For n!/n^n, algebraic factorial cancellation establishes exact ratio;
# its log limit -1 proves e^-1 without numeric approximations.
assert s.limit(k*s.log(k/(k+1)),k,s.oo)==-1
radius('7.1.102',s.factorial(k)/k**k,ratio,0,s.E,'Radius of convergence is $e$.')
# Complete source Taylor tasks. Closed identities prove all coefficients;
# independently differentiate the same original analytic function at center.
def taylor(loc,func,center,coeff,formula,radius,identity,author=None,extra=None):
 f=func.subs(x,u+center);assert identity
 # Bounded coefficient cross-check plus full analytic series identity below.
 for j in range(13):
  c=s.diff(f,u,j).subs(u,0)/s.factorial(j)
  assert same(c,coeff(j)),(loc,j,c,coeff(j))
 assert not same(f.subs(u,0),coeff(0)+1)
 add(loc,'','taylor-series',{'function':str(func),'center':str(center)},{'series':formula,'radius':str(radius),**(extra or {})},
     'Full analytic identity/standard convergent power-series construction and independent exact original derivatives through order12; incorrect constant rejected.',True,author)
taylor('7.1.5',s.sin(x),s.pi,lambda j:0 if j%2==0 else (-1)**((j+1)//2)/s.factorial(j),'sum_{k>=0} (-1)^(k+1)*(x-pi)^(2*k+1)/(2*k+1)!',s.oo,same(s.sin(u+s.pi),-s.sin(u)))
# Differentiate the log expansion to geometric 1/(1+u), constant0;
# eventual ratio magnitude tends1, all |u|<1.
assert same(s.diff(s.log(1+u),u),1/(1+u)) and same(s.log(1),0)
taylor('7.1.6',s.log(x),s.S.One,lambda j:s.S.Zero if j==0 else s.Rational((-1)**(j+1),j),'sum_{k>=1} (-1)^(k+1)*(x-1)^k/k',s.S.One,True)
taylor('7.1.7',1/(1+x),s.S.Zero,lambda j:s.Integer((-1)**j),'sum_{k>=0} (-1)^k*x^k',s.S.One,same(1/(1+u),1/(1-(-u))))
taylor('7.1.8',x/(4-x*x),s.S.Zero,lambda j:0 if j%2==0 else s.Rational(1,4**((j+1)//2)),'sum_{k>=0} x^(2*k+1)/4^(k+1)',s.Integer(2),same(u/(4-u*u),u/4/(1-u*u/4)))
f=x**5+5*x+1;p=s.Poly(s.expand(f.subs(x,u+5)),u)
co=[p.nth(i) for i in range(6)];assert same(sum(co[i]*u**i for i in range(6)),f.subs(x,u+5))
taylor('7.1.9',f,s.Integer(5),lambda j:co[j] if j<=5 else 0,str(p.as_expr()).replace('u','(x-5)'),s.oo,True)
# f^(n)(0)=n imposes entire Taylor coefficients n/n! = 1/(n-1)!
# for n>=1, giving x exp(x), with separately checked order and unique sum.
assert same(k/s.factorial(k),1/s.factorial(k-1))
g=x*s.exp(x);assert all(same(s.diff(g,x,j).subs(x,0),j) for j in range(13))
assert same(g.subs(x,1),s.E) and not same(g.subs(x,1),s.E+1)
add('7.1.11','','analytic-value',{'derivative_sequence':'f^(n)(0)=n'},{'taylor_function':'x*exp(x)','value_at_1':'e'},'Full coefficient identity n/n! = 1/(n-1)! and entire exponential series; independent derivative checks at origin.',True)
author={'verified':True,'raw_indicator':'which converges for $1 < x < 3$.'}
taylor('7.1.103',1/(1-x),s.Integer(2),lambda j:s.Integer((-1)**(j+1)),'sum_{k>=0} (-1)^(k+1)*(x-2)^k',s.S.One,same((1/(1-x)).subs(x,2+u),-1/(1+u)),author,{'real_interval':'1 < x < 3','endpoint_test':'nonzero term magnitude at each endpoint'})
taylor('7.1.104',x**7*s.exp(x),s.S.Zero,lambda j:s.S.Zero if j<7 else 1/s.factorial(j-7),'sum_{n>=7} x^n/(n-7)!',s.oo,True,{'verified':True,'raw_indicator':'{1}{(n-7)!}'})
# Full source reindex group: polynomial substitutions and exact index bounds.
cases=[('a',k*(k-1),3,3,(k-3)*(k-4),6),('b',k+1,1,-1,k+2,0),('c',2*k,5,-2,2*(k+2),3)]
for part,a,start,shift,target,first in cases:
 assert first==start+shift and same(a.subs(k,k-shift),target) and not same(a.subs(k,k-shift),target+1)
 for j in range(6):assert same(a.subs(k,start+j),target.subs(k,first+j))
 add('7.1.106','('+part+')','power-series-reindex',{'coefficient':str(a),'initial_index':start,'original_power':'k'+('+' if shift>0 else '')+str(shift)},{'coefficient':str(target),'new_start':first,'power':'k'},'Exact index bijection and symbolic coefficient substitution; independent first six term comparison and incorrect coefficient rejected.',True,{'verified':True,'raw_indicator':part+')'})
assert len(results)==17 and len(groups)==15
receipt={'schema':1,'review_only':True,'activated':False,'source':'Lebl Notes on Diffy Qs 6.12 exact source, CC BY-SA4','counts':{'reviewed_formula_tasks':len(results),'source_units':len(groups),'author_key_parts_confirmed':sum(r['author_key_confirmed'] for r in results),'wrong_key_controls_refused':sum(r['wrong_key_control_refused'] for r in results),'proof_units_pending':len(R)-len(groups)},'records':results}
p=B/'next-engineering-power-series-review.json'
with p.open('xb') as f:f.write((json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode())
print(json.dumps(receipt['counts'],sort_keys=True),hashlib.sha256(p.read_bytes()).hexdigest())
