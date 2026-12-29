#!/usr/bin/env python3
"""Compile whole exact author task lists into separate, reviewed-key candidates.
No source/model execution; Fraction arithmetic is independent from compiler
SymPy verification. Only strictly recognized numeric matrix/vector subparts.
"""
from __future__ import annotations
import argparse
from collections import Counter
from fractions import Fraction as F
from itertools import permutations
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import string

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
def module(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
bulk=module('bulk_stage',HERE/'bulk_stage.py');compiler=module('compiler',HERE/'compile.py')

# These exact source sections are whole authored task lists; each separately
# marked \task is independently self-contained, not an invented variant.
FAMILIES={
 'A.1.4':'magnitude','A.1.101':'magnitude','A.1.6':'unit','A.1.102':'unit',
 'A.1.5':'linear-combination','A.1.103':'linear-combination',
 **{'A.2.'+n:'linear-combination' for n in ['1','2','101','102']},
 **{'A.2.'+n:'product' for n in ['3','103']},
 **{'A.2.'+n:'inverse' for n in ['4','5','104','105']},
 **{'A.3.'+n:'rref' for n in ['1','101']},
 **{'A.3.'+n:'inverse' for n in ['2','102']},
 **{'A.3.'+n:'rank' for n in ['5','105']},
 **{'A.6.'+n:'determinant' for n in ['1','101']},
 '3.2.101':'determinant',
 'A.1.9':'scaled-norm','A.1.104':'scaled-norm','A.1.10':'mapping','A.1.105':'mapping','A.1.11':'basis-matrix',
 'A.5.4':'projection','A.5.104':'projection',
}
TOPICS={
 'bulk-vector-norm':{'id':'bulk-vector-norm','branch':'linear-algebra','title':'Vector magnitude and unit vectors','description':'Euclidean norm and exact normalized direction vectors.'},
 'bulk-linear-matrix-arith':{'id':'bulk-linear-matrix-arith','branch':'linear-algebra','title':'Vector and matrix arithmetic','description':'Exact scaled sums and products, dimensions and undefined operations.'},
 'bulk-linear-inverse':{'id':'bulk-linear-inverse','branch':'linear-algebra','title':'Matrix inverses','description':'Exact inverses and singularity with identity residual.'},
 'bulk-linear-rref':{'id':'bulk-linear-rref','branch':'linear-algebra','title':'Row reduction and rank','description':'Exact reduced echelon forms and pivot ranks.'},
 'bulk-determinants-foundation':{'id':'bulk-determinants-foundation','branch':'linear-algebra','title':'Exact determinants of order one to four','description':'Determinants of small numeric matrices across the foundational source tasks.'},
 'bulk-vector-projection':{'id':'bulk-vector-projection','branch':'linear-algebra','title':'Orthogonal vector projection','description':'Exact inner products and projection with residual orthogonality.'},
 'bulk-linear-mapping':{'id':'bulk-linear-mapping','branch':'linear-algebra','title':'Linear maps and standard basis','description':'Recover a linear map from standard basis images and evaluate it.'},
}
MAP={'magnitude':'bulk-vector-norm','unit':'bulk-vector-norm','linear-combination':'bulk-linear-matrix-arith','product':'bulk-linear-matrix-arith','inverse':'bulk-linear-inverse','rref':'bulk-linear-rref','rank':'bulk-linear-rref','determinant':'bulk-determinants-foundation','scaled-norm':'bulk-vector-norm','mapping':'bulk-linear-mapping','basis-matrix':'bulk-linear-mapping','projection':'bulk-vector-projection'}
MATRIX=re.compile(r'\\begin\{(bmatrix|smallmatrix)\}(.*?)\\end\{\1\}',re.S)
class Uncertified(ValueError): pass

def need(x,reason):
    if not x:raise Uncertified(reason)
def fraction(raw):
    raw=re.sub(r'\s+','',raw)
    need(re.fullmatch(r'[+-]?[0-9]{1,4}(?:/[1-9][0-9]{0,3})?',raw),'nonliteral rational entry')
    return F(raw)

def rational_tex(raw):
    """Strict numbers, fractions, positive sqrt only; return safe arithmetic text."""
    s=re.sub(r'\s+','',raw).replace('\\left','').replace('\\right','').replace('\\,','').replace('\\!','')
    def convert(text):
        out='';i=0
        while i<len(text):
            if text[i]=='\\':
                f=re.match(r'\\(nicefrac|dfrac|tfrac|frac|sqrt)\{',text[i:]);need(f is not None,'unsupported numeric TeX macro')
                a,j=bulk.braced(text,i+f.end()-1);a=convert(a)
                if f.group(1)=='sqrt':out+='('+a+')^(1/2)';i=j;continue
                need(j<len(text) and text[j]=='{','missing denominator');b,k=bulk.braced(text,j);out+='('+a+')/('+convert(b)+')';i=k;continue
            need(text[i] in '0123456789+-*/().^','unsupported numeric source expression');out+=text[i];i+=1
        return out
    out=convert(s);need(out,'empty numeric expression');return out

def matrix(m,*,answer=False):
    p=rational_tex if answer else fraction
    a=[[p(x) for x in row.split('&')] for row in re.split(r'\\\\',m.group(2)) if row.strip()]
    need(1<=len(a)<=4 and 1<=len(a[0])<=4 and all(len(x)==len(a[0]) for x in a),'matrix shape outside bound')
    return a

def fmt(A):return ';'.join(','.join(map(str,r)) for r in A)
def shape(A):return len(A),len(A[0])
def eye(n):return [[F(i==j) for j in range(n)] for i in range(n)]
def add(A,B):
    if shape(A)!=shape(B):return None
    return [[a+b for a,b in zip(x,y)] for x,y in zip(A,B)]
def scale(a,A):return [[a*x for x in r] for r in A]
def mul(A,B):
    if shape(A)[1]!=shape(B)[0]:return None
    return [[sum((x*y for x,y in zip(r,c)),F(0)) for c in zip(*B)] for r in A]
def reduce_rows(A):
    R=[r[:] for r in A];n,m=shape(R);pivots=[];r=0
    for c in range(m):
        if r>=n:break
        q=next((k for k in range(r,n) if R[k][c]),None)
        if q is None:continue
        R[r],R[q]=R[q],R[r];d=R[r][c];R[r]=[x/d for x in R[r]]
        for k in range(n):
            if k!=r:
                d=R[k][c];R[k]=[a-d*b for a,b in zip(R[k],R[r])]
        pivots.append(c);r+=1
    return R,pivots

def det(A):
    n,m=shape(A);need(n==m,'not square')
    total=F(0)
    for p in permutations(range(n)):
        v=F((-1)**sum(p[i]>p[j] for i in range(n) for j in range(i+1,n)))
        for i,j in enumerate(p):v*=A[i][j]
        total+=v
    return total

def inv(A):
    n,m=shape(A);need(n==m,'not square')
    if det(A)==0:return None
    R,_=reduce_rows([x+y for x,y in zip(A,eye(n))]);need([r[:n] for r in R]==eye(n),'inverse reduction failure')
    B=[r[n:] for r in R];need(mul(A,B)==mul(B,A)==eye(n),'inverse residual');return B

def normalized_math(raw):
    s=re.sub(r'\s+','',raw).replace('$','').replace('\\left','').replace('\\right','').replace('\\,','').replace('\\qquad','').replace('\\quad','')
    return s

def single_matrix(raw):
    m=MATRIX.search(raw)
    if m:
        rest=normalized_math(raw[:m.start()]+raw[m.end():]).strip('[]()')
        need(not rest,'unparsed source matrix expression '+rest[:50]);return matrix(m)
    text=normalized_math(raw);need(re.fullmatch(r'\([+-]?[0-9]+(?:,[+-]?[0-9]+){1,3}\)',text),'not exact numeric vector')
    return [[fraction(x)] for x in text[1:-1].split(',')]

def parse_task(op,raw,full_prompt=''):
    if op=='scaled-norm':
        match=re.match(r'If the magnitude of \$\\vec\{x\}\$ is ([0-9]+), what is the magnitude of',full_prompt)
        need(match is not None,'source norm context changed');N=fraction(match.group(1));form=normalized_math(raw)
        if form=='\\vec{x}+\\vec{x}':c=F(2)
        elif form=='\\vec{x}-\\vec{x}':c=F(0)
        else:
            m=re.fullmatch(r'([+-]?[0-9]*)\\vec\{x\}',form);need(m is not None,'unsupported exact scalar norm task');v=m.group(1);c=F(1) if v in ('','+') else F(-1) if v=='-' else fraction(v)
        return [op,str(N),str(c)],str(N*abs(c))
    if op=='projection':
        m=re.match(r'Suppose \$\\vec\{v\} = (\([+-]?[0-9]+(?:,[+-]?[0-9]+){1,3}\))\$\.\s+Find',full_prompt);need(m is not None,'source projection context changed');V=single_matrix(m.group(1))
        m=re.fullmatch(r'\\operatorname\{proj\}_\{\\vec\{v\}\}\\bigl\((\([+-]?[0-9]+(?:,[+-]?[0-9]+){1,3}\))\\bigr\)',normalized_math(raw));need(m is not None,'source projection task changed');U=single_matrix(m.group(1));need(shape(U)==shape(V),'projection vector dimensions');vp=[r[0] for r in V];up=[r[0] for r in U];d=sum(x*x for x in vp);need(d>0,'zero direction excluded');c=sum(x*y for x,y in zip(vp,up))/d;P=scale(c,V);need(sum((u-p[0])*v for u,p,v in zip(up,P,vp))==0,'orthogonality residual');return [op,fmt(V),fmt(U)],fmt(P)
    if op in ('mapping','basis-matrix'):
        match=re.findall(r'\$\(([0-9,]+)\)\$ to \$\(([+-]?[0-9]+(?:,[+-]?[0-9]+)+)\)\$',full_prompt)
        need(len(match) in (2,3),'source mapping basis pairs changed');cols=[];n=len(match)
        for i,(basis,out) in enumerate(match):
            need([int(x) for x in basis.split(',')]==[int(i==j) for j in range(n)],'not standard ordered basis');cols.append([fraction(x) for x in out.split(',')])
        need(len({len(x) for x in cols})==1,'basis image dimensions');A=[list(r) for r in zip(*cols)]
        if op=='basis-matrix':return [op,*[fmt([[x] for x in col]) for col in cols]],fmt(A)
        X=single_matrix(raw);need(shape(X)==(n,1),'input vector dimension');return [op,fmt(A),fmt(X)],fmt(mul(A,X))
    ms=list(MATRIX.finditer(raw))
    if op in ('magnitude','unit','inverse','rref','rank','determinant'):
        A=single_matrix(raw);fields=[op,fmt(A)];n,m=shape(A)
        if op in ('magnitude','unit'):
            need(m==1 and n>=2,'not column vector');sq=sum((r[0]**2 for r in A),F(0));need(sq>0,'zero vector needs explicit handling')
            norm='('+str(sq)+')^(1/2)'
            value=norm if op=='magnitude' else ';'.join(str(r[0])+'/('+norm+')' for r in A)
        elif op=='inverse': value=fmt(x) if (x:=inv(A)) is not None else 'undefined'
        elif op=='rref':value=fmt(reduce_rows(A)[0])
        elif op=='rank':value=str(len(reduce_rows(A)[1]))
        else:value=str(det(A))
        return fields,value
    need(len(ms) in (1,2),'expected one or two source matrices')
    As=[matrix(m) for m in ms]; replaced=raw
    for i,m in reversed(list(enumerate(ms))):replaced=replaced[:m.start()]+('A' if i==0 else 'B')+replaced[m.end():]
    formula=normalized_math(replaced)
    if op=='product':
        need(formula in ('AB','A\\cdotB','A\\timesB') and len(As)==2,'not explicit product');ret=mul(*As);return [op,fmt(As[0]),fmt(As[1])],fmt(ret) if ret is not None else 'undefined'
    def coefficient(t):return F(1) if t in ('','+') else F(-1) if t=='-' else fraction(t)
    if len(As)==1:
        match=re.fullmatch(r'([+-]?[0-9]*)A',formula);need(match is not None,'not exact scalar operation')
        a=coefficient(match.group(1));return [op,str(a),fmt(As[0])],fmt(scale(a,As[0]))
    match=re.fullmatch(r'([+-]?[0-9]*)A([+-][0-9]*)B',formula);need(match is not None,'not exact scaled sum')
    a,b=map(coefficient,match.groups());res=add(scale(a,As[0]),scale(b,As[1]));return [op,str(a),fmt(As[0]),str(b),fmt(As[1])],fmt(res) if res is not None else 'undefined'

def author_parts(content):
    if not content:return []
    matches=list(re.finditer(r'(?<![A-Za-z])([a-z])\)\s*~?',content))
    if not matches:return [content]
    need([m.group(1) for m in matches]==list(string.ascii_lowercase[:len(matches)]),'unmatched author key subpart labels')
    return [content[m.end():matches[i+1].start() if i+1<len(matches) else len(content)].strip() for i,m in enumerate(matches)]
def author_value(op,answer):
    text=answer.strip().replace('\\quad','').replace('\\qquad','').replace('~',' ').strip(' ,.;\n\t')
    if re.fullmatch(r'(?:not invertible|not defined|undefined|does not exist|singular)\.?',text,re.I):return 'undefined'
    if op in ('magnitude','rank','determinant','scaled-norm'):
        return rational_tex(text.strip('$'))
    ms=list(MATRIX.finditer(text))
    if len(ms)==1:
        need(not normalized_math(text[:ms[0].start()]+text[ms[0].end():]).strip('[]()'),'extra author key context');return fmt(matrix(ms[0],answer=True))
    if op in ('unit','linear-combination','mapping','projection'):
        t=normalized_math(text).strip();need(t.startswith('(') and t.endswith(')'),'unsupported authored vector');return ';'.join(rational_tex(v) for v in t[1:-1].split(','))
    raise Uncertified('author answer requires review')

def compare_answer(want,actual):
    if want=='undefined' or actual=='undefined':return want==actual
    m=compiler.Math([]);a=[r.split(',') for r in want.split(';')];b=[r.split(',') for r in actual.split(';')]
    return len(a)==len(b) and all(len(x)==len(y) and all(compiler.equal(m.parse(i),m.parse(j)) for i,j in zip(x,y)) for x,y in zip(a,b))

def parts(prompt,op,loc):
    if op=='basis-matrix':
        need('Write down the matrix representing' in prompt,'source mapping instruction changed');return [prompt]
    if loc=='3.2.101':
        m=MATRIX.search(prompt);need(m and 'Compute the determinant of' in prompt,'exact known determinant task changed');return [m.group(0)]
    mm=re.fullmatch(r'(?s)(.*?)\\begin\{tasks\}(?:\([1-9]\))?\s*(.*?)\\end\{tasks\}\s*',prompt)
    need(mm is not None,'not a complete author task list')
    prefix=re.sub(r'\\(?:pagebreak\[[0-9]\]|label\{[^{}]+\})','',mm.group(1)).strip()
    prefixes={'magnitude':r'Compute the magnitude of','unit':r'Find the unit vector in the direction of the given vector:',
        'linear-combination':r'(?:Compute:|Add the following matrices:)','product':r'Multiply the following matrices:',
        'inverse':r'Compute the inverse of the given matrices:','rref':r'Compute the reduced row echelon form for the following matrices:',
        'rank':r'Compute the rank of the given matrices:', 'determinant':r'Compute the determinant of the following matrices:'}
    if op not in ('scaled-norm','mapping','projection'):need(re.fullmatch(prefixes[op],bulk.norm(prefix)) is not None,'unmatched source instruction '+bulk.norm(prefix))
    raw=re.split(r'\\task\b',mm.group(2));need(not raw[0].strip() and 1<=len(raw)-1<=12,'invalid author task split')
    return [x.strip() for x in raw[1:]]

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source-root',required=True,type=Path);p.add_argument('--output',required=True,type=Path);p.add_argument('--receipt',required=True,type=Path);p.add_argument('--base-review',type=Path,default=compiler.SOURCE);p.add_argument('--base-compiled',type=Path,default=compiler.OUTPUT);a=p.parse_args()
    doc=bulk.load_manifest();s=next(s for s in doc['sources'] if s['id']==bulk.LEBL_ID)
    old=compiler.read_json(a.base_review);need(hashlib.sha256(a.base_compiled.read_bytes()).hexdigest()==bulk.BASELINE_SHA,'Exact reviewed baseline426 required');baseline=compiler.read_json(a.base_compiled);active=bulk.lebl_active_locators(baseline)
    source_rows=[]
    for f in s['files']:
        if f['path'] not in ('ap-linear-algebra.tex','ch-systems.tex'):continue
        src=bulk.read_pinned(a.source_root,s['directory']+'/'+f['path'],f['sha256'],f['bytes']);rows,_=bulk.extract_lebl(f['path'],src,active);source_rows.extend(rows)
    existing={q['id'] for q in old['questions']};existing_fingerprints={q['fingerprint'] for q in baseline['questions']};seen=set(existing_fingerprints)
    # Cross-family exact signatures for existing matrix inverses / products and determinants.
    signatures=set()
    def signature(f):
        if f[0]=='linear-combination' and len(f)==5:
            return ('linear-combination',*sorted([(f[2],f[1]),(f[4],f[3])]))
        return tuple(f)
    for q in old['questions']:
        k=q['kind'];f=q['expressions']
        if k=='eng-matrix-inverse':signatures.add(signature(('inverse',f[0])))
        elif k=='eng-matrix-operation' and f[1] in ('A*B','B*A'):signatures.add(signature(('product',*(f[::2] if f[1]=='A*B' else list(reversed(f[::2]))))))
        elif k=='eng-matrix-operation' and f[1] in ('B-2*A','3*A-B'):signatures.add(signature(('linear-combination','-2' if f[1]=='B-2*A' else '3',f[0],'1' if f[1]=='B-2*A' else '-1',f[2])))
        elif k=='determinant':signatures.add(signature(('determinant',';'.join(f))))
    records=[];rejected=[];receipts=[];stats=Counter();matched=set()
    for r in source_rows:
        loc=r['locator'];op=FAMILIES.get(loc)
        if not op:continue
        matched.add(loc);stats['source_exercise_lists']+=1
        need(not r['active_ids'] and not r['flags'],'selected source not new/self-contained')
        try:
            tasks=parts(r['prompt'],op,loc);answers=author_parts(r['author_answer']);need(not answers or len(answers)==len(tasks),'author key/task length differs')
        except (Uncertified,bulk.StageError) as e:rejected.append({'locator':loc,'reason':str(e)});continue
        for i,task in enumerate(tasks):
            suffix=string.ascii_lowercase[i] if len(tasks)>1 else '';part=loc+(f'({suffix})' if suffix else '')
            stats['actual_source_parts']+=1
            try:
                f,key=parse_task(op,task,r['prompt']);author=None
                if answers:
                    author=author_value(op,answers[i]);need(compare_answer(key,author),'source key conflicts with independently calculated math');stats['author_keys_confirmed']+=1
                ident='lebl-diffyqs-'+loc.lower().replace('.','-')+('-'+suffix if suffix else '')
                need(ident not in existing,'active identity conflict')
                source_locator=f'Exercise {part}, author source {r["file"]} lines {r["start_line"]}-{r["end_line"]}'
                tier='Easy' if op in ('magnitude','scaled-norm') or op=='linear-combination' and len(f)==3 or op=='determinant' and f[1].count(';')<=1 else 'Challenge' if op in ('inverse','rref','determinant') and f[1].count(';')>=2 else 'Standard'
                candidate={'id':ident,'source_id':bulk.LEBL_ID,'locator':source_locator,'topic':MAP[op],'tier':tier,'kind':'bulk-linear-exact','expressions':f,'variables':[],'expected':[key],'positive':[],'note':'Original author task; exact numeric operands retained.'}
                topic=TOPICS.get(candidate['topic']) or next(q for q in old['topics'] if q['id']==candidate['topic'])
                record=compiler.verify(candidate,topic)
                if signature(f) in signatures or record['fingerprint'] in seen:stats['duplicates_excluded']+=1;rejected.append({'locator':part,'reason':'equivalent exact existing/new certificate'});continue
                seen.add(record['fingerprint']);signatures.add(signature(f));records.append(candidate);stats['verified']+=1
                receipts.append({'locator':part,'source_file':r['file'],'start':r['start_line'],'end':r['end_line'],'exact_task_sha256':hashlib.sha256(task.encode()).hexdigest(),'exact_source_exercise_sha256':hashlib.sha256(r['prompt'].encode()).hexdigest(),'source_answer_confirmed':author is not None,'id':ident,'operation':op})
            except (Uncertified,compiler.ReviewError,bulk.StageError,ArithmeticError,TypeError,ValueError) as e:
                rejected.append({'locator':part,'reason':str(e)});stats['unverified_parts']+=1
    need(matched==set(FAMILIES),'selected exact source list missing')
    need(records,'no certified records');pack={'schema':1,'sources':[],'topics':[TOPICS[k] for k in sorted({q['topic'] for q in records}&TOPICS.keys())],'questions':records}
    report={'source_commit':s['commit'],'prior_active':426,'active_added':0,'stats':dict(stats),'operations':dict(Counter(q['expressions'][0] for q in records)),'rejections':rejected,'receipts':receipts}
    for path,data in [(a.output,pack),(a.receipt,report)]:
        with path.open('xb') as f:f.write((json.dumps(data,indent=2,sort_keys=True,ensure_ascii=False)+'\n').encode())
    print(json.dumps({**report,'receipts':len(receipts)},sort_keys=True,indent=2))
if __name__=='__main__':main()
