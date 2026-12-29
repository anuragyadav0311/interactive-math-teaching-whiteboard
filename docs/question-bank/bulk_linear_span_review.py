#!/usr/bin/env python3
"""Review-only exact author linear systems, spanning sets, kernel and bases.
Source task lists are parsed without TeX execution. Fraction Gaussian/rank
and Gram-Schmidt operations checked separately against exact SymPy matrices.
No active bank change or external source/model access.
"""
import argparse
from collections import Counter
from fractions import Fraction as F
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import string
import sympy as s

W=Path(__file__).resolve().parents[2];HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('bulk_matrix_certificate',HERE/'bulk_matrix_certificate.py');c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
bulk=c.bulk;compiler=c.compiler;need=c.need;Uncertified=c.Uncertified
FAMILY={
    'A.3.3':'system','A.3.103':'system','A.3.4':'inverse-system','A.3.104':'inverse-system',
    'A.3.8':'span','A.3.108':'span','A.4.1':'basis','A.4.101':'basis','A.4.2':'kernel','A.4.102':'kernel',
    'A.4.103':'rank-nullity','A.5.6':'gram-schmidt','A.5.7':'gram-schmidt','A.5.106':'gram-schmidt','A.5.107':'gram-schmidt',
}

def sp(A):return s.Matrix([[s.Rational(x.numerator,x.denominator) for x in r] for r in A])
def col(v):return [[x] for x in v]
def rows(vectors):return [list(r) for r in zip(*( [x[0] for x in v] for v in vectors))]
def strings(A):return [[str(v) for v in row] for row in A]
def fmtvec(v):return [str(x[0]) for x in v]
def as_col(A):need(c.shape(A)[1]==1,'not column vector');return A

def rational_answer(v):
    v=v.replace('\\quad','').replace('\\qquad','').replace('$','').replace('~','').strip();x=compiler.Math([]).parse(c.rational_tex(v));need(x.is_Rational and not x.free_symbols,'nonrational author vector entry');return F(int(x.p),int(x.q))

def vectors(raw,answer=False):
    ms=list(c.MATRIX.finditer(raw));out=[]
    if ms:
        for m in ms:
            A=c.matrix(m,answer=answer)
            if answer:
                converted=[]
                for row in A:
                    vals=[compiler.Math([]).parse(x) for x in row];need(all(v.is_Rational and not v.free_symbols for v in vals),'nonrational author vector entry');converted.append([F(int(v.p),int(v.q)) for v in vals])
                A=converted
            need(A and all(len(row)==1 for row in A),'invalid vector shape/key');out.append(A)
    else:
        for part in re.findall(r'\(([^()]+)\)',raw):
            xs=part.split(',');need(2<=len(xs)<=4,'source vector arity');out.append(col([rational_answer(v) if answer else c.fraction(v) for v in xs]))
    need(1<=len(out)<=5 and len({len(v) for v in out})==1 and len(out[0])<=4,'source vector set bounds')
    return out

def exact_rank(A):
    R,piv=c.reduce_rows(A);need(sp(A).rank()==len(piv),'independent exact rank disagrees');return len(piv),piv

def kernel(A):
    R,piv=c.reduce_rows(A);n=c.shape(A)[1];free=[i for i in range(n) if i not in piv];out=[]
    for j in free:
        vec=[F(0)]*n;vec[j]=F(1)
        for k,p in enumerate(piv):vec[p]=-R[k][j]
        out.append(col(vec))
    S=sp(A);N=s.Matrix.hstack(*(sp(v) for v in out)) if out else s.zeros(n,0)
    need(S*N==s.zeros(S.rows,N.cols) and N.rank()==n-S.rank()==len(free),'kernel residual/rank-nullity differs')
    own=s.Matrix.hstack(*S.nullspace()) if S.nullspace() else s.zeros(n,0)
    need(s.Matrix.hstack(own,N).rank()==N.cols,'independent nullspace basis differs')
    return out

