"""Offline review only of complete original Lebl matrix exponential task lists."""
import hashlib,json,re,sys
from pathlib import Path
import sympy as s
from source_fixture import load_topic, beam_context
import sys
B=Path(sys.argv[1])
R=load_topic('Matrix exponentials')
assert len(R)==16
T=s.Symbol('t',real=True);N=s.Symbol('n',integer=True,positive=True)
records=[];groups=set();wrong=0
def eq(a,b):return a.shape==b.shape and all(s.simplify(x-y)==0 for x,y in zip(a,b))
def expr(a):return [[str(a[i,j]) for j in range(a.cols)] for i in range(a.rows)]
def matrices(text):
 raw=re.findall(r'\\begin\{(smallmatrix|bmatrix)\}(.*?)\\end\{\1\}',text,re.S);out=[]
 for _,body in raw:
  vals=[]
  for row in re.split(r'\\\\',body):
   rr=[x.strip() for x in row.split('&')]
   assert all(re.fullmatch(r'-?\d+',v) for v in rr),str(rr)
   vals.append([int(v) for v in rr])
  assert len(vals)<=3 and len(vals[0])<=3 and all(len(v)==len(vals[0]) for v in vals)
  out.append(s.Matrix(vals))
 return out
def system_matrix(text,names):
 rows=[]
 for name in names:
  match=re.search(r'\$'+re.escape(name)+r"'\s*=\s*([^$]+)\$",text);assert match,name
  rhs=re.sub(r'\s+','',match.group(1));coef={k:0 for k in names}
  pattern=r'([+-]?)(\d*)('+ '|'.join(map(re.escape,sorted(names,key=lambda a:-len(a))))+r')'
  found=list(re.finditer(pattern,rhs));assert ''.join(f.group(0) for f in found)==rhs
  for m in found:
   sign,num,var=m.groups();coef[var]+=(-1 if sign=='-' else 1)*int(num or 1)
  rows.append([coef[k] for k in names])
 return s.Matrix(rows)
def exp_cert(A):
 E=(A*T).exp().applyfunc(s.simplify)
 # Independent Jordan block finite exponential sum, then verify original IVP.
 P,J=A.jordan_form();assert eq(A*P,P*J) and P.det()!=0
 K=s.zeros(A.rows);start=0
 while start<J.rows:
  lam=J[start,start];end=start+1
  while end<J.rows and J[end-1,end]!=0:end+=1
  block=J[start:end,start:end];size=end-start;nil=block-lam*s.eye(size);assert nil**size==s.zeros(size)
  piece=s.exp(lam*T)*sum((nil**i*T**i/s.factorial(i) for i in range(size)),s.zeros(size));K[start:end,start:end]=piece
  start=end
 independent=(P*K*P.inv()).applyfunc(s.simplify)
 assert eq(E,independent) and eq(E.subs(T,0),s.eye(A.rows)) and eq(E.diff(T),A*E)
 assert not eq((E+s.eye(A.rows)*T).diff(T),A*(E+s.eye(A.rows)*T))
 return E
def add(loc,part,op,operands,key,method,author=None):
 global wrong
 row=R[loc];assert row['overlaps_active_json']=='[]' and row['active']==0
 if author is not None:
  assert row['author_answer'] and eq(key,author),loc+' '+part
 groups.add(loc);wrong+=1
 records.append({'locator':loc+part,'source_path':row['path'],'source_start_line':row['source_start_line'],'source_end_line':row['source_end_line'],'source_commit':'27b9e725d757eb61dccb38dcb7e1a3cbe7250799','source_id':'lebl-diffyqs-2026','rights':'CC BY-SA 4.0 International','source_prompt_sha256':hashlib.sha256(row['raw_prompt'].encode()).hexdigest(),'source_prompt':row['raw_prompt'],'author_answer_raw':row['author_answer'] or None,'author_key_confirmed':author is not None,'operation':op,'operands':operands,'verified_key':expr(key),'independent_certificate':method,'active':False})
