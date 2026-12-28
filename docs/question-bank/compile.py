#!/usr/bin/env python3
"""Offline-only curated exercise compilation. Never processes uploads or URLs.

The review input contains human-transcribed, rights-reviewed exact exercises
and an independently authored expected key. The compiler rejects a wrong
answer, duplicate exercise, unsupported math or unknown source. Serving the
compiled bank does not run a symbolic engine or evaluate input.
"""
from __future__ import annotations

import argparse
import ast
from collections import Counter
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import re
import sys

import sympy as s

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "docs/question-bank/reviewed-exercises.json"
OUTPUT = ROOT / "backend/app/assistance/question_bank_catalogue.json"
# Rights approval is explicitly bound to the reviewed historical editions.
APPROVED = {
    "thompson-1914": (1914, "https://www.gutenberg.org/ebooks/33283",
                     "https://www.gutenberg.org/files/33283/33283-src/33283-src.htm"),
    "wentworth-1904": (1904, "https://www.gutenberg.org/ebooks/36670",
                     "https://www.gutenberg.org/files/36670/36670-pdf.pdf"),
}
BRANCHES = ("calculus", "algebra", "linear-algebra", "statistics", "proofs")
TIERS = ("Easy", "Standard", "Challenge")
FUN = {"sin":s.sin,"cos":s.cos,"tan":s.tan,"sec":s.sec,"acos":s.acos,"atan":s.atan,
       "log":s.log,"exp":s.exp}
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
NAME = re.compile(r"(?:[a-zA-Z]|theta)\Z")


class ReviewError(ValueError):
    pass


def require(test, reason):
    if not test:
        raise ReviewError(reason)


def exact_keys(row, fields):
    require(type(row) is dict and set(row)==set(fields.split()), "Unexpected record keys")


def text(value, max_len=512):
    require(type(value) is str and 0<len(value)<=max_len and
            all(ord(c)>=32 and ord(c) not in range(127,160) and
                not 0x202a<=ord(c)<=0x202e and not 0x2066<=ord(c)<=0x2069
                for c in value), "Invalid text")
    return value


def slug(value):
    require(type(value) is str and len(value)<=80 and bool(SLUG.fullmatch(value)), "Invalid ID")
    return value


def canonical_bytes(value):
    return (json.dumps(value, ensure_ascii=True, sort_keys=True, indent=2)+"\n").encode()


def no_duplicate_pairs(pairs):
    result={}
    for k,v in pairs:
        require(k not in result,"Duplicate JSON field")
        result[k]=v
    return result


def read_json(path):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size<=2_000_000,
            "Missing or oversized regular review source")
    return json.loads(path.read_text(), object_pairs_hook=no_duplicate_pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ReviewError("Nonfinite JSON")))


class Math:
    """Strict bounded arithmetic AST; no eval, sympify strings or user input."""
    def __init__(self, positive):
        require(type(positive) is list and len(positive)<=6 and all(
            type(k) is str and NAME.fullmatch(k) for k in positive) and
            len(set(positive))==len(positive),"Invalid positive-domain variables")
        self.positive=set(positive)
        self.symbols={}
        self.denominators=[]

    def symbol(self, name):
        require(type(name) is str and bool(NAME.fullmatch(name)),"Unknown mathematical symbol")
        if name not in self.symbols:
            self.symbols[name]=s.Symbol(name, positive=True) if name in self.positive else s.Symbol(name,real=True)
        return self.symbols[name]

    def parse(self, value, *, poles=False):
        text(value,256)
        try: node=ast.parse(value.replace("^","**"),mode="eval")
        except SyntaxError as e: raise ReviewError("Invalid formula syntax") from e
        require(sum(1 for _ in ast.walk(node))<=180,"Formula complexity exceeds review bound")
        def build(n,depth=0):
            require(depth<=24,"Formula nesting exceeds review bound")
            go=lambda child:build(child,depth+1)
            if isinstance(n,ast.Constant):
                require(type(n.value) is int and abs(n.value)<=1_000_000,"Only exact bounded integer literals")
                return s.Integer(n.value)
            if isinstance(n,ast.Name):
                return s.pi if n.id=="pi" else self.symbol(n.id)
            if isinstance(n,ast.UnaryOp) and type(n.op) in (ast.UAdd,ast.USub):
                val=go(n.operand); return val if isinstance(n.op,ast.UAdd) else -val
            if isinstance(n,ast.BinOp):
                require(type(n.op) in (ast.Add,ast.Sub,ast.Mult,ast.Div,ast.Pow),"Unknown arithmetic operator")
                a=go(n.left)
                # An exponent may be a small rational or a bounded symbolic linear
                # expression, but may not itself contain a power or a function.
                if isinstance(n.op,ast.Pow):
                    require(not any(isinstance(x,ast.Call) or isinstance(x,ast.Pow) for x in ast.walk(n.right)),
                            "Nested/function exponent not approved")
                b=go(n.right)
                if isinstance(n.op,ast.Add): return a+b
                if isinstance(n.op,ast.Sub): return a-b
                if isinstance(n.op,ast.Mult): return a*b
                if isinstance(n.op,ast.Div):
                    require(b!=0,"Literal zero denominator")
                    if poles: self.denominators.append(b)
                    return a/b
                require(not b.is_number or (b.is_Rational and abs(b)<=64),"Exponent exceeds review bound")
                if poles and b.is_negative: self.denominators.append(a)
                require(a!=0 or not b.is_negative,"Undefined power")
                return a**b
            if isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id in FUN and len(n.args)==1 and not n.keywords:
                return FUN[n.func.id](go(n.args[0]))
            raise ReviewError("Formula uses unsupported syntax")
        result=build(node.body)
        require(not result.has(s.zoo,s.oo,-s.oo,s.nan),"Nonfinite formula")
        return result


