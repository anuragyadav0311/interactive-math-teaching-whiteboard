#!/usr/bin/env python3
"""Third-path exact audit of synthetic P09 generated worksheet key receipts.

Read only the saved, synthetic outputs of audit_m9_practice_matrix.py. No
product solver/normalizer imports, API, network, provider or symbolic eval of
arbitrary strings. Parse the bounded authored math vocabulary with a safe AST,
then verify the real final key by exact arithmetic, symbolic identities,
truth tables, matrix rank and finite set calculations.
"""
from __future__ import annotations
import argparse,ast,itertools,json,math,re,statistics,traceback
from collections import Counter
from fractions import Fraction as Q
from pathlib import Path
import sympy as S

x,y=S.symbols('x y',real=True)
OPS={ast.Add:lambda a,b:a+b,ast.Sub:lambda a,b:a-b,ast.Mult:lambda a,b:a*b,ast.Div:lambda a,b:a/b,ast.Pow:lambda a,b:a**b}
FUN={'sin':S.sin,'cos':S.cos,'exp':S.exp,'ln':S.log,'log':S.log,'sqrt':S.sqrt}
NAM={'x':x,'y':y,'pi':S.pi,'E':S.E}
def math_expr(text):
    assert isinstance(text,str) and len(text)<=2048
    src=text.replace('^','**').replace('−','-')
    tree=ast.parse(src,mode='eval')
    assert sum(1 for _ in ast.walk(tree))<256
    def go(n):
        if isinstance(n,ast.Constant) and type(n.value) in (int,float):
            return S.Rational(ast.get_source_segment(src,n))
        if isinstance(n,ast.Name) and n.id in NAM:return NAM[n.id]
        if isinstance(n,ast.UnaryOp) and type(n.op) in (ast.UAdd,ast.USub):return go(n.operand)*(-1 if isinstance(n.op,ast.USub) else 1)
        if isinstance(n,ast.BinOp) and type(n.op) in OPS:
            a,b=go(n.left),go(n.right)
            if isinstance(n.op,ast.Pow):assert b.is_Rational and abs(b)<=100
            assert not (isinstance(n.op,ast.Div) and b==0)
            return OPS[type(n.op)](a,b)
        if isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id in FUN and len(n.args)==1 and not n.keywords:return FUN[n.func.id](go(n.args[0]))
        raise ValueError(f'Not bounded math syntax: {type(n).__name__}')
    return go(tree.body)
def r(a):return S.Rational(str(a))
def poly(vals,var=x):return sum(r(v)*var**i for i,v in enumerate(vals))
def eq(a,b):assert S.simplify(a-b)==0,(str(a),str(b))
def norm_poly(p):return str(S.Poly(S.expand(p),x).monic().as_expr())
def root_map(p):
    all_roots=S.Poly(p,x).all_roots()
    roots=Counter(v for v in all_roots if v.is_real is True)
    assert all(v.is_real is not None for v in all_roots)
    return roots
def same_roots(claim,p):
    expected=root_map(p); got=claim['roots']
    assert claim['kind']=='exact_set' and claim['set_kind']==('finite' if expected else 'empty')
    assert len(got)==len(expected) and claim['exclusions']==[]
    for root in got:
        val=math_expr(root['value']);matches=[u for u in expected if S.simplify(u-val)==0]
        assert len(matches)==1 and expected.pop(matches[0])==root['multiplicity']
    assert not expected