def exp_add(loc,part,A,author=None,at_one=False):
 E=exp_cert(A);key=E.subs(T,1) if at_one else E
 if at_one:assert not eq(key+s.eye(A.rows),E.subs(T,1))
 add(loc,part,'matrix-exp-at-one' if at_one else 'matrix-exp',{'A':expr(A)},key,'Independent Jordan exponential and exact original derivative, initial identity and wrong derivative control.',author)
 return E
def ivp_add(loc,part,A,E,x,author=None):
 key=(E*x).applyfunc(s.simplify);assert eq(key.diff(T),A*key) and eq(key.subs(T,0),x)
 assert not eq((key+s.ones(A.rows,1)).subs(T,0),x)
 add(loc,part,'linear-ode-ivp',{'A':expr(A),'initial':expr(x)},key,'Independent certified fundamental matrix, exact ODE derivative and initial vector; rejects altered initial solution.',author)
def taylor_add(loc,part,A,degree,author=None,at=None):
 P=sum((A**i*T**i/s.factorial(i) for i in range(degree+1)),s.zeros(A.rows))
 assert all(eq(P.diff(T,i).subs(T,0),A**i) for i in range(degree+1)) and not eq((P+s.eye(A.rows)).subs(T,0),s.eye(A.rows))
 key=P.subs(T,at) if at is not None else P
 add(loc,part,'matrix-exp-taylor-eval' if at is not None else 'matrix-exp-taylor',{'A':expr(A),'degree':degree,'t':str(at) if at is not None else None},key,'Exact finite Taylor coefficients independently checked against all derivatives at zero; rounded approximation explicit.' if at is not None else 'Exact finite Taylor coefficients independently checked against all derivatives at zero.',author)