def equal(left,right):
    # Expected keys are independently authored in the reviewed data.
    return s.simplify(left-right)==0


def canonical(value, variables=()):
    rename={}
    for i,var in enumerate(variables):
        rename[var]=s.Symbol("V"+str(i),real=True)
    i=0
    for symbol in sorted(value.free_symbols-set(rename),key=str):
        rename[symbol]=s.Symbol("P"+str(i),real=True)
        i+=1
    return s.srepr(s.cancel(value).xreplace(rename))


def decimal_display(t):
    return t.replace("**","^")


def fingerprint(kind, components):
    return hashlib.sha256(canonical_bytes([kind,components])).hexdigest()


def verify(row, topic):
    kind=row["kind"]
    m=Math(row["positive"])
    fs=row["expressions"]; expected=row["expected"]; variables=row["variables"]
    require(type(fs) is list and 1<=len(fs)<=4 and type(expected) is list and
            1<=len(expected)<=4 and type(variables) is list and len(variables)<=3
            and len(set(variables))==len(variables), "Invalid expression/answer arity")
    x=[m.symbol(v) for v in variables]
    f=[m.parse(v,poles=kind=="equation") for v in fs]
    a=[m.parse(v) for v in expected]
    require(set(row["positive"])<=set(m.symbols),"Unused positivity assumption")
    line=lambda v:decimal_display(v)
    shown=[line(v) for v in fs]
    keys=[]; prompt=[]; parts=[]
    if kind in ("derivative","successive","partial"):
        require(len(f)==1 and x and all(v in f[0].free_symbols for v in x),"Invalid differentiation variables")
        if kind=="derivative":
            require(len(x)==len(a)==1,"Single derivative arity")
            checked=[s.diff(f[0],x[0])]
            prompt=[f"Differentiate with respect to {variables[0]}.",shown[0]]
            keys=[f"Derivative: {line(expected[0])}"]
            parts=["first",canonical(f[0],x)]
        elif kind=="successive":
            require(len(x)==1 and len(a)==2,"Two successive derivative answers required")
            checked=[s.diff(f[0],x[0]),s.diff(f[0],x[0],2)]
            prompt=[f"Find the first and second derivatives with respect to {variables[0]}.",shown[0]]
            keys=["First derivative: "+line(expected[0]),"Second derivative: "+line(expected[1])]
            parts=["successive",canonical(f[0],x)]
        else:
            require(len(x)==len(a) and len(x) in (2,3),"Partial derivative arity")
            checked=[s.diff(f[0],v) for v in x]
            prompt=["Find the partial derivatives with respect to "+", ".join(variables)+".",shown[0]]
            keys=[f"With respect to {v}: "+line(ans) for v,ans in zip(variables,expected)]
            parts=["partial",canonical(f[0],x)]
        require(all(equal(got,want) for got,want in zip(checked,a,strict=True)),"Independent derivative differs")
        method="Independent symbolic differentiation; exact equality with reviewed key."
    elif kind=="antiderivative":
        require(len(f)==len(x)==len(a)==1,"Invalid integral shape")
        require(equal(s.diff(a[0],x[0]),f[0]),"Antiderivative differentiation does not recover original integrand")
        prompt=[f"Find an indefinite integral with respect to {variables[0]}.",shown[0]]
        keys=["Antiderivative: "+line(expected[0])+" + C"]
        parts=[canonical(f[0],x)]
        method="Independently differentiate the reviewed antiderivative; confirm exact original integrand on the stated domain."
    elif kind=="equation":
        require(len(f)==2 and len(x)==1 and all(v.free_symbols<={x[0]} for v in f+a),"Equation must be univariate rational")
        z=x[0]
        num,_=s.together(f[0]-f[1]).as_numer_denom()
        p=s.Poly(num,z,domain=s.QQ)
        require(p.degree() in (1,2),"Only complete linear/quadratic rational root certificates supported")
        poles=set()
        for den in m.denominators:
            require(den.free_symbols<={z},"Unexpected denominator variable")
            pp=s.Poly(den,z,domain=s.QQ)
            require(pp.degree()<=1 and not pp.is_zero,"Unsupported domain restriction")
            if pp.degree()==1:
                A,B=pp.all_coeffs();poles.add(-B/A)
        co=p.all_coeffs()
        if p.degree()==1:
            A,B=co; exact_roots={-B/A}
        else:
            A,B,C=co;disc=B**2-4*A*C
            exact_roots=set() if disc<0 else {(-B+s.sqrt(disc))/(2*A),(-B-s.sqrt(disc))/(2*A)}
        exact_roots-=poles
        require(len(a)==len(set(a)) and set(a)==exact_roots,"Reviewed roots disagree with independent complete polynomial solution")
        require(all(all(den.subs(z,root)!=0 for den in m.denominators)
                    and equal(f[0].subs(z,root),f[1].subs(z,root)) for root in a),"Root is undefined or fails the source equation")
        require(s.solveset(f[0]-f[1],z,domain=s.S.Reals)-s.FiniteSet(*poles)==s.FiniteSet(*a),
                "Independent real-domain solver disagrees")
        prompt=["Solve over the real numbers.",shown[0]+" = "+shown[1]]
        if poles:
            prompt.append("Exclude any value that makes an original denominator zero.")
        keys=["Real solution(s): "+", ".join(expected)]
        if poles: keys.append("Domain exclusions: "+", ".join(str(q) for q in sorted(poles,key=s.default_sort_key))+".")
        parts=[[str(k) for k in p.monic().all_coeffs()], sorted(str(q) for q in poles)]
        method="Complete exact polynomial roots plus original-denominator exclusion, original equation substitution and independent real solve."
    elif kind=="system":
        require(len(f)==4 and len(x)==len(a)==2 and all(t.free_symbols<=set(x) for t in f+a),"Expected two rational linear equations")
        A,b=s.linear_eq_to_matrix([f[0]-f[1],f[2]-f[3]],x)
        determinant=A.det()
        require(determinant.is_Rational and determinant!=0,"No uniquely certified system solution")
        cramer=[]
        for column in range(2):
            mat=A.copy();mat[:,column]=b
            cramer.append(mat.det()/determinant)
        require(cramer==a and list(A*s.Matrix(a))==list(b),"Reviewed system answer disagrees with exact Cramer/residual checks")
        require(tuple(a) in s.linsolve((A,b),x),"Independent linear solver disagrees")
        prompt=["Solve both equations over the real numbers.",shown[0]+" = "+shown[1],shown[2]+" = "+shown[3]]
        keys=[", ".join(v+" = "+w for v,w in zip(variables,expected))]
        parts=[]
        for coefficients,bval in zip(A.tolist(),list(b)):
            scale=next(v for v in coefficients if v!=0); parts.append(tuple(str(v/scale) for v in (*coefficients,bval)))
        parts=sorted(parts)
        method="Nonzero exact determinant, Cramer solution, substitution residuals and independent linear solve."
    elif kind=="simplify":
        require(len(f)==len(a)==1 and not x,"Invalid simplification shape")
        require(equal(f[0],a[0]),"Reviewed algebraic simplification does not equal input")
        # Dedupe the original term structure, not its (possibly zero) answer.
        tree=ast.parse(fs[0].replace("^","**"),mode="eval")
        renames={}
        class Rename(ast.NodeTransformer):
            def visit_Name(self,node):
                return ast.Name(id=renames.setdefault(node.id,"V"+str(len(renames))),ctx=ast.Load())
        parts=[ast.dump(Rename().visit(tree),include_attributes=False)]
        prompt=["Collect like terms.",shown[0]]
        keys=["Simplified expression: "+line(expected[0])]
        method="Exact normalized polynomial equality with reviewed combined terms."
    elif kind=="geometric":
        require(len(f)==2 and len(a)==1 and not x and all(v.is_Rational for v in f+a) and abs(f[1])<1,"Not an exactly convergent geometric series")
        require(equal(f[0]/(1-f[1]),a[0]),"Incorrect reviewed series sum")
        prompt=["Find the sum of the infinite geometric series.", "First term: "+shown[0]+", common ratio: "+shown[1]]
        keys=["Sum: "+line(expected[0])]
        parts=[str(z) for z in f]
        method="Exact geometric-series convergence and rational sum."
    else: raise ReviewError("Unsupported exercise verification kind")
    if row["positive"]:prompt.append("Assume "+", ".join(row["positive"])+" > 0.")
    note=row["note"]
    # Editorial correction of a source answer is NEVER a student clue.
    review_note=""
    if row["id"]=="thompson-1914-xv-1":
        review_note=note
    elif row["id"]=="thompson-1914-xvi-1":
        prompt.insert(1,"2/3 + 1/3 + 1/6 + 1/12 + 1/24 + ...")
    elif note and kind not in ('equation','system'):
        prompt.append(note)
    return {"id":row["id"],"source_id":row["source_id"],"locator":row["locator"],
            "topic":row["topic"],"branch":topic["branch"],"tier":row["tier"],
            "question":prompt,"answer":keys,"verification":method,
            "review_note":review_note,"fingerprint":fingerprint(kind,parts),
            "match_expressions":shown}