def verify_scalar(problem,keys):
    operation=problem['operation'];signature=[]
    for expression,key in zip(problem['expressions'],keys,strict=True):
        checked=key['checked'];reading=checked['reading'];claims=checked['claims']
        assert checked['status']=='exact_checked' and reading['operation']==operation and reading['expressions']==[expression] and reading['domain']=={'kind':'reals'}
        assert checked.get('plot') is None and not reading['uncertain_spans']
        assert all(c.get('exclusions',[])==[] and not c.get('conditions') for c in claims)
        if operation=='solve':
            sides=expression.split('=');assert len(sides)==2
            p=S.expand(math_expr(sides[0])-math_expr(sides[1]));same_roots(claims[0],p)
            assert len(claims)==1
            if S.Poly(p,x).degree()==2:eq(r(key['discriminant']),S.discriminant(p,x))
            else:assert key['discriminant'] is None
            signature.append(('solve',norm_poly(p)))
        elif operation=='differentiate':
            p=math_expr(expression);d=S.diff(p,x)
            assert len(claims)==1 and claims[0]['kind']=='exact_relation'
            relation=claims[0]['relation'];left,right=relation.split('=',1)
            # The exact proof uses a defined derivative label. Only its right
            # side is parsed as arithmetic; do not evaluate the label.
            assert left.strip() in ('d/dx','dy/dx','f\'(x)','derivative','d/dx f(x)') or 'd/dx' in left
            eq(math_expr(right.strip()),d)
            assert key['discriminant'] is None
            if d.is_polynomial(x):signature.append(('derivative',norm_poly(d)))
            else:
                # Proportional functional derivatives represent the same skill
                # under the existing bounded sin/cos/exp generator.
                source=expression.replace('^','**').replace('−','-')
                node=ast.parse(source,mode='eval').body
                assert isinstance(node,ast.Call) and isinstance(node.func,ast.Name)
                fn=node.func.id;assert fn in ('sin','cos','exp')
                inner=S.Poly(math_expr(ast.get_source_segment(source,node.args[0])),x)
                if fn=='exp':inner=S.Poly(inner.as_expr()-inner.eval(0),x)
                elif inner.LC()<0:inner=-inner
                signature.append(('chain',fn,str(inner.as_expr())))
        elif operation=='critical_points':
            p=math_expr(expression);d=S.diff(p,x);same_roots(claims[0],d)
            roots=root_map(d);points=claims[1:]
            assert len(points)==len(roots) and key['discriminant'] is None
            for c in points:
                assert c['kind']=='critical_point' and not c.get('bounded_extremum') and c.get('endpoint_included') is None
                v=math_expr(c['x']);matches=[u for u in roots if S.simplify(u-v)==0]
                assert len(matches)==1;roots.pop(matches[0])
                eq(math_expr(c['y']),p.subs(x,v))
                first=next((k for k in range(2,6) if S.diff(p,x,k).subs(x,v)!=0),None)
                assert first is not None
                if first%2:kind='stationary_inflection'
                else:kind='minimum' if S.diff(p,x,first).subs(x,v)>0 else 'maximum'
                assert c['classification']==kind
            assert not roots
            signature.append(('critical',norm_poly(d),S.sign(S.Poly(d,x).LC())))
        else:raise AssertionError(operation)
    return signature

def matrix(values):return S.Matrix([[r(v) for v in row] for row in values])
def vector(values):return S.Matrix([r(v) for v in values])
def proof_item(problem,keys):
    assert len(keys)==1
    key=keys[0];assert key['discriminant'] is None
    operation=problem['operation']
    fields={'solve_system':'system','integrate_polynomial':'integral','finite_math':'finite','number_theory':'number','descriptive_stats':'stats','finite_sequence':'sequence','finite_limit':'limit','tangent_lines':'tangent','polynomial_area':'area','infinite_series':'series','quadratic_surface':'surface','unit_circle':'unit_circle','linear_inequality':'inequality','vector_geometry':'geometry','matrix_basics':'matrix_task','partition_probability':'partition','propositional_logic':'logic'}
    field=fields[operation];task=problem[field];proof=key[field+'_checked']
    assert set(key)=={field+'_checked','discriminant'} and proof['schema_version']==1
    binding='system' if field=='system' else 'integral' if field=='integral' else 'task'
    assert proof[binding]==task and proof['engine_version']
    fn=globals()['audit_'+field]
    return [fn(task,proof)]