def basis(A):
    rank,piv=exact_rank(A);chosen=[col([r[i] for r in A]) for i in piv];S=sp(A);C=s.Matrix.hstack(*(sp(v) for v in chosen)) if chosen else s.zeros(S.rows,0)
    need(C.rank()==rank and s.Matrix.hstack(C,S).rank()==rank,'basis span or independence differs')
    own=S.columnspace();need(s.Matrix.hstack(C,*own).rank()==rank,'independent columnspace differs');return chosen

def gram(vs):
    result=[]
    for v in vs:
        u=[r[0] for r in v]
        for q in result:
            w=[r[0] for r in q];den=sum(x*x for x in w);need(den>0,'zero Gram basis vector');coef=sum(x*y for x,y in zip(u,w))/den;u=[x-coef*y for x,y in zip(u,w)]
        need(any(u),'dependent Gram-Schmidt inputs');result.append(col(u))
    A=sp(rows(vs));Q=sp(rows(result));G=Q.T*Q;need(all(G[i,j]==0 for i in range(G.rows) for j in range(G.cols) if i!=j) and Q.rank()==A.rank()==len(vs) and s.Matrix.hstack(A,Q).rank()==A.rank(),'Gram-Schmidt orthogonality/span proof differs');ind=s.GramSchmidt([sp(v) for v in vs]);need(all(s.Matrix.hstack(sp(q),p).rank()==1 for q,p in zip(result,ind)),'independent Gram-Schmidt differs');return result

def remove_phantom(raw):
    while (m:=re.search(r'\\phantom\{',raw)):
        _,end=bulk.braced(raw,m.end()-1);raw=raw[:m.start()]+raw[end:]
    return raw

def system(raw):
    m=re.fullmatch(r'\s*\$\\begin\{aligned\}(.*?)\\end\{aligned\}\$\s*',raw,re.S);need(m is not None,'unrecognized aligned system');equations=re.split(r'\\\\',remove_phantom(m.group(1)));parsed=[];names=set()
    for row in equations:
        t=re.sub(r'\s+','',row);need(t.count('&=')==1,'source equation form');lhs,rhs=t.split('&=');coeff={};pos=0
        for term in re.finditer(r'([+-]?[0-9]*)(x_[123]|[xyzabc])',lhs):
            need(term.start()==pos,'unparsed linear term');q,v=term.groups();need(v not in coeff,'duplicate variable');coeff[v]=F(1) if q in ('','+') else F(-1) if q=='-' else c.fraction(q);names.add(v);pos=term.end()
        need(pos==len(lhs) and coeff,'unknown linear-system expression');parsed.append((coeff,c.fraction(rhs)))
    ordered=sorted(names);need(2<=len(ordered)<=3 and 2<=len(parsed)<=4,'linear-system size');A=[[d.get(v,F(0)) for v in ordered] for d,b in parsed];B=col([b for d,b in parsed]);return A,B,ordered

def inverse_system(raw):
    ms=list(c.MATRIX.finditer(raw));need(len(ms)==2,'inverse system matrix count');rest=raw[:ms[0].start()]+raw[ms[0].end():ms[1].start()]+raw[ms[1].end():];need(c.normalized_math(rest)=='\\vec{x}=','inverse system original expression changed');A=c.matrix(ms[0]);B=as_col(c.matrix(ms[1]));need(c.shape(A)[0]==len(B),'linear dimensions');return A,B,['x_'+str(i+1) for i in range(c.shape(A)[1])]

