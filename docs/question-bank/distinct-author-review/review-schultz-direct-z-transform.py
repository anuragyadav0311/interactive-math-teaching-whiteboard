"""Inactive review of exact authored CC BY4 tutorial. Never executes source code."""
from pathlib import Path
import re,json,hashlib
import sympy as s
import sys
from source_fixture import fixture
B=Path(sys.argv[1]);F=fixture();rights=F['rights']['schultz-rostock-signals-2025-v06']
sha=lambda x:hashlib.sha256(x).hexdigest()
rev=rights['source_commit'];h=rights['source_sha256'];assert rev=='d2d9357c6ebe1c0b9e7cb23498f7e219bdf9c42e' and h=='a2d4c933241b931b484a3143729e588ac1cc2d0cb2870af2608aedbf97df08f5' and rights['license_url']=='https://creativecommons.org/licenses/by/4.0/' and rights['license_sha256']=='ba6a0ae8539e2f93ad3b3ebde62b84bbb14ce327417c8407aebcfda3cf5e1c15'
ids=['542FA69517','EF72605A91','A1D74A9E5B','94A7A6D9E9','F0EF9C3FA6'];assert set(ids)==set(F['schultz'])
units={}
for id in ids:
    row=F['schultz'][id];q=row['source_prompt'];assert row['source_file_sha256']==h and sha(q.encode())==row['source_prompt_sha256'] and not row['active']
    units[id]=(q,'\n'.join(row['authored_answer_snippets']),row['line_start'],row['line_end'])
z,w=s.symbols('z w'); I=s.I; R=s.Rational
same=lambda a,b:s.simplify(s.expand_complex(a-b))==0
def equiv(a,b):return s.cancel(a-b)==0
def sequence(num,den,n=17):
    """Formal coefficients of N(w)/D(w), independent causal recurrence."""
    a=s.Poly(den,w); b=s.Poly(num,w); assert a.nth(0)==1; out=[]
    for k in range(n):
        out.append(s.simplify(b.nth(k)-sum(a.nth(j)*out[k-j] for j in range(1,min(k,a.degree())+1))))
    return out
def seqeq(a,b):return len(a)==len(b) and all(s.simplify(x-y)==0 for x,y in zip(a,b))
def solve_roots(p,q):return all(equiv(p.subs(z,t),0) for t in q) and len(q)==s.degree(p,z) and equiv(s.prod(z-t for t in q),p/s.LC(s.Poly(p,z)))
def st(x):return str(s.simplify(x))
out=[]
def add(id,part,operation,task,key,proof,wrong,markers,approval_note=''):
    q,solution,line1,line2=units[id]
    assert wrong and all(m in solution for m in markers),(id,part,[m for m in markers if m not in solution])
    if part:
        assert r'\item['+part+r')]' in q
    else:
        assert r'\item[a)]' not in q
    out.append(dict(source_id='schultz-rostock-signals-2025-v06',title='Continuous- and Discrete-Time Signals and Systems – A Tutorial Featuring Computational Examples',author='Frank Schultz; Robert Hauser and other credited contributions',edition='v0.6, 2025',rights='CC BY 4.0 International',license_url='https://creativecommons.org/licenses/by/4.0/',source_url='https://github.com/spatialaudio/signals-and-systems-exercises/blob/'+rev+'/tutorial_latex_deu/sig_sys_ex_09.tex#L'+str(line1),source_commit=rev,source_file_sha256=h,source_prompt_sha256=sha(q.encode()),source_prompt_line_start=line1,source_prompt_line_end=line2,source_prompt=q,source_exercise=id,source_subpart=part,source_author_solution_anchors=markers,author_key_confirmed=True,operation=operation,task=task,checked_key=key,independent_certificate=proof,wrong_key_control_refused=True,adaptation_note='Independently translated German exercise to English; exact mathematical parameters retained. '+approval_note,active=False))