def generic(task):return json.dumps(task,sort_keys=True,separators=(',',':'))
def audit_system(t,p):
    A=matrix(t['coefficients']);b=vector(t['constants']);aug=A.row_join(b);ra,rb=A.rank(),aug.rank()
    assert (p['rank_coefficient'],p['rank_augmented'])==(ra,rb)
    R,P=matrix(p['rref']),matrix(p['transform'])
    assert R==aug.rref()[0] and P.det()!=0 and P*aug==R
    cls='inconsistent' if rb>ra else 'unique' if ra==A.cols else 'underdetermined'
    assert p['classification']==cls
    if cls=='inconsistent':
        w=vector(p['contradiction']);assert w.T*A==S.zeros(1,A.cols) and (w.T*b)[0]!=0 and p['particular'] is None and p['basis']==[]
    else:
        assert A*vector(p['particular'])==b and p['contradiction'] is None
        assert len(p['basis'])==A.cols-ra
        if p['basis']:
            B=S.Matrix.hstack(*(vector(v) for v in p['basis']))
            assert A*B==S.zeros(A.rows,B.cols) and B.rank()==B.cols
    return ('system',str(R))
def audit_integral(t,p):
    f=poly(t['coefficients']);F=poly(p['primitive']);eq(S.diff(F,x),f);eq(F.subs(x,0),0)
    if t['bounds'] is None:assert p['constant']=='arbitrary_real' and p['endpoints'] is None and p['value'] is None
    else:
        a,b=map(r,t['bounds'])
        assert p['constant'] is None
        eq(r(p['endpoints'][0]),F.subs(x,a));eq(r(p['endpoints'][1]),F.subs(x,b));eq(r(p['value']),S.integrate(f,(x,a,b)))
    return ('integral',str(f),tuple(t['bounds']) if t['bounds'] else None)
def choose(n,k):return math.comb(n,k) if 0<=k<=n else 0
def audit_finite(t,p):
    k=t['kind'];count=fav=total=None
    if k=='ordered_selection':count=math.perm(t['population'],t['size']);sig=(k,t['population'],t['size'])
    elif k=='unordered_selection':
        n,z=t['population'],t['size'];count=choose(n,z);sig=(k,n,min(z,n-z))
    elif k=='multiset_arrangements':count=math.factorial(sum(t['groups']))//math.prod(math.factorial(v) for v in t['groups']);sig=(k,tuple(sorted(t['groups'])))
    elif k=='one_draw':fav,total=t['marked'],t['population'];sig=(k,Q(fav,total))
    else:
        n,m,d,z=(t[a] for a in ('population','marked','draws','exactly'))
        if k=='with_replacement':fav=choose(d,z)*m**z*(n-m)**(d-z);total=n**d;sig=(k,Q(m,n),d,z)
        else:fav=choose(m,z)*choose(n-m,d-z);total=choose(n,d);sig=(k,n,d,*min((m,z),(n-m,d-z)))
    if count is not None:assert int(p['count'])==count and p['probability'] is None and p['favourable'] is None and p['total'] is None
    else:assert p['count'] is None and int(p['favourable'])==fav and int(p['total'])==total and Q(p['probability'])==Q(fav,total)
    return ('finite',sig)
def audit_number(t,p):
    k=t['kind']
    if k=='gcd_lcm':a,b=t['first'],t['second'];assert p['gcd']==math.gcd(a,b) and p['lcm']==math.lcm(a,b);sig=(k,*sorted((a,b)))
    elif k=='euclidean_remainder':a,m=t['dividend'],t['modulus'];assert (p['quotient'],p['remainder'])==divmod(a,m);sig=(k,a,m)
    else:
        a,e,m=t['base'],t['exponent'],t['modulus'];assert p['remainder']==pow(a,e,m);seen={};z=1%m
        while z not in seen:seen[z]=len(seen);z=z*a%m
        assert p['cycle_start']==seen[z] and p['cycle_length']==len(seen)-seen[z]
        sig=(k,a%m,e,m)
    return ('number',sig)