def compile_bank(doc):
    exact_keys(doc,"schema sources topics questions")
    require(doc["schema"]==1 and type(doc["sources"]) is list and
            type(doc["topics"]) is list and type(doc["questions"]) is list and
            0<len(doc["questions"])<=3000 and 0<len(doc["topics"])<=120,"Invalid review manifest")
    sources={}
    for row in doc["sources"]:
        exact_keys(row,"id title author edition year rights rights_url source_url reviewed")
        k=slug(row["id"])
        require(k not in sources and APPROVED.get(k)==(row["year"],row["rights_url"],row["source_url"]),
                "Source edition/right is not explicitly approved")
        require(row["rights"]=="Public domain in the USA; underlying historical work", "Unknown source-rights declaration")
        for field in ("title","author","edition","reviewed"):text(row[field],180)
        sources[k]=row
    require(sources,"No approved sources")
    topics={}
    for row in doc["topics"]:
        exact_keys(row,"id branch title description")
        k=slug(row["id"])
        require(k not in topics and row["branch"] in BRANCHES,"Unknown or duplicate topic")
        text(row["title"],100);text(row["description"],240)
        topics[k]=row
    records=[];ids=set();locators=set();fingerprints=set();duplicates=[];failures=[]
    for row in doc["questions"]:
        try:
            exact_keys(row,"id source_id locator topic tier kind expressions variables expected positive note")
            k=slug(row["id"]);loc=(row["source_id"],text(row["locator"],180))
            require(k not in ids and row["source_id"] in sources and row["topic"] in topics and row["tier"] in TIERS and loc not in locators,
                    "Unknown source/topic/difficulty or duplicate identity")
            require(type(row["note"]) is str and len(row["note"])<=512 and (not row["note"] or text(row["note"])), "Invalid exercise note")
            ids.add(k);locators.add(loc)
            record=verify(row,topics[row["topic"]])
            if record["fingerprint"] in fingerprints:
                duplicates.append(k);continue
            fingerprints.add(record["fingerprint"]);records.append(record)
        except (ReviewError,ValueError,TypeError,KeyError,ArithmeticError,NotImplementedError) as error:
            failures.append((row.get("id","unknown") if type(row) is dict else "unknown",str(error)))
    if failures:
        for row_id,error in failures: print(f"REJECT {row_id}: {error}",file=sys.stderr)
        raise ReviewError(f"{len(failures)} review input rows not certified; no compilation")
    return {"schema":1,"review_sha256":hashlib.sha256(canonical_bytes(doc)).hexdigest(),
            "sources":list(sources.values()),"topics":list(topics.values()),
            "questions":records,"duplicate_ids":duplicates}


def run():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write",action="store_true",help="write only the reviewed compiled catalogue on this checkout")
    args=parser.parse_args()
    doc=read_json(SOURCE)
    bank=compile_bank(doc)
    raw=canonical_bytes(bank)
    require(len(raw)<=2_000_000,"Compiled catalogue exceeds current size budget")
    if args.write:
        require(not OUTPUT.is_symlink(),"Refuse symlink target")
        OUTPUT.write_bytes(raw)
    else:
        require(OUTPUT.is_file() and OUTPUT.read_bytes()==raw,"Compiled catalogue changed or missing; use review then --write")
    print("QUESTION_BANK_VERIFIED",len(bank["questions"]),"questions;",len(bank["duplicate_ids"]),"equivalent duplicates excluded")
    print("Question totals by topic:",dict(sorted(Counter(x["topic"] for x in bank["questions"]).items())))
    print("Duplicate ids:",bank["duplicate_ids"])
    print("SHA256",hashlib.sha256(raw).hexdigest())


if __name__=="__main__":
    try:run()
    except ReviewError as err:
        print("BANK_REVIEW_FAILED:",err,file=sys.stderr)
        sys.exit(1)