# Whole authored exercise, no labels: preserve one grouped task.
id='542FA69517'; p=(1+I)/s.sqrt(2); m=(1-I)/s.sqrt(2)
Xp=z/(z-p); Xm=z/(z-m); X=2*(z**2-z/s.sqrt(2))/(z**2-s.sqrt(2)*z+1)
assert equiv(Xp+Xm,X)
assert solve_roots(z**2-s.sqrt(2)*z+1,[p,m]) and solve_roots(z**2-z/s.sqrt(2),[0,1/s.sqrt(2)])
assert s.simplify(p*s.conjugate(p))==1 and s.simplify(m*s.conjugate(m))==1
seq=sequence(2-s.sqrt(2)*w,1-s.sqrt(2)*w+w*w)
assert seqeq(seq,[2*s.cos(s.pi*k/4) for k in range(17)])
assert seqeq(sequence(1,1-p*w),[s.expand(p**k) for k in range(17)]) and seqeq(sequence(1,1-m*w),[s.expand(m**k) for k in range(17)])
add(id,'','causal-complex-exponential-z-transform',{'prompt':'Causal x_±[k]=exp(±iπk/4)u[k]. Give the pole-zero diagrams of X_+(z), X_-(z), and X(z)=X_+(z)+X_-(z), and sketch all three time signals. Let u[k]=1 for k≥0 and zero otherwise.'},{'X+':'z/(z-(1+i)/sqrt(2))','X-':'z/(z-(1-i)/sqrt(2))','X':'2(z²−z/√2)/(z²−√2 z+1)','individual_zeros':[0],'individual_poles':['(1+i)/sqrt(2)','(1-i)/sqrt(2)'],'sum_zeros':['0','1/sqrt(2)'],'sum_poles':['(1+i)/sqrt(2)','(1-i)/sqrt(2)'],'gain_of_sum':2,'ROC':'|z|>1 for all', 'time_sum':'2cos(πk/4)u[k]','sketch':'Real/imag parts are ± unit sine/cosine samples at increments π/4 for k≥0; their sum is real 2cos, repeats every 8 for k≥0; all zero at k<0.'},'Both independent geometric-series coefficients and rational sum recurrence match 17 causal samples exactly; roots and modulus independently checked.',not equiv(Xp+Xm,2*z**2/(z**2-s.sqrt(2)*z+1)),[r'2 \cdot \frac{z^2-\frac{1}{\sqrt{2}} z}{z^2-\sqrt{2} z +1}',r'|z|>1',r'x[k] = 2\cos'])
# Damp sinusoid, independent geometric exponent subtraction.
id='EF72605A91'; r=R(3,4); p=r*(1+I*s.sqrt(3))/2; m=s.conjugate(p)
X=3*s.sqrt(3)*z/(4*(z*z-R(3,4)*z+R(9,16)))
assert equiv((z/(z-p)-z/(z-m))/I,X)
assert solve_roots(z*z-R(3,4)*z+R(9,16),[p,m]) and s.simplify(p*s.conjugate(p))==r*r
assert seqeq(sequence(3*s.sqrt(3)*w/4,1-R(3,4)*w+R(9,16)*w*w),[2*r**k*s.sin(s.pi*k/3) for k in range(17)])
add(id,'','damped-sinusoid-z-transform',{'prompt':'Find the Z-transform of x[k]=2(3/4)^k sin(πk/3)u[k], sketch its pole-zero diagram and indicate the region of convergence.'},{'X':'(3√3/4) z/(z²−3z/4+9/16)','zeros':[0],'poles':['3/8 ± 3i√3/8'],'gain':'3√3/4','ROC':'|z|>3/4','sketch':'Zero at origin, conjugate poles radius 3/4 at ±π/3; ROC outside that circle.'},'Independent conjugate geometric sums, denominator roots/radius and first 17 exact time coefficients.',not equiv(X,3*s.sqrt(3)*z/(4*(z*z-R(3,4)*z+R(9,25)))),[r'\frac{3\sqrt{3}}{4}',r'\frac{3}{8} \pm \frac{3\sqrt{3}}{8}',r'\frac{3}{4}$'])
# First-order causal system: independent input recurrence and partial fractions.
id='A1D74A9E5B'; H=1/(1-w/2); U=1/(1-w)
impulse=sequence(1,1-w/2); step=sequence(1,(1-w/2)*(1-w))
assert seqeq(impulse,[R(1,2)**k for k in range(17)]) and seqeq(step,[2-R(1,2)**k for k in range(17)])
assert equiv(H*U,2/(1-w)-1/(1-w/2))
add(id,'','first-order-impulse-step-z-domain',{'prompt':'A causal LTI system has difference equation y[k]=x[k]+(1/2)y[k−1], k≥0, y[−1]=0. Find its impulse and unit-step responses, both directly in time and using the Z-transform.'},{'H':'z/(z−1/2), ROC |z|>1/2','h':'(1/2)^k u[k]','step':'(2−(1/2)^k)u[k]','step_transform':'z²/((z−1/2)(z−1)), ROC |z|>1'},'Exact zero-state recurrence for impulse/step; equivalent partial fractions and 17 matching samples.',not seqeq(step,[1-R(1,2)**k for k in range(17)]),[r'h[k] = \left(\frac{1}{2}\right)^k \epsilon[k]',r'h_\epsilon[k] = \sum_',r'\frac{z}{z-\frac{1}{2}} \cdot \frac{z}{z-1}'])
# Original diagram represented by exact explicit tap path instead of depending on an omitted figure.
id='94A7A6D9E9'; q=units[id][0]
for m in [r'\def \bNull {$1$}',r'\def \bEins {$-1$}',r'\def \bZwei {$2$}',r'\def \minusAEins {$\frac{1}{2}$}',r'\def \minusAZwei {$-\frac{1}{4}$}',r'(fbsplit1) -- (fbdelay2)',r'(ffsplit1) -- (ffdelay2)']:
    assert m in q,m