def solve(A,B):
    n=c.shape(A)[1];R,piv=c.reduce_rows([a+b for a,b in zip(A,B)]);S=sp(A);b=sp(B);r=S.rank();aug=S.row_join(b).rank();variables=s.symbols('x0:'+str(n));ind=s.linsolve((S,b),variables)
    if n in piv:need(aug>r and ind==s.EmptySet,'inconsistent system independent proof');return {'kind':'no-solution','rank':r,'augmented_rank':aug}
    part=[F(0)]*n
    for i,k in enumerate(piv):part[k]=R[i][-1]
    part=col(part);N=kernel(A);free=[i for i in range(n) if i not in piv];need(S*sp(part)==b and r==aug and len(N)==n-r,'particular/rank residual')
    expected=s.Matrix([*next(iter(ind))]);params=[variables[i] for i in free];expanded=sp(part)
    for t,v in zip(params,N):expanded+=t*sp(v)
    need(all(s.simplify(x-y)==0 for x,y in zip(expected,expanded)),'independent complete affine solution differs')
    return {'kind':'unique' if not N else 'affine-family','rank':r,'augmented_rank':aug,'particular':fmtvec(part),'null_basis':[fmtvec(v) for v in N],'free_columns':free}

def author_system(author,A,B,vs,got):
    if got['kind']=='no-solution':need('no solution' in author.lower(),'author no-solution key differs');return
    if '\\begin{bmatrix}' in author:
        vals=vectors(author,answer=True);need(len(vals)==1 and got['kind']=='unique' and fmtvec(vals[0])==got['particular'],'source inverse system key differs');return
    raw=author.replace('$','').replace('~',' ');p=compiler.Math([]);T=p.symbol('t');assign={};free=got['free_columns'];free_var=vs[free[0]] if len(free)==1 else None
    if free_var:
        need(free_var+' is free' in raw,'author specified free parameter absent');raw=raw.replace(free_var+' is free','').strip(', ')
    for chunk in raw.split(','):
        if not chunk.strip():continue
        v,r=chunk.split('=',1);v=v.strip();r=r.replace('\\quad','').replace('\\qquad','').strip();need(v in vs and v not in assign,'unexpected source answer variable');
        if free_var and free_var in r:r=re.sub(r'(?<=[0-9])(?=t)', '*',r.replace(free_var,'t'));need(re.fullmatch('[0-9t+*/. -]+',r),'unsupported source free-variable key');assign[v]=p.parse(r.replace(' ',''))
        else:assign[v]=s.Rational(rational_answer(r).numerator,rational_answer(r).denominator)
    if free_var:assign[free_var]=T
    need(set(assign)==set(vs),'incomplete author system key');v=s.Matrix([assign[z] for z in vs]);need(sp(A)*v==sp(B),'author linear-system answer fails residual')
    expect=s.Matrix([s.Rational(x) for x in got['particular']]);
    if free_var:expect+=T*s.Matrix([s.Rational(x) for x in got['null_basis'][0]])
    need(all(s.simplify(x-y)==0 for x,y in zip(v,expect)),'author source affine family differs')

def author_vectors(op,author,A,answer):
    got=vectors(author,answer=True);S=sp(A);Q=sp(rows(got));need(Q.rank()==len(got),'source basis key dependent')
    if op=='kernel':need(S*Q==s.zeros(S.rows,Q.cols) and Q.cols==S.cols-S.rank(),'author nullspace basis differs')
    else:
        need(Q.rank()==S.rank() and s.Matrix.hstack(S,Q).rank()==S.rank(),'author span differs')
        if op in ('span','basis'):need(all(any(q==v for v in answer['all_vectors']) for q in [fmtvec(v) for v in got]),'author key not a source subset')
        if op=='basis':
            m=re.search(r'dimension[~\s]*([0-9]+)',author);need(m and int(m.group(1))==S.rank(),'source dimension key differs')
        if op=='gram-schmidt':need(all((Q.T*Q)[i,j]==0 for i in range(Q.cols) for j in range(Q.cols) if i!=j),'author orthogonal basis differs')


