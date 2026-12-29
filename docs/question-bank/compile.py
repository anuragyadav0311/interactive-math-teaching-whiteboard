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
from functools import reduce
from itertools import combinations, permutations, product
import math
import statistics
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
    "boelkins-active-calculus-2e-2025": (2025,"https://creativecommons.org/licenses/by-sa/4.0/","https://activecalculus.org/single/"),
    "johnson-ee-2016": (2016, "https://creativecommons.org/licenses/by/1.0/", "https://www.ece.rice.edu/~dhj/courses/elec241/col10040.pdf"),
    # Exact Don H. Johnson author-origin 2016 PDF; section 5.17 is CC BY 1.0.
    # Current public-domain dedication explicitly permits unlimited reuse of
    # the project's own chapter problems. No third-party permission-only
    # questions, copied answer key, or real participant case study datasets.
    # Exact separately tagged CC BY-SA 4.0 source corpus (choose the author
    # dual license's BY-SA option; derivative records are marked and licensed).
    "lebl-diffyqs-2026": (2026,"https://creativecommons.org/licenses/by-sa/4.0/","https://www.jirka.org/diffyqs/diffyqs.pdf"),
    "lebl-ca-2026": (2026,"https://creativecommons.org/licenses/by-sa/4.0/","https://www.jirka.org/ca/ca.pdf"),
    # Exact author-origin lecture problem sets, official HKUST PDF copyright
    # pages grant CC BY 3.0 HK. No external/mirrored/attributed third-party exercises.
    **{"chasnov-"+key+"-2022": (2022, "https://creativecommons.org/licenses/by/3.0/hk/",
       "https://www.math.hkust.edu.hk/~machas/"+pdf+".pdf") for key,pdf in {
           "ode":"differential-equations-for-engineers", "numerical":"numerical-methods-for-engineers",
           "matrix":"matrix-algebra-for-engineers", "vector":"vector-calculus-for-engineers"}.items()},
    "dickson-1922": (1922, "https://www.gutenberg.org/ebooks/29785", "https://www.gutenberg.org/files/29785/29785-pdf.pdf"),
    "lane-web-2": (0, "https://onlinestatbook.com/", "https://onlinestatbook.com/2/index.html"),
    "thompson-1914": (1914, "https://www.gutenberg.org/ebooks/33283",
                     "https://www.gutenberg.org/files/33283/33283-src/33283-src.htm"),
    "slaught-lennes-1919": (1919, "https://www.gutenberg.org/ebooks/29807",
        "https://www.gutenberg.org/files/29807/29807-pdf.pdf"),
    "hardy-1921": (1921, "https://www.gutenberg.org/ebooks/38769",
                  "https://www.gutenberg.org/files/38769/38769-pdf.pdf"),
    "demorgan-1858": (1858, "https://www.gutenberg.org/ebooks/68662",
                     "https://www.gutenberg.org/files/68662/68662-h/68662-h.htm"),
    "whitworth-1886": (1886, "https://commons.wikimedia.org/wiki/File:Choice_and_chance%3B_an_elementary_treatise_on_permutations%2C_combinations%2C_and_probability%2C_with_640_exercises_%28IA_cu31924002940280%29.pdf",
        "https://upload.wikimedia.org/wikipedia/commons/2/2b/Choice_and_chance%3B_an_elementary_treatise_on_permutations%2C_combinations%2C_and_probability%2C_with_640_exercises_%28IA_cu31924002940280%29.pdf"),
    "wentworth-1904": (1904, "https://www.gutenberg.org/ebooks/36670",
                     "https://www.gutenberg.org/files/36670/36670-pdf.pdf"),
}
BRANCHES = ("calculus", "algebra", "linear-algebra", "statistics", "proofs", "engineering")
TIERS = ("Easy", "Standard", "Challenge")
FUN = {"sin":s.sin,"cos":s.cos,"tan":s.tan,"sec":s.sec,"acos":s.acos,"atan":s.atan,
       "log":s.log,"exp":s.exp,"asin":s.asin,"cot":s.cot,"csc":s.csc,"floor":s.floor}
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
    def __init__(self, positive, *, allow_complex=False, functions=None):
        self.allow_complex=allow_complex
        self.functions=FUN if functions is None else functions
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
                return s.pi if n.id=="pi" else s.I if n.id=="i" and self.allow_complex else self.symbol(n.id)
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
            if isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id in self.functions and len(n.args)==1 and not n.keywords:
                return self.functions[n.func.id](go(n.args[0]))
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


# Small, explicit, independent finite-math certificates. No input is evaluated.
# Operand vectors are bounded decimal strings; prose is a separately reviewed
# source paraphrase, excluded from computations and never treated as code.
FINITE_KINDS={"gcd","lcm","choose","arrange","choose-product","multiset",
    "word-vowels","word-draw","word-cross","word-same","positions",
    "binomial","multinomial","dice-match","parity","count-product"}