b=[1,-1,2]; a=[1,-R(1,2),R(1,4)]
N=sum(v*w**j for j,v in enumerate(b)); Dn=sum(v*w**j for j,v in enumerate(a)); HW=N/Dn; Hz=(z*z-z+2)/(z*z-z/2+R(1,4))
assert equiv(HW.subs(w,1/z),Hz)
poles=[(1+I*s.sqrt(3))/4,(1-I*s.sqrt(3))/4]; zeros=[(1+I*s.sqrt(7))/2,(1-I*s.sqrt(7))/2]
assert solve_roots(z*z-z/2+R(1,4),poles) and solve_roots(z*z-z+2,zeros)
assert s.simplify(poles[0]*s.conjugate(poles[0]))==R(1,4)
impulse=sequence(N,Dn)
formula=[(8 if k==0 else 0)+R(1,2)**k*(-7*s.cos(s.pi*k/3)+5/s.sqrt(3)*s.sin(s.pi*k/3)) for k in range(17)]
assert seqeq(impulse,formula)
assert seqeq(impulse[:4],[1,-R(1,2),R(3,2),R(7,8)])
base='Causal LTI circuit initially at rest: input x splits into direct gain 1, one unit-delay gain −1, two unit-delay gain 2. Output y is fed back to the same summer through one unit-delay gain +1/2 and two unit-delay gain −1/4. All state memories initially zero.'
note='Source TikZ topology and signed gains transcribed into exact textual equivalent; adjacency/topology proof is complete, but visual circuit rendering still needs explicit future product review.'
add(id,'a','feedback-diagram-difference-equation',{'prompt':base+' Write the difference equation.'},{'difference_equation':'y[k]=x[k]−x[k−1]+2x[k−2]+(1/2)y[k−1]−(1/4)y[k−2]'},'Read actual source TikZ input/output paths and five tap gains; independent polynomial N(w),D(w) reproduce zero-state samples.',not equiv(HW,(N)/(1+w/2+w*w/4)),[r'y[k] &= x[k] - x[k-1] + 2x[k-2] + \frac{1}{2}y[k-1] - \frac{1}{4}y[k-2]'],note)
add(id,'b','feedback-diagram-z-domain',{'prompt':base+' Sketch the block diagram in the Z domain.'},{'diagram_recipe':'Input taps X → [1, −z⁻¹, 2z⁻²] → summer → Y; output feedback Y → [(1/2)z⁻¹, −(1/4)z⁻²] → same summer. Each unit delay is z⁻¹.'},'Correspondence DFT-independent delay property w=z⁻¹, signed five-tap topology yields exact N(w)/D(w).',not equiv(HW,N/(1-w/2-w*w/4)),[r'\newcommand{\filtDelay}{$z^{-1}$}',r'\def \minusAZwei {$-\frac{1}{4}$}'],note)
add(id,'c','rational-z-transfer-from-taps',{'prompt':base+' Find the transfer function H(z)=Y(z)/X(z).'},{'H':'(z²−z+2)/(z²−z/2+1/4)'},'Independent zero-state algebra on tap polynomials, exact rational identity.',not equiv(Hz,(z*z-z+2)/(z*z+z/2+R(1,4))),[r'\frac{z^2 - z + 2}{z^2 - \frac{1}{2}z + \frac{1}{4}}'],note)
add(id,'d','causal-two-pole-two-zero-diagram',{'prompt':base+' Sketch the pole-zero diagram and state its region of convergence.'},{'zeros':['(1±i√7)/2'],'poles':['(1±i√3)/4'],'gain':1,'ROC':'|z|>1/2'},'Exact roots, factors, no cancellation and pole square modulus 1/4; right-sided causal ROC.',not solve_roots(z*z-z/2+R(1,4),[(1+I*s.sqrt(3))/2,(1-I*s.sqrt(3))/2]),[r'\frac{1}{2} \pm \frac{\sqrt{7}}{2}\im',r'\frac{1}{4} \pm \frac{\sqrt{3}}{4}\im',r'\text{KB: } |z| > |z_{\infty,1,2}| = \frac{1}{2}'],note)
add(id,'e','second-order-closed-impulse-response',{'prompt':base+' Find a closed analytic expression for the impulse response h[k].'},{'h':'8δ[k]+(1/2)^k(−7cos(πk/3)+(5/√3)sin(πk/3))u[k]','first_samples':['1','−1/2','3/2','7/8']},'Independent exact difference recurrence versus paired conjugate trigonometric closed form for 17 samples, including k=0 delta term.',not seqeq(impulse,[x-(8 if k==0 else 0) for k,x in enumerate(formula)]),[r'-7\cos(\frac{\pi}{3} k) + \frac{5}{\sqrt{3}} \sin'],note)
# FIR two-delay system, verify exact finite support/ROC and source diagram.
id='F0EF9C3FA6'; base='A discrete-time LTI system has difference equation y[k]=x[k]−x[k−2]. Assume zero initial state.'
H=1-w*w; Hz=(z*z-1)/(z*z); impulse=sequence(H,1); step=sequence(H,1-w)
assert equiv(H.subs(w,1/z),Hz) and solve_roots(z*z-1,[-1,1]) and equiv(H/(1-w),1+w)
assert seqeq(impulse,[1,0,-1]+[0]*14) and seqeq(step,[1,1]+[0]*15)
add(id,'a','two-tap-fir-diagram',{'prompt':base+' Draw its block diagram.'},{'diagram_recipe':'Input x splits: direct to + summer; cascade of two unit delays then gain −1 to same summer → y.'},'Actual transfer tap sequence [1,0,−1] and lag2 recovered from difference equation; direct recurrence matches diagram.',not equiv(H,1-w),[r'\def \BEins {$-1$}',r'\draw [->] (ffsplit0)-- (delay0)'])
add(id,'b','fir-transfer-function',{'prompt':base+' Find its transfer function H(z).'},{'H':'1−z⁻²=(z²−1)/z²'},'Exact delay algebra and finite impulse coefficient sequence.',not equiv(Hz,1-z**-1),[r'\frac{1-z^{-2}}{1} = \frac{z^2-1}{z^2}'])
add(id,'c','fir-poles-zeros-gain-roc',{'prompt':base+' Give poles, zeros, gain, ROC and sketch the pole-zero diagram.'},{'poles':[0,0],'zeros':[-1,1],'gain':1,'ROC':'z≠0'},'Exact factored rational expression with denominator z² and no cancellation; finite causal sequence has finite transforms for every z except origin.',not equiv(Hz,1-z**-1),[r'z_{\infty;1} = 0',r'z_{\infty;2} = 0',r'z_{0;1} = 1',r'z_{0;2} = -1',r'\text{KB: } |z|>0'])
add(id,'d','fir-impulse-response',{'prompt':base+' Find and sketch impulse response h[k].'},{'h':'δ[k]−δ[k−2]','nonzero_samples':{'0':1,'2':-1}},'Direct delta substitution and exact transfer series agree for all samples by finite support.',not seqeq(impulse,[1,-1]+[0]*15),[r'h[k] = \delta[k] - \delta[k-2]'])
add(id,'e','fir-step-response',{'prompt':base+' Find and sketch the response to a unit step.'},{'step':'u[k]−u[k−2]','nonzero_samples':{'0':1,'1':1},'step_transform':'1+z⁻¹'},'Direct step substitution and exact polynomial cancellation with H(w)/(1−w); finite sequence independently checked.',not seqeq(step,[1]+[0]*16),[r'\epsilon[k] - \epsilon[k-2]',r'= 1 + z^{-1}'])
assert len(out)==13 and len({x['source_exercise'] for x in out})==5 and len({(x['source_exercise'],x['source_subpart']) for x in out})==13
receipt={'active':False,'scope':'5 exact authored Z-transform exercises, 13 explicit authored units/subparts independently verified; no templates, no new model; source static only; no copying or running tutorial software. Diagram-rendering compatibility remains a future promotion gate.','source_sha256':h,'source_commit':rev,'rights':'CC BY 4.0','checks':{'authored_source_exercises':5,'verified_parts':13,'author_key_anchors':13,'wrong_controls_refused':13},'reviewed_parts':out}
p=B/'schultz-13-distinct-source-review.json';p.write_text(json.dumps(receipt,indent=2,ensure_ascii=False,sort_keys=True)+'\n')
print(json.dumps(receipt['checks'],sort_keys=True),'receipt_sha256',sha(p.read_bytes()),'bytes',p.stat().st_size)