def audit_stats(t,p):
    values=list(map(Q,t['values']));assert p['count']==len(values)
    assert (Q(p['mean']),Q(p['median']),Q(p['minimum']),Q(p['maximum']),Q(p['range']))==(statistics.mean(values),statistics.median(values),min(values),max(values),max(values)-min(values))
    s=sorted(values);n=len(s);assert list(map(Q,p['middle']))==([s[n//2]] if n%2 else [s[n//2-1],s[n//2]])
    if t['kind']=='center_range':assert p['variance'] is None and p['variance_divisor'] is None
    else:assert Q(p['variance'])==(statistics.pvariance(values) if t['kind']=='population_variance' else statistics.variance(values)) and p['variance_divisor']==(n if t['kind']=='population_variance' else n-1)
    return ('stats',t['kind'],tuple(s))
def audit_sequence(t,p):
    a,b,n=Q(t['first']),Q(t['step']),t['n'];v=[a]
    for _ in range(1,n):v.append(v[-1]+b if t['kind']=='arithmetic' else v[-1]*b)
    assert (Q(p['nth']),Q(p['sum']))==(v[-1],sum(v))
    return ('sequence',t['kind'],tuple(v))
def audit_limit(t,p):
    a=r(t['at']);k=t['kind']
    if k=='removable':
        f=poly(t['coefficients'])/(r(t['denominator_scale'])*(x-a))
        l=rr=S.limit(f,x,a,'-');eq(S.limit(f,x,a,'+'),rr);v=None;sig=(k,str(a),str(S.cancel(f)))
    elif k=='polynomial':
        f=poly(t['coefficients']);l=rr=v=f.subs(x,a);sig=(k,str(a),str(f))
    else:
        L,R=poly(t['left']),poly(t['right']);l,rr=L.subs(x,a),R.subs(x,a);v=None if t['at_value'] is None else r(t['at_value']);sig=(k,str(a),str(L),str(R),str(v))
    eq(r(p['left']),l);eq(r(p['right']),rr)
    assert p['limit'] is None if l!=rr else p['limit'] is not None
    if l==rr:eq(r(p['limit']),l)
    assert p['value'] is None if v is None else p['value'] is not None
    if v is not None:eq(r(p['value']),v)
    assert p['continuous']==(l==rr and v==l)
    return ('limit',sig)
def audit_tangent(t,p):
    f=poly(t['coefficients']);a=r(t['at']);v=f.subs(x,a);m=S.diff(f,x).subs(x,a)
    eq(r(p['y']),v);eq(r(p['slope']),m)
    if t['kind']=='slope':assert p['tangent_intercept'] is None and p['normal'] is None
    else:
        eq(r(p['tangent_intercept']),v-m*a)
        if t['kind']=='normal':
            n=p['normal']
            if m==0:assert n['kind']=='vertical';eq(r(n['x']),a)
            else:assert n['kind']=='sloped';eq(r(n['slope']),-1/m);eq(r(n['intercept']),v+a/m)
        else:assert p['normal'] is None
    return ('tangent',t['kind'],str(a),str(f))
def audit_area(t,p):
    f,g=poly(t['first']),poly(t['second']);d=f-g;a,b=map(r,t['bounds'])
    roots=sorted(v for v in S.Poly(d,x).all_roots() if v.is_real is True and a<v<b)
    assert list(map(r,p['crossings']))==roots
    points=[a,*roots,b];total=0;assert len(p['parts'])==len(points)-1
    for v,i,j in zip(p['parts'],points,points[1:]):
        eq(r(v['from']),i);eq(r(v['to']),j)
        area=abs(S.integrate(d,(x,i,j)));eq(r(v['area']),area)
        assert v['upper']==('f' if d.subs(x,(i+j)/2)>0 else 'g');total+=area
    eq(r(p['area']),total)
    return ('area',t['kind'],str(a),str(b),min(str(S.expand(d)),str(S.expand(-d))))
def audit_series(t,p):
    k=t['kind']
    if k=='p_series':
        a=Q(t['power']);assert p['converges']==(a>1) and p['sum'] is None
        assert p['reason']==('p_above_one' if a>1 else 'harmonic' if a==1 else 'terms_do_not_decay' if a<=0 else 'p_below_one')
    else:
        a,b=Q(t['ratio']),Q(t['first']);assert p['converges']==(abs(a)<1)
        if abs(a)<1:assert Q(p['sum'])==b/(1-a) and p['reason']=='geometric_converges'
        else:assert p['sum'] is None and p['reason']==('alternating_unit_ratio' if a==-1 else 'constant_nonzero_terms' if a==1 else 'growing_terms' if a>1 else 'alternating_growing_terms')
    return ('series',generic(t))
def audit_surface(t,p):
    c,lx,ly,xx,xy,yy=map(r,t['coefficients']);a,b=map(r,t['at'])
    f=c+lx*x+ly*y+xx*x*x+xy*x*y+yy*y*y;sub={x:a,y:b}
    dx,dy=S.diff(f,x).subs(sub),S.diff(f,y).subs(sub);eq(r(p['dx']),dx)
    if t['kind']=='partial_x':assert p['dy'] is None and p['z'] is None and p['plane_constant'] is None
    else:
        eq(r(p['dy']),dy)
        if t['kind']=='gradient':assert p['z'] is None and p['plane_constant'] is None
        else:v=f.subs(sub);eq(r(p['z']),v);eq(r(p['plane_constant']),v-a*dx-b*dy)
    return ('surface',generic(t))
def audit_unit_circle(t,p):
    fn={'sin':S.sin,'cos':S.cos,'tan':S.tan}[t['function']]
    def at(deg):return fn(S.pi*S.Rational(deg,180))
    if t['kind']=='one_turn':
        goal=math_expr(t['target']);angles=sorted(set(range(0,360,30))|set(range(0,360,45)))
        want=[a for a in angles if at(a).is_finite is True and S.simplify(at(a)-goal)==0]
        assert p['value'] is None and p['angles_degrees']==want
    else:
        val=at(t['angle_degrees']);assert p['angles_degrees']==[]
        if val.is_finite is not True:assert p['value']=='undefined'
        else:eq(math_expr(p['value']),val)
    return ('circle',generic(t))
def audit_inequality(t,p):
    relation={'<':S.Lt,'<=':S.Le,'>':S.Gt,'>=':S.Ge};selected=S.S.Reals;normalized=[]
    for clause in t['clauses']:
        a,b=map(r,clause['left']);c,d=map(r,clause['right'])
        expr=relation[clause['op']](a*x+b,c*x+d)
        selected&=S.solve_univariate_inequality(expr,x,relational=False,domain=S.S.Reals) if expr not in (S.true,S.false) else S.S.Reals if expr==S.true else S.S.EmptySet
        if a!=c:
            mag=abs(a-c);normalized.append((clause['op'],str((a-c)/mag),str((b-d)/mag)))
        else:normalized.append((clause['op'],'0',str(S.sign(b-d))))
    ans=p['solution']
    if ans['kind']=='empty':assert selected==S.EmptySet
    else:
        L=-S.oo if ans['lower'] is None else r(ans['lower']);R=S.oo if ans['upper'] is None else r(ans['upper'])
        actual=S.Interval(L,R,left_open=not ans['lower_closed'],right_open=not ans['upper_closed'])
        assert actual==selected
    return ('inequality',t['kind'],tuple(sorted(normalized)))
def audit_geometry(t,p):
    a,b,*rest=map(vector,t['vectors']);ans=p['result'];k=t['kind']
    if k=='dot':assert ans['kind']=='scalar';eq(r(ans['value']),a.dot(b))
    elif k=='cross':assert ans['kind']=='vector' and vector(ans['components'])==a.cross(b)
    else:
        c=rest[0];d=r(t['offset']);den=b.dot(c)
        if den==0:assert ans['kind']==('contained' if a.dot(c)==d else 'parallel')
        else:
            v=(d-a.dot(c))/den
            assert ans['kind']=='point';eq(r(ans['parameter']),v);assert vector(ans['coordinates'])==a+v*b
    return ('geometry',generic(t))
def audit_matrix_task(t,p):
    A=matrix(t['matrix']);ans=p['result'];k=t['kind'];det=A.det()
    if k=='determinant':assert ans['kind']=='determinant';eq(r(ans['value']),det)
    elif k=='inverse':
        if det==0:assert ans=={'kind':'singular'}
        else:assert ans['kind']=='inverse' and matrix(ans['matrix'])==A.inv()
    else:
        roots={v:m for v,m in A.eigenvals().items() if v.is_real is True}
        if not roots:assert ans=={'kind':'no_real'}
        else:
            assert ans['kind']=='eigen' and len(ans['roots'])==len(roots)
            for v in ans['roots']:
                z=r(v['value']);assert roots.pop(z)==v['multiplicity'] and A.rows-(A-z*S.eye(A.rows)).rank()==v['dimension']
            assert not roots
    return ('matrix',generic(t))
def audit_partition(t,p):
    priors=list(map(Q,t['priors']));rates=list(map(Q,t['rates']));assert sum(priors)==1
    mark=sum(a*b for a,b in zip(priors,rates,strict=True));assert Q(p['marked'])==mark
    if t['target'] is None:assert p['selected'] is None and Q(p['answer'])==mark
    else:
        z=t['target'];selected=priors[z]*rates[z]
        assert Q(p['selected'])==selected and Q(p['answer'])==(selected if t['kind']=='joint' else selected/mark)
    return ('partition',generic(t))
def bool_formula(text,row):
    tokens=re.findall(r'[a-z]+|[()]',text);assert ''.join(tokens)==re.sub(r'\s+','',text)
    def consume(i):
        tok=tokens[i]
        if tok in row:return row[tok],i+1
        if tok=='not':
            v,j=consume(i+1);return not v,j
        assert tok=='('
        left,j=consume(i+1);op=tokens[j];right,k=consume(j+1);assert tokens[k]==')'
        value={'and':left and right,'or':left or right,'implies':(not left) or right,'iff':left==right}[op]
        return value,k+1
    v,j=consume(0);assert j==len(tokens);return v
def audit_logic(t,p):
    rows=[tuple(t['assigned'])] if t['assigned'] is not None else list(itertools.product((False,True),repeat=3))
    evaluate=lambda txt:[bool_formula(txt,dict(zip('pqr',row))) for row in rows]
    L=evaluate(t['left']);R=None if t['right'] is None else evaluate(t['right']);bits=lambda vs:''.join('1' if v else '0' for v in vs)
    assert p['left_rows']==bits(L) and p['right_rows']==(None if R is None else bits(R))
    if t['kind']=='evaluate':expected='true' if L[0] else 'false';counter=None
    elif t['kind']=='classify':expected='tautology' if all(L) else 'contingent' if any(L) else 'contradiction';counter=None
    else:
        counter=next((list(row) for i,row in enumerate(rows) if L[i]!=R[i]),None);expected='equivalent' if counter is None else 'not_equivalent'
    assert p['result']==expected and p['counterexample']==counter
    return ('logic',generic(t))

def main():
    ap=argparse.ArgumentParser();ap.add_argument('files',type=Path,nargs='+');ap.add_argument('--expect-complete',action='store_true');args=ap.parse_args()
    families=Counter();errors=[];jobs=0;shortfalls=Counter()
    for path in args.files:
        with path.open() as f:
            meta=json.loads(next(f));assert meta['type']=='metadata';cases=set()
            for line in f:
                try:row=json.loads(line)
                except json.JSONDecodeError:
                    assert not args.expect_complete
                    break
                case=tuple(row[k] for k in ('family','tier','count','seed'));assert case not in cases;cases.add(case);jobs+=1
                used=set()
                for i,item in enumerate(row['snapshot']['items']):
                    if item['status']!='verified':
                        assert not item['keys'] and item['reason'];shortfalls[(row['family'],row['tier'])]+=1;continue
                    try:
                        problem=item['problem'];keys=item['keys']
                        signatures=verify_scalar(problem,keys) if problem['operation'] in ('solve','differentiate','critical_points') else proof_item(problem,keys)
                        for sig in signatures:
                            assert sig not in used,('duplicate',str(sig))
                            used.add(sig)
                        families[row['family']]+=1
                    except Exception as exc:
                        err={'file':path.name,'case':case,'item':i,'error':type(exc).__name__+': '+str(exc),'audit_location':traceback.extract_tb(exc.__traceback__)[-1].lineno,'problem':item['problem'],'keys':item['keys']}
                        errors.append(err)
                        if len(errors)<=15:print(json.dumps(err,ensure_ascii=True),flush=True)
            if args.expect_complete:assert len(cases)==meta['case_count']
    print(json.dumps({'jobs':jobs,'verified_keys_per_family':dict(families),'checked_items':sum(families.values()),'shortfalls':[[*k,v] for k,v in sorted(shortfalls.items())],'errors':len(errors)},sort_keys=True))
    if errors:raise SystemExit(1)

if __name__=='__main__':main()