def task_list(raw,op):
    if op in ('span','gram-schmidt'):return [raw]
    m=re.fullmatch(r'(?s)(.*?)\\begin\{tasks\}(?:\([1-9]\))?\s*(.*?)\\end\{tasks\}\s*',raw);need(m is not None,'not complete source task list');p=bulk.norm(re.sub(r'\\pagebreak\[[0-9]\]','',m.group(1)))
    expected={'system':'Solve (find all solutions), or show no solution exists:','inverse-system':'By computing the inverse, solve the following systems for $\\vec{x}$.','basis':'For the following sets of vectors, find a basis for the subspace spanned by the vectors, and find the dimension of the subspace:','kernel':'For the following matrices, find a basis for the kernel (nullspace):','rank-nullity':'Suppose the column space of a $9 \\times 5$ matrix $A$ is of dimension 3. Find'}
    need(p==expected[op],'source instructions changed');a=re.split(r'\\task\b',m.group(2));need(not a[0].strip() and 1<len(a)<=10,'source task count');return [z.strip() for z in a[1:]]


def equation_signature(A,B):
    # Row order and nonzero scalar factors do not make a new equation set.
    out=[]
    for aa,b in zip(A,B):
        r=[F(x) for x in aa]+[F(b[0])];factor=next((x for x in r if x),F(1));out.append(tuple(x/factor for x in r))
    return tuple(sorted(out))