# All numerically explicit source tasks, not the unrelated proof exercises.
A=system_matrix(R['3.8.2']['raw_prompt'],['x','y']);assert A==s.Matrix([[3,1],[1,3]]);exp_add('3.8.2','',A)
[A]=matrices(R['3.8.3']['raw_prompt']);exp_add('3.8.3','',A)
A=system_matrix(R['3.8.4']['raw_prompt'],['x_1','x_2','x_3']);[x]=matrices(R['3.8.4']['raw_prompt']);E=exp_add('3.8.4','(a)',A);ivp_add('3.8.4','(b)',A,E,x)
[A]=matrices(R['3.8.5']['raw_prompt']);exp_add('3.8.5','',A,at_one=True)
v1,v2,x=matrices(R['3.8.8']['raw_prompt']);assert 'eigenvalues $-1$, $1$' in R['3.8.8']['raw_prompt'];P=s.Matrix.hstack(v1,v2);A=P*s.diag(-1,1)*P.inv()
assert eq(A*v1,-v1) and eq(A*v2,v2) and not eq((A+s.eye(2))*v1,-v1)
add('3.8.8','(a)','matrix-from-eigenvectors',{'eigenvalues':['-1','1'],'vectors':[expr(v1),expr(v2)]},A,'Exact reconstruction and original eigenvector identities; altered matrix rejected.')
E=exp_add('3.8.8','(b)',A);ivp_add('3.8.8','(c)',A,E,x)
A,x=matrices(R['3.8.10']['raw_prompt']);E=exp_add('3.8.10','(a)',A);ivp_add('3.8.10','(b)',A,E,x)
[A]=matrices(R['3.8.11']['raw_prompt']);taylor_add('3.8.11','',A,3)
[A]=matrices(R['3.8.101']['raw_prompt']);e3=s.exp(3*T);em=s.exp(-T)
author=s.Matrix([[(e3+em)/2,(em-e3)/2],[(em-e3)/2,(e3+em)/2]]);exp_add('3.8.101','',A,author)
[A]=matrices(R['3.8.102']['raw_prompt']);e=s.exp(T);e2=s.exp(2*T)
author=s.Matrix([[2*e3-4*e2+3*e,3*e/2-3*e3/2,-e3+4*e2-3*e],[2*e-2*e2,e,2*e2-2*e],[2*e3-5*e2+3*e,3*e/2-3*e3/2,-e3+5*e2-3*e]])
exp_add('3.8.102','',A,author)
A,x=matrices(R['3.8.103']['raw_prompt']);author=e2*s.Matrix([[T+1,-T],[T,1-T]]);E=exp_add('3.8.103','(a)',A,author);ivp_add('3.8.103','(b)',A,E,x,e2*s.Matrix([1-T,2-T]))
[A]=matrices(R['3.8.104']['raw_prompt']);author=s.Matrix([[1+2*T+5*T*T,3*T+6*T*T],[2*T+4*T*T,1+2*T+5*T*T]])
taylor_add('3.8.104','(a)',A,2,author);taylor_add('3.8.104','(b)',A,2,s.Matrix([[s.Rational(125,100),s.Rational(36,100)],[s.Rational(24,100),s.Rational(125,100)]]),s.Rational(1,10))
def powers(loc,part,A,author=None):
 if A*A==s.zeros(A.rows):
  key=s.Matrix(A.rows,A.cols,lambda i,j:s.Piecewise((A[i,j],s.Eq(N,1)),(0,True)))
  assert eq(key.subs(N,1),A) and eq(key.subs(N,2),A*A) and A*A==s.zeros(A.rows)
 elif A*A==s.eye(A.rows) and A!=s.eye(A.rows):
  # I for even n, A for odd n, algebraic parity form.
  key=(s.eye(A.rows)*(1+(-1)**N)+A*(1-(-1)**N))/2
  assert eq(key.subs(N,1),A) and eq(key.subs(N,2),A*A) and A*A==s.eye(A.rows)
 else:
  P,J=A.jordan_form();assert eq(A*P,P*J)
  # For exact 2x2 source matrices with nonzero rational eigenvalues.
  assert all(J[i,i]!=0 for i in range(J.rows))
  if J[0,1]!=0:
   lam=J[0,0];assert J[1,1]==lam
   key=P*(lam**N*s.eye(2)+N*lam**(N-1)*(J-lam*s.eye(2)))*P.inv()
  else:key=P*s.diag(*[J[i,i]**N for i in range(J.rows)])*P.inv()
  key=key.applyfunc(s.simplify)
  assert eq(key.subs(N,1),A) and eq(key.subs(N,N+1),A*key)
 assert not eq((key+s.eye(A.rows)).subs(N,1),A)
 add(loc,part,'positive-integer-matrix-power',{'A':expr(A),'n':'positive integer'},key,'Exact base n=1 and symbolic multiplication recurrence, or direct nilpotent/parity cases; wrong base rejected.',author)
for i,A in enumerate(matrices(R['3.8.12']['raw_prompt'])):powers('3.8.12','('+chr(97+i)+')',A)
a,b,c=matrices(R['3.8.105']['raw_prompt']);k=3**N;l=2**N
powers('3.8.105','(a)',a,s.Matrix([[5*k-4*l,4*k-4*l],[5*l-5*k,5*l-4*k]]))
powers('3.8.105','(b)',b,s.Matrix([[3-2*k,2*k-2],[3-3*k,3*k-2]]))
powers('3.8.105','(c)',c,(s.eye(2)*(1+(-1)**N)+c*(1-(-1)**N))/2)
assert len(records)==wrong and len(set(r['locator'] for r in records))==len(records)
receipt={'schema':1,'review_only':True,'activated':False,'source':'Lebl Notes on Diffy Qs 6.12 exact official source, CC BY-SA4','counts':{'reviewed_numeric_tasks':len(records),'source_units':len(groups),'author_key_subparts_confirmed':sum(r['author_key_confirmed'] for r in records),'wrong_key_controls_refused':wrong,'other_symbolic_proof_source_units_pending':len(R)-len(groups)},'records':records}
output=B/'next-engineering-matrix-exponential-review.json'
with output.open('xb') as f:f.write((json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode())
print(json.dumps(receipt['counts'],sort_keys=True),hashlib.sha256(output.read_bytes()).hexdigest())