def finite_verify(row, topic):
    kind=row["kind"]
    fs=row["expressions"]
    require(type(fs) is list and 1<=len(fs)<=12 and not row["variables"] and
            not row["positive"] and type(row["expected"]) is list and
            1<=len(row["expected"])<=2 and bool(row["note"]), "Invalid finite exercise")
    for value in fs:text(value,80)
    def ints(seq,bound=100):
        require(all(re.fullmatch(r"[0-9]{1,9}",i) and 0<=int(i)<=bound for i in seq),"Invalid counting operand")
        return list(map(int,seq))
    def words(seq):
        require(all(re.fullmatch(r"[a-z]{1,24}",w) for w in seq),"Invalid literal word")
        return seq
    def factorial_choose(n,k):
        require(0<=k<=n<=100,"Invalid selection size")
        return math.factorial(n)//(math.factorial(k)*math.factorial(n-k))
    def choose(n,k):
        result=math.comb(n,k)
        require(result==factorial_choose(n,k),"Counting cross-check differs")
        return result
    def probability(k,n):return Fraction(k,n)
    numbers=None
    if kind in ("gcd","lcm"):
        numbers=ints(fs,1_000_000_000);require(len(numbers)>=2 and all(numbers),"Positive integers only")
        def euclid(a,b):
            while b:a,b=b,a%b
            return a
        if kind=="gcd":
            result=math.gcd(*numbers);require(result==reduce(euclid,numbers),"Euclidean check differs")
        else:
            result=math.lcm(*numbers);require(result==reduce(lambda a,b:a*b//euclid(a,b),numbers),"LCM cross-check differs")
        got=[Fraction(result)]
        shown=[row["note"]]
        parts=sorted(numbers)
    elif kind in ("choose","arrange","choose-product","count-product","multiset","parity"):
        if kind=="multiset":
            require(len(fs)==1,"Invalid repeated-letter count")
            w=words(fs)[0]
            counts=sorted(Counter(w).values());result=math.factorial(len(w))//math.prod(math.factorial(k) for k in counts)
            remaining=len(w);other=1
            for k in counts:other*=choose(remaining,k);remaining-=k
            require(result==other,"Multiset check differs");parts=counts
        else:
            numbers=ints(fs)
            if kind=="choose":
                require(len(numbers)==2,"Invalid choose arity");result=choose(*numbers)
            elif kind=="arrange":
                require(len(numbers)==2,"Invalid arrange arity")
                n,k=numbers;require(k<=n,"Invalid permutation")
                result=math.perm(n,k);require(result==math.prod(range(n-k+1,n+1)),"Permutation check differs")
            elif kind=="choose-product":
                require(len(numbers)==4,"Invalid independent groups")
                n,k,m,l=numbers;result=choose(n,k)*choose(m,l)
            elif kind=="count-product":
                require(1<=len(numbers)<=4 and all(numbers),"Invalid product");result=math.prod(numbers)
                require(result==reduce(lambda a,b:a*b,numbers),"Product check differs")
            else:
                require(len(numbers)==3,"Invalid parity arity");n,k,r=numbers
                require(n<=40 and k<=4 and r in (0,1) and k<=n,"Invalid parity domain")
                result=sum(1 for x in combinations(range(1,n+1),k) if sum(x)%2==r)
                odd=(n+1)//2;even=n//2
                require(result==sum(choose(odd,j)*choose(even,k-j) for j in range(k+1)
                    if j%2==r and j<=odd and k-j<=even),"Parity partition differs")
            parts=numbers
        got=[Fraction(result)];shown=[row["note"]]
    elif kind=="word-vowels":
        require(len(fs) in (1,2),"Invalid letter exercise")
        w=words(fs)[0];vowels=sum(c in "aeiou" for c in w)
        require(vowels>0,"No vowels");got=[probability(vowels,len(w))]
        if len(fs)==2:
            letter=words(fs[1:])[0];require(len(letter)==1 and letter in "aeiou","Invalid conditional vowel")
            got.append(probability(w.count(letter),vowels))
        shown=[row["note"]];parts=fs
    elif kind=="word-draw":
        require(len(fs)==4,"Invalid sample")
        w=words(fs[:1])[0];k,n=ints(fs[1:3],24);targets=fs[3]
        require(k<=min(4,len(w)) and n<=k and targets in ("aeiou","s","c"),"Invalid sample condition")
        draws=list(combinations(w,k));q=sum(c in targets for c in w)
        require(len(draws)==choose(len(w),k),"Sample size differs")
        count=sum(sum(c in targets for c in draw)==n for draw in draws)
        require(count==(choose(q,n)*choose(len(w)-q,k-n) if n<=q and k-n<=len(w)-q else 0),"Hypergeometric check differs")
        got=[probability(count,len(draws))];shown=[row["note"]];parts=fs
    elif kind=="word-same":
        require(len(fs)==1,"Invalid paired letter exercise");w=words(fs)[0]
        count=sum(a==b for a,b in combinations(w,2))
        require(count==sum(choose(n,2) for n in Counter(w).values() if n>=2),"Repeated-letter check differs")
        got=[probability(count,choose(len(w),2))];shown=[row["note"]];parts=fs
    elif kind=="word-cross":
        require(len(fs)==2,"Invalid two-word sample");a,b=words(fs)
        count=sum(x==y for x,y in product(a,b))
        require(count==sum(n*Counter(b)[x] for x,n in Counter(a).items()),"Cross-word count differs")
        got=[probability(count,len(a)*len(b))];shown=[row["note"]];parts=sorted(fs)
    elif kind=="positions":
        require(len(fs)==3,"Invalid seat problem");mode=fs[0];n,k=ints(fs[1:],40)
        require(n>=3 and 1<=k<n and mode in ("line","ring") and (mode!="ring" or k==1),"Invalid seat model")
        count=sum(1 for a,b in product(range(n),repeat=2) if a!=b and
            (abs(a-b)==k if mode=="line" else (a-b)%n in (1,n-1)))
        require(count==(2*(n-k) if mode=="line" else 2*n),"Position cross-check differs")
        got=[probability(count,n*(n-1))];shown=[row["note"]];parts=fs
    elif kind=="binomial":
        require(len(fs)==5,"Invalid trial shape")
        n,k,a,b=ints(fs[:4],20);mode=fs[4]
        require(0<=k<=n<=12 and 0<a<b and mode in ("exact","at-least"),"Invalid Bernoulli parameters")
        p=Fraction(a,b);wanted=range(k,n+1) if mode=="at-least" else (k,)
        result=sum(choose(n,j)*p**j*(1-p)**(n-j) for j in wanted)
        alternate=sum(p**sum(seq)*(1-p)**(n-sum(seq)) for seq in product((0,1),repeat=n) if sum(seq) in wanted)
        require(result==alternate,"Bernoulli enumeration differs")
        got=[result];shown=[row["note"]];parts=fs
    elif kind=="multinomial":
        require(len(fs)==6,"Invalid multinomial")
        a,b,c,d,e,f=ints(fs,12);n=a+b+c;den=d+e+f
        require(n<=10 and min(d,e,f)>0,"Invalid multinomial parameters")
        p,q,r=(Fraction(k,den) for k in (d,e,f))
        result=choose(n,a)*choose(n-a,b)*p**a*q**b*r**c
        alt=sum(math.prod((p,q,r)[i] for i in seq) for seq in product(range(3),repeat=n)
            if seq.count(0)==a and seq.count(1)==b and seq.count(2)==c)
        require(result==alt,"Multinomial enumeration differs")
        got=[result];shown=[row["note"]];parts=fs
    else:
        require(kind=="dice-match" and len(fs)==2,"Invalid matching count")
        a,b=ints(fs,40);require(min(a,b)>0,"Invalid dice")
        result=probability(sum(i==j for i,j in product(range(1,a+1),range(1,b+1))),a*b)
        require(result==probability(min(a,b),a*b),"Matching count differs")
        got=[result];shown=[row["note"]];parts=sorted((a,b))
    require(all(re.fullmatch(r"[0-9]{1,18}(?:/[0-9]{1,18})?",v) for v in row["expected"]),"Invalid exact numeric key")
    require(got==[Fraction(v) for v in row["expected"]],"Independent finite-math certificate differs")
    return {"id":row["id"],"source_id":row["source_id"],"locator":row["locator"],
            "topic":row["topic"],"branch":topic["branch"],"tier":row["tier"],
            "question":[row["note"]],"answer":["Verified answer"+(f" ({i+1})" if len(got)>1 else "")+": "+str(k) for i,k in enumerate(got)],
            "verification":"Exact independent counting/number-theory certificate and reviewed answer; finite enumeration or equivalent factorial/Euclidean identity.",
            "review_note":"","fingerprint":fingerprint(kind,parts),"match_expressions":shown}


STAT_KINDS={"centers","center-minimizers","stat-transform","variance-sum","geometric-mean-log",
    "normal-probability","normal-quantile","normal-z","normal-ci","normal-binomial","correlation-invariance",
    "regression-predict","regression-mean","regression-inverse","regression-r2","regression-explained","regression-sums","regression-summary"}

def stat_verify(row,topic):
    kind=row["kind"];fs=row["expressions"];key=row["expected"]
    require(type(fs) is list and 1<=len(fs)<=32 and type(key) is list and 1<=len(key)<=4 and
            not row["positive"] and not row["variables"] and bool(row["note"]),"Invalid statistics record")
    for item in fs:text(item,128)
    def q(raw):
        require(type(raw) is str and re.fullmatch(r"-?[0-9]{1,8}(?:(?:\.[0-9]{1,8})|(?:/[0-9]{1,8}))?",raw),"Expected bounded exact numeric operand")
        f=Fraction(raw);require(abs(f)<=1000000,"Numeric magnitude not reviewed");return f
    values=[q(x) for x in key]
    labels=[];approx=False
    if kind in ("centers","center-minimizers"):
        require(2<=len(fs)<=32,"Invalid sample size")
        data=list(map(q,fs));n=len(data);mean=sum(data)/n
        ordered=sorted(data);med=(ordered[(n-1)//2]+ordered[n//2])/2
        require(mean==statistics.mean(data) and med==statistics.median(data),"Independent center differs")
        if kind=="center-minimizers":
            # Sum of squared deviations is convex with derivative
            # 2*(n*v-sum(data)); absolute deviation has median minimizer.
            z=s.Symbol("v",real=True)
            require(equal(s.diff(sum((s.Rational(a)-z)**2 for a in data),z).subs(z,s.Rational(mean)),0),"Squared-deviation stationary proof differs")
            require(n%2==1 and sum(x<=med for x in data)>n//2 and sum(x>=med for x in data)>n//2,"Absolute-deviation median proof differs")
        got=[mean,med];labels=["Mean" if kind=="centers" else "Squared-deviation minimizer","Median" if kind=="centers" else "Absolute-deviation minimizer"]
        parts=sorted(map(str,data))
    elif kind=="stat-transform":
        require(len(fs)==5,"Invalid affine transformation")
        mean,var,sd,a,b=map(q,fs);require(var==sd*sd and sd>=0 and a!=0,"Invalid source moments")
        got=[a*mean+b,a*a*var,abs(a)*sd];require(got[1]==got[2]**2,"Variance check differs")
        labels=["Mean","Variance","Standard deviation"];parts=fs
    elif kind=="variance-sum":
        require(len(fs)==3,"Invalid two-variable variance")
        va,vb,r=map(q,fs);require(va>0 and vb>0 and abs(r)<=1,"Invalid variance or correlation")
        prod=s.sqrt(s.Rational(va*vb));require(prod.is_Rational,"Unsupported irrational variance key")
        cov=r*Fraction(int(prod.p),int(prod.q))
        got=[va+vb+2*cov,va+vb-2*cov]
        require(min(got)>=0 and sum(got)==2*(va+vb),"Variance/covariance check differs")
        labels=["Variance of sum","Variance of difference"];parts=fs
    elif kind=="correlation-invariance":
        require(len(fs)==1,"Invalid correlation")
        r=q(fs[0]);require(abs(r)<=1,"Impossible Pearson r")
        got=[r,r];labels=["Correlation (pounds/yards)","Correlation (kilograms/meters)"];parts=fs
    elif kind=="geometric-mean-log":
        require(len(fs)==1,"Invalid log mean")
        u=q(fs[0]);got=[10**float(u)];labels=["Geometric mean"];approx=True;parts=fs
        require(abs(math.log10(float(values[0]))-float(u))<=0.0001,"Independent inverse-log check differs")
    elif kind in ("normal-probability","normal-quantile","normal-z","normal-ci","normal-binomial"):
        # Approximate normal answers are explicit decimal results, certified by
        # Python's normal CDF and a separate erf identity/inverse residual.
        std=statistics.NormalDist()
        def phi(z):
            a=std.cdf(z)
            # Independent bounded numerical integration of the density, rather
            # than comparing two wrappers around the same error function.
            require(abs(z)<=12,"Extreme-tail normal problem outside review bound")
            steps=1024;h=z/steps
            density=lambda t:math.exp(-t*t/2)/math.sqrt(2*math.pi)
            b=0.5+h/3*(density(0)+density(z)+4*sum(density(h*i) for i in range(1,steps,2))+2*sum(density(h*i) for i in range(2,steps,2)))
            require(abs(a-b)<1e-7,"Independent quadrature CDF check differs")
            return a
        def quant(p):
            require(0<float(p)<1,"Invalid quantile")
            z=std.inv_cdf(float(p));require(abs(phi(z)-float(p))<1e-10,"Inverse CDF residual differs")
            return z
        if kind=="normal-probability":
            require(len(fs) in (5,6),"Invalid normal area")
            mu,sigma=q(fs[0]),q(fs[1]);mode=fs[2];scale=q(fs[3])
            require(sigma>0 and scale in (1,100) and mode in ("above","below","between","outside"),"Invalid normal area parameters")
            if mode=="between":
                require(len(fs)==6 and q(fs[4])<q(fs[5]),"Invalid interval")
                a,b=(float((q(x)-mu)/sigma) for x in fs[4:])
                probability=phi(b)-phi(a)
            else:
                require(len(fs)==5,"Invalid threshold")
                z=float((q(fs[4])-mu)/sigma)
                probability=1-phi(z) if mode=="above" else phi(z) if mode=="below" else 2*(1-phi(abs(z)))
            got=[probability*float(scale)];labels=["Percentage" if scale==100 else "Probability"];approx=True
        elif kind=="normal-quantile":
            require(len(fs) in (3,4),"Invalid percentile")
            mu,sigma,p=map(q,fs[:3]);require(sigma>0 and 0<p<1,"Invalid normal percentile")
            if len(fs)==4:
                require(fs[3]=="central","Unknown interval")
                z=quant((1+p)/2);got=[float(mu)-float(sigma)*z,float(mu)+float(sigma)*z]
                labels=["Lower endpoint","Upper endpoint"]
            else:
                got=[float(mu)+float(sigma)*quant(p)];labels=["Score"]
            approx=True
        elif kind=="normal-z":
            require(len(fs)==3,"Invalid Z-score")
            mu,sigma,x=map(q,fs);require(sigma>0,"Invalid standard deviation")
            got=[(x-mu)/sigma];labels=["Z-score"]
        elif kind=="normal-ci":
            require(len(fs)>=4,"Invalid confidence interval")
            sigma,p=q(fs[0]),q(fs[1]);data=list(map(q,fs[2:]));require(sigma>0 and 0<p<1,"Invalid known-population CI parameters")
            n=len(data);mean=sum(data)/n;require(mean==statistics.mean(data),"Independent sample mean differs")
            margin=quant((1+p)/2)*float(sigma)/math.sqrt(n)
            got=[float(mean)-margin,float(mean)+margin];labels=["Lower endpoint","Upper endpoint"];approx=True
        else:
            require(len(fs)==4,"Invalid binomial approximation")
            n,lo,hi=(int(q(x)) for x in fs[:3]);p=q(fs[3])
            require(1<=lo<=hi<=n<=60 and 0<p<1 and all(q(x).denominator==1 for x in fs[:3]),"Invalid binomial approximation")
            mean=float(n*p);sd=math.sqrt(float(n*p*(1-p)))
            normal=phi((hi+0.5-mean)/sd)-phi((lo-0.5-mean)/sd)
            exact=sum(Fraction(math.comb(n,k))*p**k*(1-p)**(n-k) for k in range(lo,hi+1))
            require(exact==sum(Fraction(math.factorial(n),math.factorial(k)*math.factorial(n-k))*p**k*(1-p)**(n-k) for k in range(lo,hi+1)),"Exact binomial sum differs")
            got=[normal,float(exact)];labels=["Normal approximation (continuity corrected)","Exact binomial probability (rounded)"];approx=True
        parts=fs
    else:
        data=list(map(q,fs));parts=fs
        if kind in ("regression-predict","regression-mean","regression-inverse"):
            require(len(data)==3 and data[0]!=0,"Invalid regression line")
            slope,intercept,score=data
            got=[slope*score+intercept if kind in ("regression-predict","regression-mean") else (score-intercept)/slope]
            require((got[0]-intercept)/slope==score if kind in ("regression-predict","regression-mean") else slope*got[0]+intercept==score,"Inverse regression check differs")
            labels=["Mean Y" if kind=="regression-mean" else "Predicted score" if kind=="regression-predict" else "Original input"]
        elif kind=="regression-r2":
            require(len(data)==2 and min(data)>=0 and sum(data)>0,"Invalid sums of squares")
            got=[data[0]/sum(data)];labels=["R-squared"]
            require(got[0]==1-data[1]/sum(data),"Complementary variance check differs")
        elif kind=="regression-explained":
            require(len(data)==2 and data[0]>0 and 0<=data[1]<=1,"Invalid total or R-squared")
            got=[data[0]*data[1]];labels=["Explained sum of squares"]
        elif kind=="regression-sums":
            require(len(data)==3 and min(data[:2])>=0 and sum(data[:2])>0 and data[2]>2,"Invalid regression sums")
            a,b,n=data;total=a+b;got=[float(total),math.sqrt(float(b/(n-2))),float(a/total)]
            labels=["Total sum of squares","Standard error of estimate","R-squared"];approx=True
        else:
            require(kind=="regression-summary" and len(data)==5,"Invalid regression summary")
            mx,my,sx,sy,r=data;require(sx>0 and sy>0 and abs(r)<=1,"Invalid sample spread/correlation")
            slope=r*sy/sx;intercept=my-slope*mx
            got=[slope,intercept];require(slope*mx+intercept==my,"Centroid residual differs")
            labels=["Slope","Intercept"]
    require(len(got)==len(values)==len(labels),"Incorrect reviewed statistics answer count")
    if approx:
        require(all(re.fullmatch(r"-?[0-9]{1,8}\.[0-9]{2,6}",v) for v in key),"Approximate statistics must declare decimal precision")
        require(all(abs(float(g)-float(v))<=0.5*10**(-len(raw.split(".")[-1]))+1e-10 for g,v,raw in zip(got,values,key,strict=True)),"Rounded reviewed answer disagrees with independent calculation")
    else:require(got==values,"Exact reviewed statistics answer differs")
    answer=[label+": "+raw+(" (approximately)" if approx else "") for label,raw in zip(labels,key,strict=True)]
    return {"id":row["id"],"source_id":row["source_id"],"locator":row["locator"],"topic":row["topic"],
        "branch":topic["branch"],"tier":row["tier"],"question":[row["note"]],"answer":answer,
        "verification":"Reviewed numerical key checked independently using exact rational identities or bounded normal CDF/inverse residual and stated rounding precision.",
        "review_note":"","fingerprint":fingerprint(kind,parts),"match_expressions":[row["note"]]}


def matrix_verify(row,topic):
    kind=row["kind"];fs=row["expressions"];ans=row["expected"]
    require(type(fs) is list and 2<=len(fs)<=4 and not row["positive"] and not row["variables"] and row["note"],"Invalid matrix problem")
    n=len(fs);m=Math([]);rows=[]
    for raw in fs:
        text(raw,256);items=raw.split(",")
        require(len(items)==n+(1 if kind=="system3" else 0),"Invalid matrix dimensions")
        rows.append([m.parse(item) for item in items])
    M=s.Matrix(rows);A=M[:,:n]
    # Independently evaluate Leibniz formula and fraction-free determinant.
    def independent_det(X):
        order=X.rows;terms=[]
        for p in permutations(range(order)):
            inversions=sum(p[i]>p[j] for i in range(order) for j in range(i+1,order))
            terms.append((-1)**inversions*s.prod(X[i,p[i]] for i in range(order)))
        val=s.expand(sum(terms));require(equal(val,X.det(method="bareiss")),"Independent determinant check differs")
        return val
    D=independent_det(A)
    if kind=="system3":
        require(n==3 and len(ans)==3 and D!=0 and all(q.is_Rational for q in M),"Invalid nonsingular source system")
        B=M[:,n];wants=[m.parse(a) for a in ans];checked=[]
        for i in range(n):
            C=A.copy();C[:,i]=B
            checked.append(independent_det(C)/D)
        require(checked==wants and A*s.Matrix(wants)==B and tuple(wants) in s.linsolve((A,B)),"Reviewed Cramer solution differs")
        keys=["Determinant: "+str(D),"x = "+ans[0]+", y = "+ans[1]+", z = "+ans[2]]
    else:
        require(len(ans)==1 and equal(D,m.parse(ans[0])),"Reviewed determinant differs")
        keys=["Determinant: "+ans[0]]
        if kind=="determinant-proof":
            require(bool(D.free_symbols) or D==0,"Invalid identity")
            if row["id"]=="dickson-1922-126-1":keys.append("The first two rows are proportional (both multiples of [a, b, c]); multilinearity and the vanishing of a determinant with two identical rows imply zero.")
            elif row["id"]=="dickson-1922-126-2":keys.append("The first and third columns are proportional, so subtracting 3/2 times column one from column three leaves a zero column.")
            elif row["id"]=="dickson-1922-126-5":keys.append("Factor a, b, c, d out of the four columns. The remaining Vandermonde determinant factors into the six pairwise differences; the even number of sign reversals does not change the sign.")
            else:keys.append("The determinant vanishes when any two column parameters coincide, so each pairwise difference is a factor. Their total degree equals the determinant's degree; comparing the ascending diagonal monomial fixes the coefficient and sign.")
    prompt=[row["note"],*["[ "+", ".join(raw.split(","))+" ]" for raw in fs]]
    if kind=="determinant-proof":prompt.append("Show that the determinant equals "+ans[0]+".")
    return {"id":row["id"],"source_id":row["source_id"],"locator":row["locator"],"topic":row["topic"],
        "branch":topic["branch"],"tier":row["tier"],"question":prompt,"answer":keys,
        "verification":"Exact Leibniz expansion and separate fraction-free determinant; Cramer determinant, exact residual and linear solve for systems; polynomial identity checked symbolically.",
        "review_note":"","fingerprint":fingerprint(kind,[[str(t) for t in r] for r in rows]),
        "match_expressions":[" ".join(prompt)]}


ENGINEERING_KINDS={"eng-ode-linear","eng-ode-separable","eng-ode-characteristic","eng-ode2-ivp","eng-ode2-particular",
    "eng-laplace","eng-inverse-laplace","eng-fourier-square","eng-heat-time","eng-gradient","eng-divergence","eng-curl","eng-laplacian",
    "eng-matrix-inverse","eng-matrix-lu","eng-eigenvalues","eng-eigenvectors","eng-matrix-operation",
    "eng-numerical-root","eng-interpolation","eng-gauss-legendre","eng-ode-general","eng-fourier-parity","eng-complex-cr","eng-complex-residue","eng-complex-laurent","eng-inverse-laplace-residue","eng-ode-steps","eng-ode-exact-method","eng-pde-eigen","eng-pde-heat","eng-pde-steady","eng-least-squares","eng-pipe-extremum"}


def engineering_verify(row,topic):
    # Independently checked author-origin exercise records only, never evaluated
    # from arbitrary instructor inputs. Keep operation grammar explicit and bounded.
    kind=row["kind"];fs=row["expressions"];ans=row["expected"];variables=row["variables"]
    require(type(fs) is list and 1<=len(fs)<=9 and type(ans) is list and 1<=len(ans)<=9 and type(variables) is list and len(variables)<=3,"Invalid engineering record shape")
    m=Math(row["positive"],allow_complex=kind in ("eng-ode-characteristic","eng-eigenvalues","eng-eigenvectors","eng-complex-residue","eng-complex-cr"))
    vs=[m.symbol(v) for v in variables];parse=m.parse
    simple=lambda a:[parse(v) for v in a]
    check=lambda got,want:require(len(got)==len(want) and all(equal(g,a) for g,a in zip(got,want,strict=True)),"Engineering reviewed key differs")
    def mat(raw):
        require(type(raw) is str and len(raw)<=512,"Invalid engineering matrix")
        rows=[simple(r.split(",")) for r in raw.split(";")]
        require(1<=len(rows)<=4 and 1<=len(rows[0])<=4 and all(len(r)==len(rows[0]) for r in rows),"Invalid matrix dimensions")
        return s.Matrix(rows)
    def matrix_lines(a):return ["[ "+", ".join(r.split(","))+" ]" for r in a.split(";")]
    def check_matrix(got,want):
        require(got.shape==want.shape,"Engineering matrix dimensions differ");check(list(got),list(want))
    def form(f):return str(f).replace("**","^")
    prompt=[];key=[];shown=list(fs);method="";finger=[]
    if kind in ("eng-ode-linear","eng-ode-separable","eng-ode2-ivp","eng-ode2-particular","eng-heat-time"):
        require(len(vs)==1 and len(ans)==1,"Invalid IVP record")
        t=vs[0];sol=parse(ans[0]);vals=simple(fs);y=m.symbol("y")
        if kind=="eng-ode-linear":
            require(len(vals)==4 and not vals[2].free_symbols and all(s.calculus.util.continuous_domain(v,t,s.S.Reals)==s.S.Reals for v in vals[:2]),"Invalid global continuous linear IVP")
            p,g,x0,y0=vals;check([s.diff(sol,t)+p*sol,sol.subs(t,x0)],[g,y0]);prompt=[f"Solve the first-order linear initial-value problem.",f"y' + ({fs[0]})y = {fs[1]}",f"y({fs[2]}) = {fs[3]}"]
        elif kind=="eng-ode-separable":
            require(len(vals)==3 and y in vals[0].free_symbols,"Invalid separable IVP")
            rhs,x0,y0=vals;check([s.diff(sol,t),sol.subs(t,x0)],[rhs.subs(y,sol),y0]);globally_smooth=all(s.calculus.util.continuous_domain(v,y,s.S.Reals)==s.S.Reals for v in (rhs,s.diff(rhs,y)))
            require(globally_smooth or s.ask(s.Q.positive(sol)) is True,"Uncertified positive solution domain")
            prompt=["Solve the separable first-order initial-value problem." if globally_smooth else "Solve the separable first-order initial-value problem on its positive solution interval.","y' = "+fs[0],f"y({fs[1]}) = {fs[2]}"]
        elif kind=="eng-heat-time":
            require(len(vals)==2 and (vals[0]*vals[1]).is_positive is True,"Invalid diffusion mode")
            check([s.diff(sol,t)+(vals[0]*vals[1])*sol,sol.subs(t,0)],[0,1]);prompt=["Find the time eigenfunction, normalized to T(0) = 1.",f"T' + ({fs[0]})({fs[1]}) T = 0"]
        else:
            require(len(vals)==(5 if kind=="eng-ode2-ivp" else 3) and all(t not in q.free_symbols for q in vals[:2]),"Invalid constant-coefficient ODE")
            p,q,g=vals[:3];check([s.diff(sol,t,2)+p*s.diff(sol,t)+q*sol],[g]);prompt=["Solve the second-order initial-value problem." if kind=="eng-ode2-ivp" else "Find a particular solution.",f"y'' + ({fs[0]})y' + ({fs[1]})y = {fs[2]}"]
            if kind=="eng-ode2-ivp":check([sol.subs(t,0),s.diff(sol,t).subs(t,0)],vals[3:]);prompt.append(f"y(0) = {fs[3]}, y'(0) = {fs[4]}")
        key=["Solution: "+ans[0]];method="Exact differential-equation residual, and every stated initial condition; continuous coefficients on the stated interval give a unique linear IVP solution."
        if kind=="eng-ode-separable":method="Exact substituted nonlinear residual and initial value; right-hand side and its derivative are continuous in y." if globally_smooth else "Exact substituted nonlinear residual, initial value and strict positive solution domain; locally Lipschitz on y>0."
        finger=[canonical(v,vs) for v in vals]
    elif kind=="eng-ode-characteristic":
        require(len(fs)==2 and len(ans)==2 and not variables,"Invalid characteristic equation")
        p,q=simple(fs);r1,r2=simple(ans);check([r1+r2,r1*r2],[-p,q]);check([r1**2+p*r1+q,r2**2+p*r2+q],[0,0]);prompt=["Find both characteristic roots, retaining multiplicity.",f"y'' + ({fs[0]})y' + ({fs[1]})y = 0"]
        key=["Roots: "+", ".join(ans)];method="Exact characteristic polynomial and Vieta sum/product; both roots and multiplicity verified.";finger=[str(p),str(q)]
    elif kind in ("eng-laplace","eng-inverse-laplace","eng-inverse-laplace-residue"):
        require(len(vs)==2 and len(fs)==len(ans)==1,"Invalid transform record")
        t,z=vs;original=parse(fs[0] if kind=="eng-laplace" else ans[0]);target=parse(ans[0] if kind=="eng-laplace" else fs[0]);require(z not in original.free_symbols and t not in target.free_symbols and z.is_positive,"Restrict transform to s>0")
        transformed=s.laplace_transform(original,t,z,noconds=True)
        if kind=="eng-inverse-laplace-residue":
            numerator,denominator=s.fraction(s.cancel(target));poles=s.roots(denominator,z)
            require(bool(poles) and sum(poles.values())==s.degree(denominator,z) and all(pole.as_real_imag()[0].is_nonpositive is True for pole in poles),"Unsupported inversion contour")
            residual=sum(s.residue(s.exp(z*t)*numerator/denominator,z,pole) for pole in poles)
            check([s.simplify(s.expand_complex(residual))],[original])
        integral=s.integrate(s.exp(-z*t)*original,(t,0,s.oo));check([transformed,integral],[target,target]);prompt=["Find the Laplace transform for s>0." if kind=="eng-laplace" else "Find the inverse Laplace transform for t>=0.",fs[0]];key=["Transform: "+ans[0] if kind=="eng-laplace" else "Inverse transform: "+ans[0]];method="Independent Laplace-transform algorithm and direct convergent improper integration; exact equality.";finger=[canonical(original,[t]),canonical(target,[z])]
        if kind=="eng-inverse-laplace-residue":method+=" Also independently check the sum of the causal inverse transform residues."
    elif kind=="eng-fourier-square":
        require(fs==["-1","1","pi"] and variables==["x","n"] and len(ans)==3,"Invalid reviewed square wave")
        x,n=vs;N=s.Symbol("N",positive=True,integer=True);a0=s.integrate(-1,(x,-s.pi,0))+s.integrate(1,(x,0,s.pi));an=s.integrate(-s.cos(N*x),(x,-s.pi,0))+s.integrate(s.cos(N*x),(x,0,s.pi));bn=s.integrate(-s.sin(N*x),(x,-s.pi,0))+s.integrate(s.sin(N*x),(x,0,s.pi));check([a0/s.pi,an/s.pi,bn/s.pi],[parse(v).subs(n,N) for v in ans]);prompt=["Find the full Fourier series of the 2*pi-periodic square wave.","f(x) = -1 for -pi < x < 0; +1 for 0 < x < pi.","At discontinuities use the midpoint of the two limits."];key=["a0 = "+ans[0],"an = "+ans[1],"bn = "+ans[2],"f(x) = sum over n>=1 of bn*sin(n*x). At jumps the sum is 0."];method="Exact piecewise integrals over one period with integer harmonics; odd symmetry and midpoint at jumps.";finger=list(fs)
    elif kind=="eng-ode-general":
        require(len(vs)==1 and 3<=len(fs)<=6 and len(ans)==len(fs)-1,"Invalid general solution basis")
        t=vs[0];coeff=simple(fs);functions=simple(ans);order=len(coeff)-1
        require(coeff[0]!=0 and all(t not in c.free_symbols for c in coeff),"ODE coefficients must be constant and leading coefficient nonzero")
        for f in functions:check([sum(c*s.diff(f,t,order-j) for j,c in enumerate(coeff))],[0])
        wronskian=s.wronskian(functions,t).subs(t,0)
        require(wronskian.is_zero is False,"Basis independence not certified")
        prompt=["Find the general solution of the homogeneous constant-coefficient ODE."," + ".join(f"({raw})*D^{order-j}y" for j,raw in enumerate(fs))+" = 0",f"D denotes differentiation with respect to {variables[0]}."]
        key=["General solution: "+" + ".join(f"C{j+1}*({a})" for j,a in enumerate(ans)),"All C constants are arbitrary."]
        method="Exact ODE residual of every fundamental solution and nonzero Wronskian at 0; basis size equals the order, proving completeness.";finger=[str(v/coeff[0]) for v in coeff]
    elif kind=="eng-fourier-parity":
        require(variables==["t","n"] and len(fs)==2 and len(ans)==3 and fs[1] in ("even","odd"),"Invalid Fourier parity record")
        t,n=vs;N=s.Symbol("N",positive=True,integer=True);f=parse(fs[0]);parity=fs[1]
        require(f.is_polynomial(t),"Review requires bounded polynomial half-period")
        if parity=="even":got=[2*s.integrate(f,(t,0,s.pi))/s.pi,2*s.integrate(f*s.cos(N*t),(t,0,s.pi))/s.pi,0]
        else:got=[0,0,2*s.integrate(f*s.sin(N*t),(t,0,s.pi))/s.pi]
        check(got,[parse(a).subs(n,N) for a in ans]);prompt=[f"Find the Fourier series for the 2*pi-periodic {parity} extension.","For 0 <= t <= pi: f(t) = "+fs[0],"Give a0, an and bn for n>=1."]
        key=["a0 = "+ans[0],"an = "+ans[1],"bn = "+ans[2],"f(t) = a0/2 + sum over n>=1 of (an*cos(n*t)+bn*sin(n*t))."]
        method="Exact half-period integration for every integer harmonic using odd/even symmetry; independently reviewed coefficient formulas.";finger=[canonical(f,[t]),parity]
    elif kind=="eng-complex-cr":
        require(variables==["x","y"] and len(fs)==2 and len(ans)==1,"Invalid complex differentiability record");x,y=vs;u,v=simple(fs)
        require(u.is_polynomial(x,y) and v.is_polynomial(x,y),"Only smooth real polynomial components were reviewed")
        r=s.diff(u,x)-s.diff(v,y);q=s.diff(u,y)+s.diff(v,x);sol=s.solve([r,q],[x,y],dict=True)
        if r==q==0:answer="all"
        elif len(sol)==1 and sol[0]=={x:0,y:0}:answer="origin"
        elif (r.is_number and r!=0) or (q.is_number and q!=0):answer="none"
        else:raise ReviewError("Complex differentiability classification not certified")
        require(ans==[answer],"Wrong complex differentiability classification");prompt=["Determine and justify where this function is complex differentiable.",f"f(z) = ({fs[0]}) + i*({fs[1]}), z = x+iy."]
        key=["Cauchy-Riemann differences u_x-v_y = "+form(r)+", u_y+v_x = "+form(q)+".","No point satisfies both conditions." if answer=="none" else "Both conditions hold only at z=0, where f'(0)=0." if answer=="origin" else "Both conditions hold throughout the plane."]
        if answer=="origin":check([s.diff(u,x).subs({x:0,y:0}),s.diff(v,x).subs({x:0,y:0})],[0,0])
        method="Real polynomial components are continuously differentiable. Solve the exact Cauchy-Riemann conditions; they are necessary and sufficient for complex differentiability at a point.";finger=[canonical(u,vs),canonical(v,vs)]
    elif kind=="eng-complex-residue":
        require(variables==["x"] and len(fs)==len(ans)==1,"Invalid rational contour problem");x=vs[0];f=parse(fs[0]);n,d=s.fraction(s.cancel(f));poles=s.roots(d,x);require(poles and all(p.as_real_imag()[1].is_nonzero is True for p in poles) and s.degree(d,x)-s.degree(n,x)>=2,"Unsupported real-line contour")
        upper=[p for p in poles if p.as_real_imag()[1].is_positive is True];require(bool(upper),"No reviewed upper-half-plane pole")
        value=2*s.pi*s.I*sum(s.residue(f,x,p) for p in upper);direct=s.integrate(f,(x,-s.oo,s.oo));check([value,direct],[parse(ans[0]),parse(ans[0])]);prompt=["Evaluate the integral over the real line using the residue theorem.",fs[0],"Integration limits: -infinity to infinity."];key=["Upper-half-plane poles: "+", ".join(form(p) for p in upper),"Integral: "+ans[0]];method="Rational decay at infinity, no real poles, exact upper-half-plane residues and independent improper real integration agree.";finger=[canonical(f,[x])]
    elif kind=="eng-complex-laurent":
        require(variables==["z"] and len(fs)==3 and len(ans)==4,"Invalid Laurent expansion record")
        z=vs[0];f=parse(fs[0]);lo=parse(fs[1]);hi=s.oo if fs[2]=="infinity" else parse(fs[2]);require(lo.is_nonnegative and (hi==s.oo or (hi-lo).is_positive is True),"Invalid annulus")
        a,q,b,r=simple(ans);check([a/(1-q)+b/(1-r)],[f]);
        for ratio in (q,r):
            term=s.cancel(ratio);degree=term.as_powers_dict().get(z,0);c=s.cancel(term/z**degree);require(degree in (-1,1) and z not in c.free_symbols and c.is_real,"Only exact simple geometric ratios")
            largest=abs(c)*hi if degree==1 else abs(c)/lo if lo!=0 else s.oo
            require((largest<=1)==True,"Geometric series fails on annulus")
        prompt=["Find a Laurent or power series centered at z=0 for the stated annulus.",fs[0],fs[1]+" < |z| < "+fs[2]];key=["Sum over n>=0 of ("+ans[0]+")*("+ans[1]+")^n", "+ sum over n>=0 of ("+ans[2]+")*("+ans[3]+")^n", "Both geometric ratios have modulus <1 throughout the stated open annulus."];method="Exact sum of the two geometric series equals the original rational function; monomial ratio bounds prove convergence throughout the required annulus.";finger=[canonical(f,[z]),fs[1],fs[2]]
    elif kind in ("eng-gradient","eng-divergence","eng-curl","eng-laplacian"):
        require(variables==["x","y","z"] and len(fs)==(1 if kind in ("eng-gradient","eng-laplacian") else 3),"Invalid vector calculus record")
        x,y,z=vs;fields=simple(fs);a=simple(ans)
        if kind=="eng-gradient":got=[s.diff(fields[0],v) for v in vs];label="Gradient";prompt=["Find the gradient of the scalar field.",fs[0]]
        elif kind=="eng-laplacian":got=[sum(s.diff(fields[0],v,2) for v in vs)];label="Laplacian";prompt=["Find the scalar Laplacian.",fs[0]]
        elif kind=="eng-divergence":got=[sum(s.diff(f,v) for f,v in zip(fields,vs))];label="Divergence";prompt=["Find the divergence of the vector field.","F = ("+", ".join(fs)+")"]
        else:
            a1,a2,a3=fields;got=[s.diff(a3,y)-s.diff(a2,z),s.diff(a1,z)-s.diff(a3,x),s.diff(a2,x)-s.diff(a1,y)];label="Curl";prompt=["Find the curl of the vector field.","F = ("+", ".join(fs)+")"]
        check(got,a);key=[label+": "+(", ".join(ans) if len(ans)>1 else ans[0])];method="Exact Cartesian partial derivatives in all three components; independently reviewed vector/scalar answer.";finger=[canonical(f,vs) for f in fields]
    elif kind in ("eng-matrix-inverse","eng-matrix-lu","eng-eigenvalues","eng-eigenvectors","eng-matrix-operation"):
        require(not variables,"Matrix record uses exact entries only")
        A=mat(fs[0]);prompt=["Find the inverse." if kind=="eng-matrix-inverse" else "Find a unit-lower/upper LU factorization without pivoting." if kind=="eng-matrix-lu" else "Find the eigenvalues"+(' and a nonzero eigenvector for each.' if kind=="eng-eigenvectors" else '.') if kind.startswith("eng-eigen") else "Perform the indicated matrix operation.",*matrix_lines(fs[0])]
        if kind=="eng-matrix-inverse":
            require(len(fs)==len(ans)==1 and A.rows==A.cols,"Invalid inverse record");B=mat(ans[0]);check_matrix(A*B,s.eye(A.rows));check_matrix(B*A,s.eye(A.rows));check_matrix(A.inv(),B);key=["Inverse:",*matrix_lines(ans[0])]
        elif kind=="eng-matrix-lu":
            require(len(fs)==1 and len(ans)==2 and A.rows==A.cols,"Invalid LU record");L,U=map(mat,ans);require(L.is_lower and U.is_upper and all(L[i,i]==1 for i in range(L.rows)),"Wrong LU triangular factors");check_matrix(L*U,A);key=["L:",*matrix_lines(ans[0]),"U:",*matrix_lines(ans[1])]
        elif kind.startswith("eng-eigen"):
            require(len(fs)==1 and A.rows==A.cols and len(ans)==A.rows,"Invalid eigenvalue multiplicity");roots=[];key=[]
            for raw in ans:
                if kind=="eng-eigenvectors":
                    root,rawv=raw.split(";",1);r=parse(root);v=s.Matrix(simple(rawv.split(",")));require(v.rows==A.rows and any(x!=0 for x in v),"Invalid zero/shape eigenvector");check(list(A*v),list(r*v));key.append("lambda = "+root+"; eigenvector ("+rawv+")")
                else:r=parse(raw);key.append("lambda = "+raw)
                roots.append(r)
            if kind=="eng-eigenvectors":require(len(set(roots))==len(roots),"Repeated eigenvalues require separate eigenspace review")
            q=s.Symbol("q");check([s.expand(s.prod(q-r for r in roots))],[A.charpoly(q).as_expr()]);
        else:
            require(len(fs)==3 and len(ans)==1,"Invalid matrix operation");op=fs[1];B=mat(fs[2]);prompt.insert(1,"A =");prompt.extend(["B =",*matrix_lines(fs[2]),"Compute "+op+" if defined."])
            if op in ("A*B","B*A"):
                left,right=(A,B) if op=="A*B" else (B,A)
                if left.cols!=right.rows:require(ans==["undefined"],"Wrong undefined operation key");key=["Undefined: incompatible inner dimensions."]
                else:check_matrix(left*right,mat(ans[0]));key=["Result:",*matrix_lines(ans[0])]
            elif op in ("B-2*A","3*A-B"):
                if A.shape!=B.shape:require(ans==["undefined"],"Wrong undefined operation key");key=["Undefined: unequal matrix shapes."]
                else:check_matrix(B-2*A if op=="B-2*A" else 3*A-B,mat(ans[0]));key=["Result:",*matrix_lines(ans[0])]
            else:raise ReviewError("Unknown matrix operation")
        method="Exact matrix arithmetic, inverse both identities, LU factor residual, characteristic polynomial and nonzero eigenvector residual as applicable.";finger=list(fs)
    elif kind=="eng-numerical-root":
        require(variables==["x"] and len(fs)==5 and len(ans)==1,"Invalid numerical root record")
        x=vs[0];formula=parse(fs[0]);a,b,n=simple(fs[1:4]);op=fs[4];require(n.is_Integer and 1<=n<=12 and formula.is_polynomial(x) and a.is_Rational and b.is_Rational,"Outside checked iteration budget")
        f=lambda q:formula.subs(x,q);steps=[]
        if op=="bisection":
            require(a<b and f(a)*f(b)<0 and n>=2,"Require a bracket")
            for _ in range(2,int(n)+1):
                c=(a+b)/2;steps.append(c)
                if f(a)*f(c)<=0:b=c
                else:a=c
            result=steps[-1]
        elif op=="newton":
            d=s.diff(formula,x);result=a
            for _ in range(int(n)):require(d.subs(x,result)!=0,"Zero Newton denominator");result=s.cancel(result-f(result)/d.subs(x,result));steps.append(result)
        elif op=="secant":
            require(a!=b and n>=2,"Need two starting points")
            for _ in range(2,int(n)+1):require(f(b)!=f(a),"Zero secant denominator");a,b=b,s.cancel(b-f(b)*(b-a)/(f(b)-f(a)));steps.append(b)
            result=b
        else:raise ReviewError("Unknown numerical method")
        check([result],[parse(ans[0])]);prompt=["Apply the "+op+" method to estimate the positive solution.",fs[0]+" = 0",f"x0 = {fs[1]}"+("" if op=="newton" else ", x1 = "+fs[2])+f"; compute x{fs[3]}."];key=["Iterates: "+", ".join(form(v) for v in steps),"Final exact iterate: "+ans[0]];method="Exact rational recurrence with denominator/bracketing guards; compared with separately reviewed iterate.";finger=list(fs)
    elif kind=="eng-interpolation":
        require(variables==["x"] and fs==["0,0;1,1;2,1","1/2","3/2"] and len(ans) in (3,4),"Invalid interpolation record")
        x=vs[0];points=[tuple(simple(p.split(","))) for p in fs[0].split(";")];q1,q2=simple(fs[1:]);a=simple(ans)
        if len(ans)==3:
            poly=a[0];check([poly.subs(x,u) for u,_ in points],[v for _,v in points]);check([s.interpolate(points,x),poly.subs(x,q1),poly.subs(x,q2)],a);prompt=["Find the quadratic interpolant through (0,0), (1,1), (2,1).", "Evaluate at x = 1/2 and 3/2."];key=["Polynomial: "+ans[0],"Values: "+", ".join(ans[1:])]
        else:
            left,right=a[:2];require(s.degree(left,x)==1 and s.degree(right,x) in (0,1),"Expected piecewise linear functions");check([left.subs(x,0),left.subs(x,1),right.subs(x,1),right.subs(x,2),left.subs(x,q1),right.subs(x,q2)],[0,1,1,1,*a[2:]]);prompt=["Find the two piecewise-linear interpolants through (0,0), (1,1), (2,1).","Evaluate at x = 1/2 and 3/2."];key=["On [0,1]: "+ans[0],"On [1,2]: "+ans[1],"Values: "+", ".join(ans[2:])]
        method="Exact interpolation residual at every node and both requested evaluation points; quadratic cross-checked with independent interpolation.";finger=[*fs,str(len(ans))]
    elif kind=="eng-ode-steps":
        require(variables==["t","y"] and 5<=len(fs)<=8 and fs[0] in ("Euler","Heun","RK4") and len(ans)==len(fs)-4,"Invalid numerical IVP")
        t,y=vs;op=fs[0];f,y0,end=simple(fs[1:4]);hs=simple(fs[4:])
        require(f.is_polynomial(t,y) and f.free_symbols<=set(vs) and s.Poly(f,t,y).total_degree()<=3 and y0.is_Rational and end.is_Rational and end.is_positive,"Only reviewed bounded rational polynomial IVPs")
        def rational(raw):
            require(bool(re.fullmatch(r"-?[0-9]{1,40}(?:/[1-9][0-9]{0,39})?",raw)),"Invalid bounded rational key")
            return s.Rational(raw)
        def slope(a,b):return f.subs({t:a,y:b},simultaneous=True)
        got=[]
        for h in hs:
            n=end/h;require(h.is_Rational and h.is_positive and n.is_Integer and 1<=n<=16,"Invalid IVP step bound")
            v=y0
            for i in range(int(n)):
                ti=i*h;k1=slope(ti,v)
                if op=="Euler":v+=h*k1
                elif op=="Heun":v+=h*(k1+slope(ti+h,v+h*k1))/2
                else:
                    k2=slope(ti+h/2,v+h*k1/2);k3=slope(ti+h/2,v+h*k2/2);k4=slope(ti+h,v+h*k3)
                    v+=h*(k1+2*k2+2*k3+k4)/6
                require(v.is_Rational and abs(int(v.p)).bit_length()<=140 and int(v.q).bit_length()<=140,"IVP recurrence exceeds rational bound")
            got.append(v)
        check(got,[rational(v) for v in ans])
        prompt=["Use the "+op+" method to approximate the stated initial-value problem.",f"y' = {fs[1]}, y(0) = {fs[2]}",f"Find y({fs[3]}) with step size(s): "+", ".join(fs[4:])+"."]
        key=[f"h = {h}: y({fs[3]}) = {v} (approximately {float(g):.8g})" for h,v,g in zip(fs[4:],ans,got,strict=True)]
        method="Exact rational recurrence with explicit Euler, improved Euler (Heun) or classical RK4 slopes; independently calculated Fraction reference values for each step size."
        if row["id"]=="lebl-diffyqs-1-7-6":
            require(op=="Euler" and f==-5*y and y0==1 and end==4 and hs==[1,s.Rational(1,2),s.Rational(1,4)],"Changed reviewed stability exercise")
            first=[(-4)**i for i in range(1,5)];check(first,[-4,16,-64,256])
            prompt.append("Also report the first four h=1 iterates and explain numerical stability.")
            key.append("At h=1: -4, 16, -64, 256. Euler amplification is 1-5*h: its magnitude is greater than 1 for h=1 and 1/2, but less than 1 for h=1/4 (stable decay).")
        if row["id"]=="lebl-diffyqs-1-7-5":
            require(op=="Euler" and f==y and y0==1 and end==1 and hs==[s.Rational(1,5)],"Changed reviewed exponential exercise")
            prompt.append("Use the value as an approximation of e, the exact y(1).")
        finger=[op,canonical(f,vs),str(y0),str(end),*map(str,hs)]
    elif kind=="eng-ode-exact-method":
        require(variables==["t","v","b"] and len(fs)==2 and len(ans)==1 and fs[0] in ("Euler","Heun"),"Invalid method proof")
        t,v,b=vs;op=fs[0];rhs=parse(fs[1]);h=s.Symbol("h",positive=True);sol=parse(ans[0])
        require(rhs in (b,b*t) and ((op=="Euler" and rhs==b) or (op=="Heun" and rhs==b*t)),"Unreviewed exactness proof")
        step=h*rhs if op=="Euler" else h*(rhs+rhs.subs(t,t+h))/2
        check([sol.subs(t,0),s.diff(sol,t),sol.subs(t,t+h)-sol],[v,rhs,step])
        prompt=["Prove that "+op+" gives the exact solution at every uniform time step.",f"y' = {fs[1]}, y(0) = v, b and v constants.","Use step size h>0, t = n*h."]
        key=["Exact value: "+ans[0],"At t=0 the initial value holds. For arbitrary t and h, the method increment equals y(t+h)-y(t); induction gives the formula."]
        method="Symbolic exact initial value, differential residual and one-step recurrence identity for every t and h; induction proves all uniform steps."
        finger=list(fs)
    elif kind=="eng-pde-eigen":
        require(variables==["x","L","n"] and len(fs)==1 and fs[0] in ("DD","NN","ND","periodic") and len(ans)==3,"Invalid spatial spectrum record")
        x,L,n=vs;require(L.is_positive,"Positive interval length required")
        N=s.Symbol("N",integer=True,positive=True);mode=fs[0];lam,phi,other=simple(ans)
        # Real spectrum from integrating -X'' X: the boundary term vanishes
        # for each of DD, NN, ND and periodic. Zero mode follows from X'=0.
        wave={"DD":N*s.pi/L,"NN":N*s.pi/L,"ND":(2*N-1)*s.pi/(2*L),"periodic":2*N*s.pi/L}[mode]
        expected=s.sin(wave*x) if mode=="DD" else s.cos(wave*x)
        second=s.sin(wave*x) if mode=="periodic" else s.Integer(0)
        got=[q.subs(n,N) for q in (lam,phi,other)]
        check(got,[wave**2,expected,second])
        for f in (got[1],got[2]):
            check([s.diff(f,x,2)+got[0]*f],[0])
            bc={"DD":[f.subs(x,0),f.subs(x,L)],"NN":[s.diff(f,x).subs(x,0),s.diff(f,x).subs(x,L)],"ND":[s.diff(f,x).subs(x,0),f.subs(x,L)],"periodic":[f.subs(x,L)-f.subs(x,0),s.diff(f,x).subs(x,L)-s.diff(f,x).subs(x,0)]}[mode]
            check(bc,[0,0])
        boundary={"DD":"X(0)=X(L)=0.","NN":"X'(0)=X'(L)=0.","ND":"X'(0)=0, X(L)=0.","periodic":"X(0)=X(L), X'(0)=X'(L)."}[mode]
        prompt=["Find every eigenvalue and a basis of eigenfunctions of X'' + lambda*X = 0.", "For interval [a,b], a<b, use x as the shifted coordinate from a, and L=b-a.",boundary]
        key=["No negative eigenvalues: integration by parts gives lambda*integral(X^2)=integral((X')^2).",
             "Zero eigenvalue: constant eigenfunctions." if mode in ("NN","periodic") else "No nonzero zero-mode eigenfunctions.",
             "For n=1,2,...: lambda = "+ans[0]+", X = "+ans[1]+(" and "+ans[2] if mode=="periodic" else "")+".",
             "Positive-mode completeness: "+{"DD":"the first boundary gives a sine; the second requires sin(sqrt(lambda)*L)=0.","NN":"the first derivative boundary gives a cosine; the second requires sin(sqrt(lambda)*L)=0.","ND":"the first derivative boundary gives a cosine; the second requires cos(sqrt(lambda)*L)=0.","periodic":"the rotation matrix for the endpoint value and derivative must have eigenvalue 1, so sqrt(lambda)*L is an integer multiple of 2*pi; both sine and cosine qualify."}[mode]]
        method="Exact differential residual and both boundary conditions for all positive integer n; integration-by-parts energy identity excludes negative modes, zero and positive eigenspace classification proves completeness."
        finger=[mode]
    elif kind=="eng-pde-heat":
        require(variables==["x","t"] and len(fs)==4 and len(ans)==1 and fs[0] in ("DD","NN"),"Invalid heat boundary record")
        x,t=vs;mode=fs[0];L,k,f=simple(fs[1:]);u=parse(ans[0]);require(L.is_positive and k.is_positive and not (L.free_symbols|k.free_symbols) and u.free_symbols<=set(vs) and f.free_symbols<={x},"Invalid heat equation domain")
        check([s.diff(u,t)-k*s.diff(u,x,2),u.subs(t,0)],[0,f])
        a=u if mode=="DD" else s.diff(u,x)
        check([a.subs(x,0),a.subs(x,L)],[0,0])
        prompt=["Solve the heat equation with the given boundary and initial data.",f"u_t = ({fs[2]})*u_xx; 0<x<L, L={fs[1]}, t>0.","u(0,t)=u(L,t)=0." if mode=="DD" else "u_x(0,t)=u_x(L,t)=0.","u(x,0) = "+fs[3]]
        key=["Solution: "+ans[0],"Here L = "+fs[1]+". The exact solution satisfies the diffusion PDE, both endpoint conditions and the initial profile."]
        method="Exact PDE differential residual, both boundary identities and initial profile; uniqueness for the continuous finite-mode heat equation with homogeneous boundary data."
        finger=[mode,str(L),str(k),canonical(f,[x])]
    elif kind=="eng-pde-steady":
        require(variables==["x"] and len(fs)==4 and len(ans)==1 and fs[0] in ("DD","NN"),"Invalid steady heat record")
        x=vs[0];mode=fs[0];L,p,q=simple(fs[1:]);u=parse(ans[0]);require(L.is_positive and not L.free_symbols,"Invalid domain")
        check([s.diff(u,x,2)],[0])
        if mode=="DD":
            check([u.subs(x,0),u.subs(x,L)],[p,q]);prompt=["Find the steady-state temperature of a wire.",f"0<x<{fs[1]}; u_xx=0.",f"Left endpoint temperature {fs[2]}, right endpoint temperature {fs[3]}."]
        else:
            require(q==0 and p.free_symbols<={x},"Invalid insulated initial profile");check([s.diff(u,x).subs(x,0),s.diff(u,x).subs(x,L),s.integrate(u,(x,0,L))],[0,0,s.integrate(p,(x,0,L))])
            prompt=["Find the steady-state temperature of an insulated wire.",f"0<x<{fs[1]}; u_xx=0.",f"Both endpoint fluxes zero; initial temperature {fs[2]}."]
        key=["Steady temperature: "+ans[0]]
        method="Exact second derivative and endpoint conditions; insulated case additionally conserves total heat, giving the unique constant mode."
        finger=[mode,str(L),canonical(p,[x]),canonical(q,[x])]
    elif kind=="eng-least-squares":
        require(not variables and len(fs)==2 and fs[0] in ("fit","system") and len(ans)==2,"Invalid least-squares record")
        points=mat(fs[1]);require(points.cols==2 and points.rows>=3,"Expected three or four points")
        A=s.Matrix([[1,points[i,0]] for i in range(points.rows)]);b=points[:,1];gram=A.T*A
        require(gram.det().is_positive and gram[0,0].is_positive,"Rank-deficient regression")
        prompt=["Find the least-squares line y = a+b*x by minimizing the sum of squared vertical residuals." if fs[0]=="fit" else "Write the overdetermined matrix equation A*(a,b)^T = y for a straight-line fit.", "Data points: "+"; ".join("("+", ".join(pair.split(","))+")" for pair in fs[1].split(";"))]
        if fs[0]=="fit":
            v=s.Matrix(simple(ans));check_matrix(gram*v,A.T*b);check_matrix(v,gram.inv()*A.T*b)
            key=["Intercept = "+ans[0]+", slope = "+ans[1]+".","The Hessian of the sum of squares is 2*A^T*A, positive definite, so this is its unique global minimum."]
        else:
            check_matrix(A,mat(ans[0]));check_matrix(b,mat(ans[1]));key=["A:",*matrix_lines(ans[0]),"y:",*matrix_lines(ans[1])]
        method="Exact design matrix, normal equation residual and independent inverse; positive definite Gram matrix certifies unique global least squares." if fs[0]=="fit" else "Every row of the design matrix and observation vector independently reconstructed from the original points."
        finger=[fs[0],str(points)]
    elif kind=="eng-pipe-extremum":
        require(variables==["r","R","c"] and fs==["c"] and len(ans)==2,"Invalid pipe profile")
        r,R,c=vs;require(R.is_positive and c.is_positive,"Require positive radius and pressure coefficient")
        u,maxval=simple(ans)
        check([s.diff(u,r,2)+s.cancel(s.diff(u,r)/r),u.subs(r,R),s.diff(u,r).subs(r,0),u.subs(r,0)],[ -c,0,0,maxval])
        require(s.simplify(s.diff(u,r)/r).is_negative is True,"Central maximum not certified")
        prompt=["Find the radial velocity profile and its maximum for steady circular pipe flow.", "Let c=G/(nu*rho)>0 and radius R>0. Solve u'' + u'/r = -c for 0<r<R; u(R)=0, finite smooth velocity at r=0."]
        key=["Velocity: "+ans[0],"Maximum occurs at r=0 and equals "+ans[1]+"; u'(r)<0 for r>0."]
        method="Exact radial Laplacian and no-slip boundary, regularity at the center, strictly negative outward derivative; the logarithmic homogeneous mode is excluded by regularity."
        finger=["constant-pressure-gradient","circular-pipe"]
    elif kind=="eng-gauss-legendre":
        require(fs==["3"] and len(ans)==2 and not variables,"Invalid Gaussian quadrature record");nodes=simple(ans[0].split(","));weights=simple(ans[1].split(","));require(len(nodes)==len(weights)==3 and all(w.is_positive for w in weights),"Invalid positive quadrature weights")
        check([sum(w*x**k for x,w in zip(nodes,weights)) for k in range(6)],[s.Rational(2,k+1) if k%2==0 else 0 for k in range(6)]);require(all(s.legendre(3,v)==0 or equal(s.legendre(3,v),0) for v in nodes),"Nodes must be Legendre roots");prompt=["Compute the nodes and weights for three-point Gauss-Legendre quadrature on [-1,1].","Use symmetry."];key=["Nodes: "+ans[0],"Weights: "+ans[1]];method="Independent Legendre roots and exact moments through degree five.";finger=list(fs)
    else:raise ReviewError("Unknown engineering verification kind")
    if row["note"]:prompt.append(row["note"])
    # Only complete formula lines; no scalar answer is used for teacher-slide matching.
    return {"id":row["id"],"source_id":row["source_id"],"locator":row["locator"],"topic":row["topic"],"branch":topic["branch"],"tier":row["tier"],
            "question":prompt,"answer":key,"verification":method,"review_note":"","fingerprint":fingerprint(kind,finger),"match_expressions":[" ".join(prompt)]}


SIGNAL_KINDS={"eng-dsp-finite-spectrum","eng-dsp-dft","eng-dsp-finite-transfer",
    "eng-dsp-recurrence-transfer","eng-dsp-recurrence-impulse","eng-dsp-circular-product",
    "eng-dsp-fir-output","eng-dsp-fir-sinus","eng-dsp-frequency-input"}


def signal_verify(row,topic):
    """Exact offline source signal-math certificates, never serve-time input."""
    kind=row["kind"];fs=row["expressions"];ans=row["expected"];variables=row["variables"]
    require(type(fs) is list and 1<=len(fs)<=5 and type(ans) is list and 1<=len(ans)<=2
            and not row["positive"] and type(variables) is list,"Invalid signal exercise shape")
    m=Math([],allow_complex=True)
    z,n,w=(m.symbol(x) for x in ("z","n","w"))
    parse=m.parse
    def same(a,b):return equal(s.expand_complex(a),s.expand_complex(b)) if not (a.free_symbols|b.free_symbols) else equal(a,b)
    def guard(a,b):
        require(same(a,b),"Signal reviewed mathematical key differs")
    def vec(raw,complex_ok=False):
        text(raw,256);out=[parse(t) for t in raw.split(",")]
        require(1<=len(out)<=12 and all(v.is_number and (not v.free_symbols) and v.is_finite is True and (complex_ok or v.is_real is True) for v in out),"Invalid exact bounded signal vector")
        return out
    def integer(raw,bound=12):
        out=parse(raw);require(out.is_Integer and abs(out)<=bound,"Invalid sample index");return int(out)
    def fmt(x):return str(x).replace("**","^").replace("I","i")
    def support(start,values):
        require(-12<=start<=12 and start+len(values)-1<=24,"Signal support bound")
        return {start+k:v for k,v in enumerate(values)}
    def series(d):return s.Add(*(v*z**(-k) for k,v in d.items()))
    def records(d):
        live={k:v for k,v in d.items() if not same(v,s.S.Zero)}
        require(live,"Zero signal requires explicit separate reviewed representation")
        start,end=min(live),max(live);require(end-start<12,"Output support exceeds review bound")
        return start,[s.simplify(live.get(k,s.S.Zero)) for k in range(start,end+1)]
    def vector_label(start,values):
        return ("n="+str(start)+",...,"+str(start+len(values)-1)+": ["+", ".join(fmt(v) for v in values)+"]; zero elsewhere.")
    def vector_answer(d):
        start,values=records(d);require(len(ans)==2 and integer(ans[0])==start,"Incorrect reviewed support")
        want=vec(ans[1],complex_ok=True)
        require(len(want)==len(values),"Incorrect reviewed output length")
        for g,a in zip(values,want,strict=True):guard(g,a)
        return ["Samples "+vector_label(start,want)]
    def rational_key(raw,original_den):
        # The exact frequency representation must not introduce removable
        # holes at additional points. Record literal denominator guards before
        # SymPy cancels them. z=0 is outside the explicit z=exp(i*omega)
        # substitution; otherwise only zeros of the original recurrence
        # denominator are permitted.
        m.denominators.clear()
        target=m.parse(raw,poles=True)
        allowed=s.Poly(s.fraction(s.cancel(original_den))[0]*z,z,extension=True).sqf_part()
        for expression in m.denominators:
            require(expression.free_symbols<={z},"Unexpected reviewed frequency denominator")
            if not expression.free_symbols:
                require(expression.is_zero is False,"Unverified constant denominator")
                continue
            g=s.Poly(s.fraction(s.cancel(expression))[0],z,extension=True).sqf_part()
            require(not g.is_zero and s.gcd(g,allowed).degree()==g.degree(),"Reviewed key introduces additional undefined frequency")
        return target
    def spectrum_answer(d):
        require(len(ans)==1,"Expected one Fourier expression")
        target=rational_key(ans[0],s.S.One);require(target.free_symbols<={z},"Unexpected frequency variable")
        guard(s.cancel(target-series(d)),s.S.Zero)
        # Independently use index/phase evaluation at exact complex roots
        # of unity; coefficient identity above certifies all z on the circle.
        for phase,k in ((s.S.One,0),(-s.S.One,2),(s.I,1),(-s.I,3)):
            direct=s.Add(*(v*(s.cos(s.pi*j*k/2)-s.I*s.sin(s.pi*j*k/2)) for j,v in d.items()))
            guard(target.subs(z,phase),direct)
        return ["Spectrum: "+ans[0],"Use z = exp(i*omega), omega = 2*pi*f."]
    def dft(v,k,sign=-1):
        return [s.simplify(s.Add(*(x*(s.cos(2*s.pi*j*l/k)+sign*s.I*s.sin(2*s.pi*j*l/k)) for j,x in enumerate(v)))) for l in range(k)]
    def recurrence(a,b):
        terms=[(k,"y",v) for k,v in a.items()]+[(k,"x",v) for k,v in b.items()]
        words=[]
        for k,name,v in terms:
            if same(v,s.S.Zero):continue
            offset="n" if k==0 else "n-"+str(k) if k>0 else "n+"+str(-k)
            sign="-" if v.is_negative else "+"
            mag=-v if sign=="-" else v
            item=("" if mag==1 else "("+fmt(mag)+")*")+name+"["+offset+"]"
            words.append((sign,item))
        require(words,"No recurrence terms")
        return "y[n] = "+(("-" if words[0][0]=="-" else "")+words[0][1])+"".join(" "+sign+" "+item for sign,item in words[1:])
    def transfer(a,b):
        require(not a or len(a)<=4 and all(k>0 for k in a),"Feedback bound")
        require(not a or min(b)>=0,"Mixed advanced input and recurrence not part of approved exercise")
        den=1-series(a);num=series(b)
        require(len(ans)==1,"Expected single transfer expression")
        target=rational_key(ans[0],den)
        require(target.free_symbols<={z},"Unexpected transfer variable")
        # Polynomial cross multiplication and independent exact substitution.
        guard(s.cancel(target*den-num),s.S.Zero)
        safe=0
        for point in (s.Integer(2),-s.Integer(3),s.I,-s.I,s.Integer(4)):
            d=den.subs(z,point)
            if not same(d,s.S.Zero):
                guard(target.subs(z,point),num.subs(z,point)/d);safe+=1
        require(safe>=3,"Too few independent nonsingular transfer evaluation points")
        return ["H(z) = "+ans[0],"For the original frequency response, substitute z = exp(i*omega), omega = 2*pi*f, only where the denominator is nonzero."]
    def convolve(a,b):
        support_out={}
        for ka,va in a.items():
            for kb,vb in b.items():
                k=ka+kb;support_out[k]=support_out.get(k,s.S.Zero)+va*vb
        # Independent polynomial product; no truncation or circular wrap.
        guard(s.cancel(series(support_out)-series(a)*series(b)),s.S.Zero)
        return support_out
    def fingerprint_data(data):
        return [[k,fmt(v)] for k,v in sorted(data.items())]
    prompt=[];method="";key=[];finger=[]
    if kind=="eng-dsp-finite-spectrum":
        require(variables==["z","n"] and len(fs)==3,"Invalid finite spectrum exercise")
        first=integer(fs[0]);v=vec(fs[1]);d=support(first,v)
        f=parse(fs[2]);require(f.free_symbols<={n},"Unexpected signal formula variable")
        for j,x in d.items():guard(f.subs(n,j),x)
        key=spectrum_answer(d);prompt=["Find the discrete-time Fourier transform (DTFT).",
            "s[n] = "+fs[2]+" for n="+str(first)+",...,"+str(first+len(v)-1)+"; zero otherwise.",
            "Express the equivalent frequency result using z = exp(i*omega), omega = 2*pi*f."]
        method="Exact finite samples from the original signal, coefficient identity of the finite Laurent sum, and independent phase evaluation at exact roots of unity."
        finger=fingerprint_data(d)
    elif kind=="eng-dsp-dft":
        require(variables==["n"] and len(fs)==2 and len(ans)==1,"Invalid DFT exercise")
        v=vec(fs[0]);k=len(v);require(k==8,"Only the reviewed eight-point source exercise")
        f=parse(fs[1]);require(f.free_symbols<={n},"Unexpected DFT signal variable")
        for j,x in enumerate(v):guard(f.subs(n,j),x)
        want=vec(ans[0],complex_ok=True);require(len(want)==k,"Invalid DFT vector length")
        for g,a in zip(dft(v,k),want,strict=True):guard(g,a)
        for g,a in zip(dft(want,k,1),v,strict=True):guard(g/k,a)
        prompt=["Compute the length-8 DFT of the finite sequence.","s[n] = "+fs[1]+" for n=0,...,7; zero otherwise.","Use X[k] = sum(s[n]*exp(-2*pi*i*k*n/8))."]
        key=["X[0],...,X[7]: ["+", ".join(fmt(x) for x in want)+"]"]
        method="Exact discrete Fourier sum with roots of unity, independent inverse DFT/sample recovery and verified original sequence values."
        finger=fingerprint_data(support(0,v))
    elif kind=="eng-dsp-finite-transfer":
        require(variables==["z"] and len(fs)==2,"Invalid finite transfer exercise")
        first=integer(fs[0]);v=vec(fs[1]);b=support(first,v)
        key=transfer({},b);prompt=["Find the filter's transfer function.","Unit-sample response h[n]: "+vector_label(first,v),
                                    "Use z = exp(i*omega) to express the original frequency response."]
        method="Series of the finite unit-sample response, exact coefficient cross multiplication and nonsingular sample evaluations."
        finger=fingerprint_data(b)
    elif kind in ("eng-dsp-recurrence-transfer","eng-dsp-recurrence-impulse"):
        require(variables==["z"] and len(fs)==3,"Invalid difference equation")
        a={k+1:v for k,v in enumerate(vec(fs[0])) if not same(v,s.S.Zero)}
        b=support(integer(fs[1]),vec(fs[2]))
        require(len(a)<=4 and (not a or min(b)>=0),"Unsupported advanced recurrent source")
        prompt=["Find the filter's transfer function." if kind.endswith("transfer") else "Find its full unit-sample response h[n].",
                recurrence(a,b)]
        if a:prompt.append("Assume initial rest (causal recurrence with no earlier output).")
        if kind.endswith("transfer"):
            prompt.append("Use z = exp(i*omega) to express the original frequency response.")
            key=transfer(a,b);method="Difference-equation coefficient identity, exact polynomial cross multiplication and independent nonsingular complex/rational substitutions."
        else:
            require(len(ans)==2,"Expected complete impulse response samples")
            first=integer(ans[0]);v=vec(ans[1]);candidate=support(first,v)
            # Entire Laurent identity proves completeness of finite response,
            # including exact pole cancellation; no finite-run extrapolation.
            guard(s.cancel(series(candidate)*(1-series(a))-series(b)),s.S.Zero)
            # Separate recurrence from original impulses over support and tail.
            out={}
            for j in range(min(min(b),first,0)-2,max(max(b),max(candidate),0)+max(a,default=0)+3):
                out[j]=b.get(j,s.S.Zero)+s.Add(*(coef*out.get(j-k,s.S.Zero) for k,coef in a.items()))
                guard(out[j],candidate.get(j,s.S.Zero))
            key=vector_answer(candidate);method="Complete finite Laurent identity with original difference equation, plus independently evaluated impulse recurrence including both tails and initial rest."
        finger=[fingerprint_data(a),fingerprint_data(b)]
    elif kind=="eng-dsp-circular-product":
        require(not variables and len(fs)==3 and len(ans)==1,"Invalid circular product exercise")
        k=integer(fs[0]);a,b=vec(fs[1]),vec(fs[2]);require(1<=len(a)<=k and 1<=len(b)<=k<=8,"DFT length outside reviewed bound")
        a=a+[s.S.Zero]*(k-len(a));b=b+[s.S.Zero]*(k-len(b));want=vec(ans[0],complex_ok=True);require(len(want)==k,"Incorrect inverse DFT vector length")
        circular=[s.Add(*(a[j]*b[(l-j)%k] for j in range(k))) for l in range(k)]
        left,right=dft(a,k),dft(b,k);inverse=dft([x*y for x,y in zip(left,right,strict=True)],k,1)
        for g,h,value in zip(circular,inverse,want,strict=True):guard(g,value);guard(h/k,value)
        prompt=["Find the inverse of the product of the two length-"+str(k)+" DFTs.",
                "Both are length-3 unit-height boxcar sequences starting at index 0, zero-padded to length "+str(k)+"."]
        require(a[:3]==b[:3]==[s.S.One]*3 and all(v==0 for v in a[3:]+b[3:]),"Only exact reviewed boxcar inputs")
        key=["Inverse DFT samples: ["+", ".join(fmt(v) for v in want)+"]"]
        method="Exact circular convolution modulo the specified DFT length, independently checked by forward DFT products and inverse DFT reconstruction."
        finger=[k,[fmt(v) for v in a],[fmt(v) for v in b]]
    elif kind=="eng-dsp-fir-output":
        require(not variables and len(fs)==4,"Invalid finite FIR response")
        h=support(integer(fs[0]),vec(fs[1]));x=support(integer(fs[2]),vec(fs[3]))
        y=convolve(h,x);key=vector_answer(y)
        prompt=["Find the filter output for the given input.",recurrence({},h),"Input x[n]: "+vector_label(min(x),list(x.values()))]
        method="Exact finite convolution, independent product of the two Laurent polynomials and complete support/answer coefficient checks."
        finger=[fingerprint_data(h),fingerprint_data(x)]
    elif kind=="eng-dsp-fir-sinus":
        require(variables==["n"] and len(fs)==4 and len(ans)==1 and fs[3]=="cos","Invalid sinusoidal source")
        h=support(integer(fs[0]),vec(fs[1]));omega=parse(fs[2]);require(omega.is_real is True and not omega.free_symbols,"Unexpected frequency")
        result=parse(ans[0]);require(result.free_symbols<={n},"Unexpected output variable")
        direct=s.Add(*(v*s.cos(omega*(n-k)) for k,v in h.items()))
        guard(s.trigsimp(s.expand_trig(direct-result)),s.S.Zero)
        H=s.Add(*(v*(s.cos(omega*k)-s.I*s.sin(omega*k)) for k,v in h.items()))
        check=s.re(s.expand_complex(H))*s.cos(omega*n)-s.im(s.expand_complex(H))*s.sin(omega*n)
        guard(s.trigsimp(check-result),s.S.Zero)
        prompt=["Find the output for the sinusoidal input.",recurrence({},h),"Input x[n] = cos(("+fs[2]+")*n) for all integer n."]
        key=["Output y[n] = "+ans[0]]
        method="Direct exact weighted shifts of the sinusoid and independent complex frequency-response multiplication, checked symbolically."
        finger=[fingerprint_data(h),fmt(omega),"cos"]
    elif kind=="eng-dsp-frequency-input":
        require(variables==["w","z"] and len(fs)==4 and fs[0] in ("impulse","spectrum","sequence"),"Invalid frequency-domain source")
        mode=fs[0];freq=parse(fs[1]);require(freq.free_symbols<={w},"Unexpected frequency-response expression")
        # Decode a finite exponential sum as an exact impulse sequence,
        # independently reconstruct the supplied original frequency formula.
        terms=s.Add.make_args(s.expand(freq.rewrite(s.exp)));h={}
        for term in terms:
            c,phase=term.as_independent(w,as_Add=False)
            if phase==1:k=0
            else:
                require(phase.func==s.exp,"Frequency expansion is not a finite exponential sum")
                lag=s.simplify(phase.args[0]/(-s.I*w));require(lag.is_Integer and abs(lag)<=12,"Frequency phase not an exact bounded integer index")
                k=int(lag)
            require(c.is_number and c.is_finite is True and c.is_real is True,"Invalid impulse coefficient")
            h[k]=h.get(k,s.S.Zero)+c
        direct=s.Add(*(v*s.exp(-s.I*w*k) for k,v in h.items()))
        guard(s.expand((freq-direct).rewrite(s.exp)),s.S.Zero)
        x=support(integer(fs[2]),vec(fs[3]));y=convolve(h,x)
        prompt=["Find the filter's unit-sample response." if mode=="impulse" else "Find the discrete-time Fourier transform (DTFT; no DFT length specified) of the output." if mode=="spectrum" else "Find the full time-domain output.",
                "Frequency response H(exp(i*omega)) = "+fs[1].replace("w","omega")+".",
                "Input x[n]: "+vector_label(min(x),list(x.values()))]
        if mode=="spectrum":
            prompt.append("Express the equivalent frequency result using z = exp(i*omega), omega = 2*pi*f.")
            key=spectrum_answer(y)
        else:key=vector_answer(h if mode=="impulse" else y)
        method="Exact finite exponential-coefficient extraction and reconstitution of the original frequency response, independently convolved input/output and finite Laurent identity."
        finger=[mode,fingerprint_data(h),fingerprint_data(x)]
    else:raise ReviewError("Unknown source signal certificate")
    if row["note"]:prompt.append(row["note"])
    return {"id":row["id"],"source_id":row["source_id"],"locator":row["locator"],"topic":row["topic"],"branch":topic["branch"],"tier":row["tier"],
        "question":prompt,"answer":key,"verification":method,"review_note":"","fingerprint":fingerprint(kind,finger),"match_expressions":[" ".join(prompt)]}


def bulk_linear_verify(row,topic):
    """Verify independently Fraction-derived, exact author numeric task keys."""
    require(row['source_id']=='lebl-diffyqs-2026' and row['note']=='Original author task; exact numeric operands retained.' and re.fullmatch(r'Exercise (?:A\.[1-6]\.[0-9]+(?:\([a-z]\))?|3\.2\.101), author source (?:ap-linear-algebra|ch-systems)\.tex lines [0-9]+-[0-9]+',row['locator']), 'Exact approved bulk author locator required')
    fs=row['expressions'];ans=row['expected'];require(not row['variables'] and not row['positive'] and len(ans)==1 and 2<=len(fs)<=5,'Invalid bulk linear certificate')
    op=fs[0];m=Math([])
    def mat(raw,key=False):
        text(raw,512);rows=[[m.parse(x) for x in r.split(',')] for r in raw.split(';')]
        require(1<=len(rows)<=4 and 1<=len(rows[0])<=4 and all(len(r)==len(rows[0]) for r in rows),'Invalid exact matrix dimensions')
        require(all(x.is_finite is True and x.is_real is True and not x.free_symbols and (key or x.is_Rational) for r in rows for x in r),'Nonliteral matrix input')
        return s.Matrix(rows)
    def eqmat(a,b):require(a.shape==b.shape and all(equal(x,y) for x,y in zip(a,b,strict=True)),'Independent exact matrix result differs')
    def lines(raw):return ['[ '+', '.join(r.split(','))+' ]' for r in raw.split(';')]
    value=ans[0];keys=[];prompt=[];raw=fs[1];got=None;scalar=False
    method='Independent exact symbolic result and structural matrix checks agree with separately computed rational key.'
    if op=='scaled-norm':
        require(len(fs)==3,'Invalid norm scaling');n,c=m.parse(fs[1]),m.parse(fs[2]);require(n.is_Rational and n>0 and c.is_Rational,'Invalid exact norm scaling');got=abs(c)*n;scalar=True
        require(equal(got**2,c**2*n**2),'Norm scaling squared identity');prompt=['Given a vector x with magnitude '+fs[1]+', find the magnitude of '+fs[2]+'x.']
    elif op in ('projection','mapping','basis-matrix'):
        if op=='projection':
            require(len(fs)==3,'Invalid projection');V=mat(fs[1]);U=mat(fs[2]);require(V.shape==U.shape and V.cols==1 and (V.T*V)[0]>0,'Invalid direction');got=V*(V.T*U)[0]/(V.T*V)[0];require(equal(((U-got).T*V)[0],0),'Projection orthogonality differs');prompt=['Find the orthogonal projection of u onto v.','v:',*lines(fs[1]),'u:',*lines(fs[2])]
        elif op=='mapping':
            require(len(fs)==3,'Invalid mapped vector');A=mat(fs[1]);X=mat(fs[2]);require(X.shape==(A.cols,1),'Invalid mapped point');got=A*X;eqmat(got,sum((A[:,i]*X[i] for i in range(A.cols)),s.zeros(A.rows,1)));prompt=['A linear map takes the ordered standard basis vectors to the columns of the following matrix A. Find its image of x.','A:',*lines(fs[1]),'x:',*lines(fs[2])]
        else:
            require(3<=len(fs)<=4,'Invalid basis-image count');cols=[mat(x) for x in fs[1:]];require(all(x.cols==1 and x.shape==cols[0].shape for x in cols),'Invalid basis images');got=s.Matrix.hstack(*cols);require(all(got*s.eye(len(cols))[:,i]==cols[i] for i in range(len(cols))),'Basis-image residual differs');prompt=['Find the matrix of a linear map whose ordered standard basis images are:']+[f'Image of e{i+1}: ('+', '.join(raw.split(';'))+')' for i,raw in enumerate(fs[1:])]
    elif op=='linear-combination':
        require(len(fs) in (3,5),'Invalid scalar/linear combination');c=m.parse(fs[1]);A=mat(fs[2]);require(c.is_Rational,'Nonrational coefficient');prompt=['Calculate the indicated exact vector or matrix operation.',f'Coefficient: {fs[1]}',*lines(fs[2])]
        if len(fs)==3:got=c*A
        else:
            d=m.parse(fs[3]);B=mat(fs[4]);require(d.is_Rational,'Nonrational coefficient');prompt.extend([f'Plus coefficient {fs[3]} times:',*lines(fs[4])]);got=c*A+d*B if A.shape==B.shape else None
        if got is not None:
            require(all(equal(got[i,j],c*A[i,j]+(d*B[i,j] if len(fs)==5 else 0)) for i in range(got.rows) for j in range(got.cols)),'Coefficient identity failed')
    elif op=='product':
        require(len(fs)==3,'Invalid product');A=mat(raw);B=mat(fs[2]);prompt=['Multiply the following matrices if defined.','A:',*lines(raw),'B:',*lines(fs[2])];got=A*B if A.cols==B.rows else None
        if got is not None:eqmat(got,s.Matrix(A.rows,B.cols,lambda i,j:sum(A[i,k]*B[k,j] for k in range(A.cols))))
    else:
        require(len(fs)==2,'Invalid unary matrix operation');A=mat(raw)
        labels={'inverse':'Find the inverse, if invertible.','rref':'Find the reduced row echelon form.','rank':'Find the rank.','determinant':'Find the determinant.','magnitude':'Find the Euclidean magnitude.','unit':'Find the unit vector in the given direction.'}
        require(op in labels,'Unknown exact matrix certificate');prompt=[labels[op],*lines(raw)]
        if op in ('magnitude','unit'):
            require(A.cols==1 and A.rows>=2,'Invalid vector');sq=(A.T*A)[0];require(sq>0,'Zero vector excluded');norm=s.sqrt(sq)
            if op=='magnitude':got=norm;scalar=True
            else:got=A/norm;require(equal((got.T*got)[0],1),'Unit norm differs');eqmat(got*norm,A)
        elif op=='inverse':
            require(A.rows==A.cols,'Invalid square matrix');got=A.inv() if A.det()!=0 else None
            if got is not None:eqmat(A*got,s.eye(A.rows));eqmat(got*A,s.eye(A.rows))
        elif op=='rref':
            got,pivots=A.rref();require(got.rref()[0]==got and len(pivots)==A.rank(),'Pivot/rank identity differs')
        elif op=='rank':
            got=s.Integer(A.rank());scalar=True;require(got==len(A.rref()[1]),'Rank/pivot identity differs')
        elif op=='determinant':
            require(A.rows==A.cols,'Invalid square matrix');got=A.det(method='bareiss');scalar=True
            require(equal(got,A.det(method='berkowitz')),'Determinant methods differ')
    if got is None:require(value=='undefined','Incorrect undefined matrix key');keys=['Undefined for these dimensions or singular matrix.']
    elif scalar:
        parsed=m.parse(value);require(not parsed.free_symbols and equal(got,parsed),'Independent exact scalar result differs');keys=['Result: '+value]
    else:eqmat(got,mat(value,key=True));keys=['Result:',*lines(value)]
    return {'id':row['id'],'source_id':row['source_id'],'locator':row['locator'],'topic':row['topic'],'branch':topic['branch'],'tier':row['tier'],
        'question':prompt,'answer':keys,'verification':method,'review_note':row['note'],'fingerprint':fingerprint('bulk-linear-exact',fs),'match_expressions':[' '.join(prompt)]}


def _linear_span_origins():
    path=ROOT/'docs/question-bank/next-linear-span-authored-review.json'
    require(hashlib.sha256(path.read_bytes()).hexdigest()=='c9b232f884709f74b5db4424f730e91853301dda26544a4733107528745947f6','Exact authored linear review receipt changed')
    doc=read_json(path);out={}
    for record in doc['verified_review_only']:
        locator=record['source_locator']+', author source '+record['source_path']+' lines '+str(record['start_line'])+'-'+str(record['end_line'])
        require(locator not in out and record['source_commit']=='27b9e725d757eb61dccb38dcb7e1a3cbe7250799' and record['source_id']=='lebl-diffyqs-2026' and record['active'] is False,'Invalid authored linear receipt')
        out[locator]=record
    return out


def bulk_linear_span_verify(row,topic):
    """Second strict certificate for precisely reviewed original numeric tasks."""
    require(row['source_id']=='lebl-diffyqs-2026' and row['note']=='Original author task; exact numeric operands retained.' and not row['variables'] and not row['positive'],'Exact authored linear source required')
    require(len(row['expressions'])==2 and len(row['expected'])==1,'Invalid source task shape')
    op,raw=row['expressions']
    source=_linear_span_origins().get(row['locator'])
    require(source is not None and op==source['operation'],'Unknown exact authored task locator')
    operands=json.loads(text(raw),object_pairs_hook=no_duplicate_pairs)
    require(operands==source['operands'],'Authored task operands differ')
    key=json.loads(text(row['expected'][0]),object_pairs_hook=no_duplicate_pairs)
    m=Math([])
    def scalar(v):
        require(type(v) is str and re.fullmatch(r'-?[0-9]+(?:/[1-9][0-9]*)?',v),'Nonliteral rational')
        x=m.parse(v);require(x.is_Rational and x.is_finite,'Nonrational literal');return x
    def matrix(rows):
        require(type(rows) is list and 1<=len(rows)<=4 and all(type(r) is list and 1<=len(r)<=4 and len(r)==len(rows[0]) for r in rows),'Invalid bounded matrix shape')
        return s.Matrix([[scalar(x) for x in r] for r in rows])
    def vector(values):
        require(type(values) is list and 1<=len(values)<=4,'Invalid bounded vector')
        return s.Matrix([scalar(v) for v in values])
    def row_basis(rows,n):
        require(type(rows) is list and len(rows)<=n,'Invalid bounded basis')
        vs=[vector(r) for r in rows];require(all(v.rows==n for v in vs),'Basis dimension differs')
        return s.Matrix.hstack(*vs) if vs else s.zeros(n,0)
    def same(a,b):return a.shape==b.shape and all(equal(x,y) for x,y in zip(a,b,strict=True))
    def fmt(v):return '('+', '.join(str(x) for x in v)+')'
    def rows_fmt(A):return ['[ '+', '.join(str(A[i,j]) for j in range(A.cols))+' ]' for i in range(A.rows)]
    def strict_int(v,w):return type(v) is int and v==w
    def equations(A,b,names):
        answer=[]
        for i in range(A.rows):
            terms=[]
            for j,name in enumerate(names):
                c=A[i,j]
                if not c:continue
                atom=('' if abs(c)==1 else str(abs(c))+'*')+name
                terms.append(('-' if c<0 else '+' if terms else '',atom))
            expression=''.join((' - ' if sign=='-' and k else '-' if sign=='-' else ' + ' if sign=='+' else '')+atom for k,(sign,atom) in enumerate(terms)) or '0'
            answer.append(expression+' = '+str(b[i]))
        return answer
    method='Separate exact rational source review and symbolic rank/residual certificate.'
    if op in ('system','inverse-system'):
        exact_keys(operands,'A b variables');A=matrix(operands['A']);b=vector(operands['b']);names=operands['variables']
        require(A.rows==b.rows and type(names) is list and len(names)==A.cols and len(set(names))==A.cols and all(re.fullmatch(r'[a-z](?:_[1-4])?',x) for x in names),'Invalid exact system')
        rank=A.rank();aug=A.row_join(b).rank()
        require(strict_int(key.get('rank'),rank) and strict_int(key.get('augmented_rank'),aug),'System rank certificate differs')
        if aug>rank:
            exact_keys(key,'kind rank augmented_rank');require(op=='system' and key['kind']=='no-solution' and s.linsolve((A,b))==s.EmptySet,'Inconsistent system certificate differs')
            answers=[f'No solution: rank(A) = {rank}; rank([A|b]) = {aug}.']
        else:
            exact_keys(key,'kind rank augmented_rank free_columns null_basis particular')
            _,pivots=A.rref();free=[j for j in range(A.cols) if j not in pivots]
            require(key['free_columns']==free and key['kind']==('affine-family' if free else 'unique'),'Complete solution classification differs')
            P=vector(key['particular']);N=row_basis(key['null_basis'],A.cols)
            require(P.rows==A.cols and same(A*P,b) and N.cols==len(free) and N.rank()==len(free) and same(A*N,s.zeros(A.rows,N.cols)), 'Incomplete or wrong solution family')
            require(all(P[j]==0 for j in free) and all(N[j,k]==(1 if i==k else 0) for i,j in enumerate(free) for k in range(N.cols)),'Free-variable parameterization differs')
            if op=='inverse-system':
                require(A.rows==A.cols and rank==A.cols and same(A.inv()*b,P),'Inverse solution differs')
            if free:
                answers=['Variable order: '+', '.join(names)+'.','All solutions: '+fmt(P)+' + '+' + '.join('t'+str(k+1)+'*'+fmt(N[:,k]) for k in range(N.cols))+'.','The parameters are arbitrary real numbers.']
            else:answers=[', '.join(v+' = '+str(x) for v,x in zip(names,P,strict=True))]
        prompt=['Solve the linear system'+(' using the inverse of its coefficient matrix.' if op=='inverse-system' else '.'),*equations(A,b,names)]
        matches=prompt[1:];normalized=[]
        for i in range(A.rows):
            data=[*list(A.row(i)),b[i]];scale=next((v for v in data if v),s.S.One);normalized.append(tuple(str(x/scale) for x in data))
        finger=['system',sorted(normalized)]
        method='Independent exact row/augmented rank, complete free-variable family, original residuals'+(' and inverse multiplication.' if op=='inverse-system' else ' and basis dimension.')
    elif op in ('basis','span','gram-schmidt'):
        exact_keys(operands,'source_vectors');A=matrix(operands['source_vectors']).T;exact_keys(key,'basis dimension');N=row_basis(key['basis'],A.rows);rank=A.rank()
        require(strict_int(key['dimension'],rank) and N.cols==rank and N.rank()==rank and A.row_join(N).rank()==rank,'Wrong basis or span dimension')
        if op in ('basis','span'):
            require(all(any(same(N[:,j],A[:,k]) for k in range(A.cols)) for j in range(N.cols)),'Basis must be a source subset')
        else:
            require(rank==A.cols and all((N[:,i].T*N[:,j])[0]==0 for i in range(N.cols) for j in range(i)),'Not a full orthogonal basis')
            expected=s.GramSchmidt([A[:,j] for j in range(A.cols)])
            require(all(same(N[:,j],expected[j]) for j in range(N.cols)),'Gram–Schmidt sequence differs')
        title={'basis':'Find a basis of the subspace spanned by these vectors.','span':'Find a linearly independent subset with the same span.','gram-schmidt':'Use Gram-Schmidt to find an orthogonal basis for the span.'}[op]
        matches=[fmt(A[:,j]) for j in range(A.cols)];prompt=[title,*matches]
        answers=['Basis: '+', '.join(fmt(N[:,j]) for j in range(N.cols))+'.','Dimension: '+str(rank)+'.']
        finger=[op,[[str(x) for x in A[:,j]] for j in range(A.cols)]]
        method='Independent rank, span equality and source-subset certificate.' if op!='gram-schmidt' else 'Independent exact Gram-Schmidt computation, full span and pairwise orthogonality.'
    elif op=='kernel':
        exact_keys(operands,'A');exact_keys(key,'basis nullity');A=matrix(operands['A']);N=row_basis(key['basis'],A.cols);nullity=A.cols-A.rank()
        require(strict_int(key['nullity'],nullity) and N.cols==nullity and N.rank()==nullity and same(A*N,s.zeros(A.rows,nullity)),'Wrong or incomplete nullspace basis')
        require(len(A.nullspace())==nullity,'Independent nullspace dimension differs')
        matches=rows_fmt(A);prompt=['Find a basis of the nullspace of A.',*matches]
        answers=['Nullspace basis: '+(', '.join(fmt(N[:,j]) for j in range(N.cols)) if nullity else 'empty')+'.','Nullity: '+str(nullity)+'.'];finger=[op,A.tolist()]
        method='Independent nullspace dimension, rank-nullity, zero residuals and full independent basis.'
    elif op=='rank-nullity':
        exact_keys(operands,'rows columns column_space_dimension target');exact_keys(key,'rank nullity result')
        rows,cols,rank=operands['rows'],operands['columns'],operands['column_space_dimension']
        require(all(type(v) is int and 0<v<=100 for v in (rows,cols,rank)) and rank<=min(rows,cols),'Invalid rank-nullity premise')
        nullity=cols-rank;targets={'Rank of $A$.':('Find the rank of A.',rank),'Nullity of $A$.':('Find the nullity of A.',nullity),
            'Dimension of the row space of $A$.':('Find the dimension of the row space of A.',rank),'Dimension of the nullspace of $A$.':('Find the dimension of the nullspace of A.',nullity),
            'Size of the maximum subset of linearly independent rows of $A$.':('Find the largest number of linearly independent rows of A.',rank)}
        require(operands['target'] in targets,'Unknown original rank-nullity task')
        task,value=targets[operands['target']];require(strict_int(key['rank'],rank) and strict_int(key['nullity'],nullity) and strict_int(key['result'],value),'Rank-nullity answer differs')
        premise=f'A is a {rows} by {cols} matrix with column-space dimension {rank}.'
        prompt=[premise,task];matches=prompt;answers=['Result: '+str(value)+'.',f'Rank = {rank}; nullity = {cols} - {rank} = {nullity}.']
        finger=[op,rows,cols,rank,operands['target']]
        method='Exact row/column rank equality and rank-nullity identity from the stated premises.'
    else:raise ReviewError('Unsupported exact linear source task')
    require(len(prompt)<=12 and len(answers)<=10 and 1<=len(matches)<=4 and all(text(t) for t in prompt+answers+matches),'Source task exceeds reviewed presentation bound')
    return {'id':row['id'],'source_id':row['source_id'],'locator':row['locator'],'topic':row['topic'],'branch':topic['branch'],'tier':row['tier'],
        'question':prompt,'answer':answers,'verification':method,'review_note':'','fingerprint':fingerprint('bulk-linear-span',json.loads(json.dumps(finger,default=str))),'match_expressions':matches}


def _boelkins_origins():
    path=ROOT/'docs/question-bank/next-active-calculus-review.json'
    require(hashlib.sha256(path.read_bytes()).hexdigest()=='e8aad530297711102211d694f3d09662fb0cfad74eb46ccaded0adb1cd725ba7','Exact authored calculus review receipt changed')
    doc=read_json(path);out={}
    for record in doc['verified_review_only']:
        locator=record['source_path']+' '+record['source_locator']+' evaluation '+record['id'].split('-')[-1]
        require(locator not in out and record['source_commit']=='7a1df88a01aee7e55922bff1513ca2019c0e5af5' and record['active'] is False,'Invalid author calculus receipt')
        out[locator]=record
    return out


def boelkins_integral_verify(row,topic):
    """Real-domain antiderivatives of exact previously reviewed source parts."""
    require(row['source_id']=='boelkins-active-calculus-2e-2025' and row['variables']==['x'] and not row['positive'] and row['note']=='Original author evaluation subpart; explicit real domain.','Exact author calculus source required')
    require(len(row['expressions'])==2 and len(row['expected'])==1,'Invalid authored integral certificate')
    origin=_boelkins_origins().get(row['locator'])
    require(origin is not None and row['id']==origin['id'] and row['expressions']==[origin['normalized_integrand'],origin['real_domain']],'Authored integrand or domain differs')
    # Absolute value and radical are scoped to these exact reviewed source
    # tasks; no broader existing certificate grammar or runtime input changes.
    m=Math([],functions={**FUN,'sqrt':s.sqrt,'Abs':s.Abs});x=m.symbol('x')
    f=m.parse(row['expressions'][0]);A=m.parse(row['expected'][0])
    require(f.free_symbols<={x} and A.free_symbols<={x},'Unexpected calculus variable')
    domain=origin['real_domain'];abs_logs=[v for v in A.atoms(s.log) if v.args[0].func==s.Abs]
    # Work on connected open real intervals. A real log|g| has derivative
    # g'/g exactly where g is differentiable and nonzero; prove domain equality
    # separately before using the formal log derivative.
    if domain.startswith('x != '):
        cases=[(s.tan(x),s.sec(x),'x != pi/2 + k*pi (k integer)','cos(x)'),
               (s.cot(x),s.csc(x),'x != k*pi (k integer)','sin(x)'),
               (s.sec(x),s.sec(x)+s.tan(x),'x != pi/2 + k*pi (k integer)','cos(x)'),
               (s.csc(x),s.csc(x)+s.cot(x),'x != k*pi (k integer)','sin(x)')]
        expected=next((v for v in cases if equal(f,v[0]) and domain==v[2]),None)
        require(expected is not None and len(abs_logs)==1 and equal(abs_logs[0].args[0].args[0],expected[1]),'Unexpected trigonometric log-absolute domain')
        g=abs_logs[0].args[0].args[0]
        # For sec/csc, denominators are nonzero in the stated intervals.
        # For sec+tan or csc+cot, the unit-circle identities prove that a
        # zero numerator implies a zero denominator, already excluded.
        require(equal(s.trigsimp(g* (s.cos(x) if expected[3]=='cos(x)' else s.sin(x))),1 if g in (s.sec(x),s.csc(x)) else 1+(s.sin(x) if expected[3]=='cos(x)' else s.cos(x))),'Trig domain identity differs')
        formal=A.xreplace({abs_logs[0]:s.log(g)})
        require(equal(s.trigsimp(s.diff(formal,x)-f),0),'Trig antiderivative differs')
        domain_line='Work on each open interval with '+expected[3]+' != 0.'
        method='Exact differentiation of log|g| on the complete nonzero trigonometric domain; unit-circle identities prove no additional zeros.'
    elif abs_logs:
        denominator=s.denom(s.cancel(f));roots=s.solveset(denominator,x,domain=s.S.Reals)
        require(isinstance(roots,s.FiniteSet) and 1<=len(roots)<=4,'Unknown real rational integral poles')
        log_roots=s.FiniteSet();substitutions={}
        for v in abs_logs:
            g=v.args[0].args[0];poly=s.Poly(g,x)
            require(poly.degree()==1 and all(c.is_Rational for c in poly.all_coeffs()),'Nonlinear absolute-log argument not approved')
            zeros=s.solveset(g,x,domain=s.S.Reals);require(isinstance(zeros,s.FiniteSet) and len(zeros)==1,'Invalid log zero')
            log_roots=log_roots.union(zeros);substitutions[v]=s.log(g)
        fd=s.calculus.util.continuous_domain(f,x,s.S.Reals);ad=s.calculus.util.continuous_domain(A,x,s.S.Reals)
        require(log_roots==roots and fd==ad==s.Complement(s.S.Reals,roots) and str(fd)==domain,'Rational poles/log domain differs')
        require(equal(s.diff(A.xreplace(substitutions),x),f),'Rational antiderivative differs')
        domain_line='Exclude x = '+', '.join(str(r) for r in sorted(roots,key=s.default_sort_key))+'; use each connected interval.'
        method='Exact rational poles equal the zeros of the real log-absolute arguments; independent derivative on every open interval.'
    else:
        fd=s.calculus.util.continuous_domain(f,x,s.S.Reals);ad=s.calculus.util.continuous_domain(A,x,s.S.Reals)
        require(fd==ad and str(fd)==domain and str(fd.interior)==origin['verified_open_intervals'],'Original antiderivative real/open domain differs')
        require(equal(s.diff(A,x),f),'Exact derivative differs')
        options={'Reals':'Work over the real numbers.','Interval(1, oo)':'Work on x > 1; the integrand also has endpoint x = 1.',
            'Union(Interval(-oo, -1), Interval(1, oo))':'Work on each of x < -1 and x > 1; endpoints are in the integrand domain.',
            'Union(Interval.open(-oo, 0), Interval.open(0, oo))':'Work on each interval with x != 0.'}
        require(domain in options,'Unapproved calculus domain presentation')
        domain_line=options[domain]
        method='Exact symbolic derivative equals the authored integrand on the complete verified real open domain.'
    prompt=['Find the indefinite integral with respect to x.',decimal_display(row['expressions'][0]),domain_line]
    answers=['Antiderivative: '+decimal_display(row['expected'][0])+' + C']
    if domain!='Reals':answers.append('The integration constant is independent on each connected open interval.')
    return {'id':row['id'],'source_id':row['source_id'],'locator':row['locator'],'topic':row['topic'],'branch':topic['branch'],'tier':row['tier'],
        'question':prompt,'answer':answers,'verification':method,'review_note':'','fingerprint':fingerprint('antiderivative',[canonical(f,[x])]),'match_expressions':[decimal_display(row['expressions'][0])]}


def verify(row, topic):
    kind=row["kind"]
    if kind=="bulk-linear-exact":return bulk_linear_verify(row,topic)
    if kind=="bulk-linear-span":return bulk_linear_span_verify(row,topic)
    if kind=="boelkins-domain-antiderivative":return boelkins_integral_verify(row,topic)
    if kind in SIGNAL_KINDS:return signal_verify(row,topic)
    if kind in ENGINEERING_KINDS:return engineering_verify(row,topic)
    if kind in FINITE_KINDS:return finite_verify(row,topic)
    if kind in STAT_KINDS:return stat_verify(row,topic)
    if kind in ("determinant","determinant-proof","system3"):return matrix_verify(row,topic)
    if kind=="continuity-nature":
        require(len(row["expressions"])==2 and len(row["expected"])==1 and row["variables"]==["x"] and not row["positive"],"Invalid continuity record")
        m=Math([]);x=m.symbol("x");formula,point=row["expressions"];f=m.parse(formula);a=m.parse(point)
        left=s.limit(f,x,a,dir="-");right=s.limit(f,x,a,dir="+");at=f.subs(x,a)
        if left in (-s.oo,s.oo) or right in (-s.oo,s.oo):
            result="infinite";reason="At least one one-sided limit is infinite."
        else:
            require(left.is_real is True and right.is_real is True and equal(left,right) and
                    (at.has(s.zoo,s.nan,s.oo,-s.oo) or not equal(at,left)),"Discontinuity classification not certified")
            result="removable";reason="The two finite one-sided limits are equal to "+str(left)+", but the assigned value is missing or different."
        require(row["expected"]==[result],"Reviewed classification differs")
        return {"id":row["id"],"source_id":row["source_id"],"locator":row["locator"],"topic":row["topic"],
            "branch":topic["branch"],"tier":row["tier"],"question":["Classify the discontinuity at x = "+point+".",formula],"answer":[result.capitalize()+" discontinuity.",reason],
            "verification":"Exact one-sided limits and original assigned value; continuity classification independently verified.",
            "review_note":"","fingerprint":fingerprint(kind,[canonical(f,[x]),str(a)]),
            "match_expressions":[formula]}
    m=Math(row["positive"])
    fs=row["expressions"]; expected=row["expected"]; variables=row["variables"]
    require(type(fs) is list and 1<=len(fs)<=4 and type(expected) is list and
            1<=len(expected)<=4 and type(variables) is list and len(variables)<=3
            and len(set(variables))==len(variables), "Invalid expression/answer arity")
    x=[m.symbol(v) for v in variables]
    f=[s.oo if kind=="limit" and i==1 and v=="infinity" else m.parse(v,poles=kind=="equation") for i,v in enumerate(fs)]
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
    elif kind=="implicit-derivative":
        require(len(f)==len(a)==1 and len(x)==2 and set(x)<=f[0].free_symbols,"Invalid implicit differentiation")
        fx=s.diff(f[0],x[0]);fy=s.diff(f[0],x[1])
        require(fy!=0 and equal(fx+fy*a[0],0) and equal(s.idiff(f[0],x[1],x[0]),a[0]),"Implicit derivative differs")
        prompt=["Find dy/dx by implicit differentiation, where the derivative exists.",shown[0]+" = 0"]
        keys=["dy/dx: "+line(expected[0])]
        parts=[canonical(f[0],x)]
        method="Exact chain-rule residual and separate implicit differentiation; requires the partial derivative with respect to y to be nonzero."
    elif kind=="telescoping-series":
        require(len(f)==2 and len(x)==len(a)==1,"Invalid telescoping series")
        n=x[0];term,tel=f
        require(equal(tel-tel.subs(n,n+1),term),"Telescoping identity fails")
        tail=s.limit(tel,n,s.oo)
        require(equal(tel.subs(n,1)-tail,a[0]),"Independent partial-sum limit differs")
        prompt=["Find the sum of the infinite series for n = 1, 2, 3, ... .",shown[0]]
        keys=["Sum: "+line(expected[0])];parts=[canonical(term,x)];shown=[shown[0]]
        method="Exact telescoping identity and limit of finite partial sums; independent reviewed answer."
    elif kind=="limit":
        require(len(f)==2 and len(x)==len(a)==1 and x[0] not in f[1].free_symbols,"Invalid limit shape")
        z=x[0];at=f[1]
        germs=[s.limit(f[0],z,at,dir=d) for d in (("-",) if at==s.oo else ("+","-"))]
        require(all(equal(g,a[0]) for g in germs),"Independent one-sided limits differ")
        prompt=[f"Evaluate the limit as {variables[0]} approaches {shown[1]}.",shown[0]]
        keys=["Limit: "+line(expected[0])];parts=[canonical(f[0],x),str(at)]
        method="Compute the exact limit (both sides at finite points), and compare with independently reviewed result."
    elif kind in ("definite","area-mean","volume","area-between","improper-area"):
        require(len(x)==1 and len(f)==(4 if kind=="area-between" else 3) and len(a)==(2 if kind in ("area-mean","area-between") else 1),"Invalid definite integral shape")
        z=x[0];lo,hi=f[-2:]
        require(z not in lo.free_symbols|hi.free_symbols and (hi-lo).is_positive is True,"Unordered or uncertified bounds")
        expr=f[0]-f[1] if kind=="area-between" else f[0]**2 if kind=="volume" else f[0]
        def nonnegative(curve):
            t=s.Symbol("t",positive=True)
            mapped=curve.subs(z,lo+(hi-lo)*t/(1+t))
            proven=s.simplify(mapped).is_nonnegative is True
            if not proven:
                from sympy.calculus.util import function_range
                values=function_range(curve,z,s.Interval.open(lo,hi))
                proven=values.is_subset(s.Interval(0,s.oo)) is True
            require(proven,"Geometric area sign not certified on interior")
        if kind in ("area-mean","area-between","improper-area"): nonnegative(expr)
        scale=s.pi if kind=="volume" else 1
        got=s.integrate(expr,(z,lo,hi))*scale
        require(equal(got,a[0]),"Definite integral differs")
        prim=s.integrate(expr,z)
        require(not prim.has(s.Integral) and equal(s.diff(prim,z),expr),"Missing exact primitive")
        endpoints=s.limit(prim,z,hi,dir="-")-s.limit(prim,z,lo,dir="+")
        require(equal(endpoints*scale,a[0]),"Independent endpoint evaluation differs")
        if kind=="area-mean":require(equal(got/(hi-lo),a[1]),"Mean value differs")
        if kind=="area-between":
            nonnegative(f[1])
            lower=s.integrate(f[1],z)
            require(not lower.has(s.Integral) and equal(s.diff(lower,z),f[1]) and
                equal(s.integrate(f[1],(z,lo,hi)),a[1]) and
                equal(s.limit(lower,z,hi,dir="-")-s.limit(lower,z,lo,dir="+"),a[1]),"Lower-area certificate differs")
        task={"definite":"Evaluate the definite integral","improper-area":"Find the area under the curve (an improper integral)", "area-mean":"Find the area under the curve and its mean ordinate", "volume":"Find the volume formed about the x-axis", "area-between":"Find the area between the two curves"}[kind]
        prompt=[task+" from "+shown[-2]+" to "+shown[-1]+".",shown[0]]
        if kind=="area-between":prompt.append(shown[1])
        keys=[("Integral" if kind=="definite" else "Volume" if kind=="volume" else "Area")+": "+line(expected[0])]
        if kind=="area-mean":keys.append("Mean ordinate: "+line(expected[1]))
        if kind=="area-between":keys.append("Area beneath lower branch: "+line(expected[1]))
        parts=[canonical(expr,x),str(lo),str(hi)]
        method="Exact definite integral and separately differentiated primitive with one-sided endpoint evaluation; mean value when requested."
    elif kind=="extrema":
        require(len(f)==len(x)==1 and len(a)>0 and len(a)%2==0,"Expected pairs of stationary point and curvature sign")
        z=x[0];derivative=s.diff(f[0],z);roots=s.solveset(derivative,z,domain=s.S.Reals)
        require(isinstance(roots,s.FiniteSet) and set(a[::2])==set(roots),"Stationary roots not complete")
        keys=[]
        for raw,point,sign in zip(expected[::2],a[::2],a[1::2],strict=True):
            second=s.diff(f[0],z,2).subs(z,point)
            require(sign in (-1,1) and (sign==1 and second.is_positive is True or sign==-1 and second.is_negative is True),"Reviewed curvature classification differs")
            keys.append(("Local minimum" if sign==1 else "Local maximum")+" at "+variables[0]+" = "+raw)
        prompt=["Find and classify all stationary points.",shown[0]]
        parts=[canonical(f[0],x)]
        method="Complete real stationary roots and exact nonzero second-derivative classification."
    elif kind in ("projection","prism-volume","pyramid-volume","box-volume"):
        require(not x and len(a)==1 and row["note"],"Invalid geometric certificate")
        if kind=="projection":
            require(len(f)==2 and f[0].is_positive and 0<=f[1]<=90,"Invalid projection shape")
            z=f[0]*s.cos(s.pi*f[1]/180)
            require(equal(z**2+f[0]**2*s.sin(s.pi*f[1]/180)**2,f[0]**2),"Projection identity fails")
        elif kind in ("prism-volume","pyramid-volume"):
            require(len(f)==2 and all(t.is_positive for t in f),"Invalid volume dimensions")
            z=f[0]*f[1]/(3 if kind=="pyramid-volume" else 1)
            h=s.Symbol("h",real=True)
            section=f[0]*(h/f[1])**2 if kind=="pyramid-volume" else f[0]
            require(equal(s.integrate(section,(h,0,f[1])),z),"Cross-section volume check differs")
        else:
            require(len(f)==3 and all(t.is_positive for t in f),"Invalid box dimensions")
            z=s.prod(f)
            require(equal(z/f[0],f[1]*f[2]),"Independent box-volume check differs")
        require(equal(z,a[0]),"Reviewed geometric answer differs")
        prompt=[row["note"]];keys=["Verified result: "+line(expected[0])]
        parts=[str(t) for t in f];shown=[row["note"]]
        method="Exact trigonometric projection identity or independently integrated cross-section volume, checked against an independently authored key."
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
    elif note and kind not in ('equation','system','projection','prism-volume','pyramid-volume','box-volume'):
        prompt.append(note)
    return {"id":row["id"],"source_id":row["source_id"],"locator":row["locator"],
            "topic":row["topic"],"branch":topic["branch"],"tier":row["tier"],
            "question":prompt,"answer":keys,"verification":method,
            "review_note":review_note,"fingerprint":fingerprint(kind,parts),
            "match_expressions":shown}


def compile_bank(doc):
    exact_keys(doc,"schema sources topics questions")
    require(type(doc["schema"]) is int and doc["schema"]==1 and type(doc["sources"]) is list and 1<=len(doc["sources"])<=100 and
            type(doc["topics"]) is list and type(doc["questions"]) is list and
            0<len(doc["questions"])<=3000 and 0<len(doc["topics"])<=120,"Invalid review manifest")
    sources={}
    for row in doc["sources"]:
        exact_keys(row,"id title author edition year rights rights_url source_url reviewed")
        k=slug(row["id"])
        require(k not in sources and APPROVED.get(k)==(row["year"],row["rights_url"],row["source_url"]),
                "Source edition/right is not explicitly approved")
        expected_rights=("CC BY 1.0 Generic; adapted question, independently prepared key; https://creativecommons.org/licenses/by/1.0/" if k=="johnson-ee-2016" else
                         "CC BY 3.0 Hong Kong; adapted question, independently prepared key; https://creativecommons.org/licenses/by/3.0/hk/" if k in {"chasnov-ode-2022","chasnov-numerical-2022","chasnov-matrix-2022","chasnov-vector-2022"} else
                         "CC BY-SA 4.0 International; adapted question and checked key licensed CC BY-SA 4.0; https://creativecommons.org/licenses/by-sa/4.0/" if k in {"lebl-ca-2026","lebl-diffyqs-2026","boelkins-active-calculus-2e-2025"} else
                         "Public domain; explicit publisher dedication" if k=="lane-web-2" else "Public domain in the USA; underlying historical work")
        require(row["rights"]==expected_rights, "Unknown source-rights declaration")
        if k=="boelkins-active-calculus-2e-2025":
            require((row["title"],row["author"],row["edition"])==("Active Calculus Single Variable","Matthew Boelkins","Second edition, 2025, pinned official author repository"),"Incorrect exact author calculus edition")
        if k=="johnson-ee-2016":
            require((row["title"],row["author"],row["edition"])==(
                "Fundamentals of Electrical Engineering I","Don H. Johnson",
                "Rice University / Connexions, 2016 author PDF"),"Incorrect exact author/source edition")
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