def existing_systems():
    doc=json.load(open(W/'docs/question-bank/reviewed-exercises.json'));keys=set()
    for q in doc['questions']:
        if q['kind']=='system':
            m=compiler.Math(q['positive']);vs=[m.symbol(v) for v in q['variables']];A=[];b=[]
            for lhs,rhs in zip(q['expressions'][::2],q['expressions'][1::2]):
                ex=m.parse(lhs)-m.parse(rhs);A.append([F(str(ex.expand().coeff(v))) for v in vs]);b.append([F(str(-ex.subs({v:0 for v in vs})))])
            keys.add(equation_signature(A,b))
        elif q['kind']=='system3':keys.add(equation_signature([r.split(',')[:-1] for r in q['expressions']],[[r.split(',')[-1]] for r in q['expressions']]))
    return keys

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--source-root',type=Path,required=True);ap.add_argument('--output',type=Path,required=True);a=ap.parse_args();src=next(s for s in bulk.load_manifest()['sources'] if s['id']==bulk.LEBL_ID);f=next(f for f in src['files'] if f['path']=='ap-linear-algebra.tex');content=bulk.read_pinned(a.source_root,src['directory']+'/'+f['path'],f['sha256'],f['bytes']);old=json.load(open(W/'backend/app/assistance/question_bank_catalogue.json'));active=bulk.lebl_active_locators(old);rows0,_=bulk.extract_lebl(f['path'],content,active);receipts=[];rejected=[];stats=Counter();seen=set();matched=set();system_signatures=existing_systems();stats['prior_system_signatures_reviewed']=len(system_signatures)
    # Existing bank exact reviewed formula/system records are all preserved.
    # For initial span/kernels use distinct operation and exact source inputs.
    for row in rows0:
        op=FAMILY.get(row['locator']);loc=row['locator']
        if not op:continue
        matched.add(loc);stats['source_lists']+=1;need(not row['active_ids'],'source overlaps current active bank')
        try:tasks=task_list(row['prompt'],op);keys=c.author_parts(row['author_answer']);need(not keys or len(keys)==len(tasks),'source key/task count')
        except (Uncertified,bulk.StageError) as e:rejected.append({'locator':loc,'reason':str(e)});continue
        for i,task in enumerate(tasks):
            part=loc+('('+string.ascii_lowercase[i]+')' if len(tasks)>1 else '');stats['actual_source_parts']+=1
            try:
                author=keys[i] if keys else None
                if op in ('system','inverse-system'):
                    A,B,vs=system(task) if op=='system' else inverse_system(task);signature=equation_signature(A,B);need(signature not in system_signatures,'equivalent prior or new normalized equation set');got=solve(A,B);data={'A':strings(A),'b':fmtvec(B),'variables':vs};
                    if op=='inverse-system':need(got['kind']=='unique' and c.mul(c.inv(A),B)==col([F(x) for x in got['particular']]),'source asks inverse solution; inverse proof differs')
                    if author:author_system(author,A,B,vs,got)
                    # Independent wrong-solution canary, preserve all real solution cases.
                    if got['kind']!='no-solution':
                        bad=sp(col([F(x) for x in got['particular']]));j=next(j for j in range(sp(A).cols) if any(sp(A)[:,j]));bad[j]+=1;need(sp(A)*bad!=sp(B),'wrong particular canary')
                    else:need(got['augmented_rank']>got['rank'],'wrong consistent label canary')
                    system_signatures.add(signature);stats['new_system_signatures_distinct']+=1
                elif op=='kernel':
                    A=c.single_matrix(task);out=kernel(A);got={'basis':[fmtvec(v) for v in out],'nullity':len(out)};data={'A':strings(A)}
                    if author:author_vectors(op,author,A,got)
                    S=sp(A);bad_col=next(j for j in range(S.cols) if any(S[:,j]));bad=s.eye(S.cols)[:,bad_col];need(S*bad!=s.zeros(S.rows,1) and len(out)+1!=S.cols-S.rank(),'wrong kernel basis/nullity canary')
                elif op in ('span','basis','gram-schmidt'):
                    vs=vectors(task);A=rows(vs);out=gram(vs) if op=='gram-schmidt' else basis(A);got={'basis':[fmtvec(v) for v in out],'dimension':len(out),'all_vectors':[fmtvec(v) for v in vs]};data={'source_vectors':[fmtvec(v) for v in vs]}
                    if author:author_vectors(op,author,A,got)
                    need(sp(rows(out)).rank()==len(out) and sp(rows(out+[out[0]])).rank()!=len(out)+1,'dependent basis negative canary')
                    got.pop('all_vectors')
                else:
                    kinds=['Rank of $A$.','Nullity of $A$.','Dimension of the row space of $A$.','Dimension of the nullspace of $A$.','Size of the maximum subset of linearly independent rows of $A$.'];need(bulk.norm(task)==kinds[i],'rank-nullity source target changed');rank=3;n=5;value=rank if i in (0,2,4) else n-rank;got={'result':value,'rank':rank,'nullity':n-rank};data={'rows':9,'columns':5,'column_space_dimension':3,'target':kinds[i]};need(got['rank']+got['nullity']==n and got['rank']+got['nullity']+1!=n,'rank-nullity theorem and wrong count canary');
                    if author:need(rational_answer(author.strip('$'))==value,'source rank-nullity key differs')
                key=hashlib.sha256(json.dumps([op,data],sort_keys=True).encode()).hexdigest();need(key not in seen,'equivalent reviewed subpart duplicate');seen.add(key)
                receipts.append({'source_id':bulk.LEBL_ID,'source_locator':'Exercise '+part,'source_path':f['path'],'start_line':row['start_line'],'end_line':row['end_line'],'source_commit':src['commit'],'rights':'CC BY-SA 4.0 International','original_url':src['original_url'],'operation':op,'source_task_sha256':hashlib.sha256(task.encode()).hexdigest(),'source_task':task,'operands':data,'independent_exact_result':got,'author_key_confirmed':bool(author),'author_answer':author,'active':False});stats['verified_review_only']+=1;stats['author_keys_confirmed']+=int(bool(author))
            except (Uncertified,bulk.StageError,compiler.ReviewError,ValueError,TypeError,ArithmeticError) as e:rejected.append({'locator':part,'reason':str(e)});stats['unverified_or_duplicate']+=1
    need(matched==set(FAMILY),'exact author list missing');report={'schema':1,'active_added':0,'counts':dict(stats),'verified_review_only':receipts,'rejected':rejected};
    with a.output.open('x') as h:json.dump(report,h,indent=2,ensure_ascii=False,sort_keys=True);h.write('\n')
    print(json.dumps({'counts':dict(stats),'operations':dict(Counter(q['operation'] for q in receipts)),'rejections':rejected},indent=2,sort_keys=True))
if __name__=='__main__':main()
