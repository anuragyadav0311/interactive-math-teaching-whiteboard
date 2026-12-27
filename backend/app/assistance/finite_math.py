"""Bounded elementary counting and finite equally-likely probability.

Only structured integer tasks. Closed-form construction is independently
verified using finite dynamic-programming counts, never arbitrary expressions,
random sampling, floating point probability, or model-proposed answers.
"""
from __future__ import annotations
from dataclasses import dataclass
from fractions import Fraction
from math import comb, factorial, perm, prod
import json
import re

MAX_POPULATION=32
MAX_DRAWS=10
MAX_GROUP_TOTAL=24
MAX_GROUPS=5
MAX_BITS=128
MAX_PROOF_BYTES=4096
VERSION='inkplot-finite-math-v1'
_COUNT=re.compile(r'(?:0|[1-9][0-9]{0,38})\Z')
_FRACTION=re.compile(r'(?:0|[1-9][0-9]{0,38})(?:/[1-9][0-9]{0,38})?\Z')
COUNT_KINDS=frozenset(('ordered_selection','unordered_selection','multiset_arrangements'))
PROBABILITY_KINDS=frozenset(('one_draw','with_replacement','without_replacement'))


class FiniteMathError(ValueError):
    """Constant error: do not echo untrusted values."""
    def __init__(self):super().__init__('Invalid or unsupported bounded finite mathematics task.')


def _require(ok):
    if not ok:raise FiniteMathError()


def _integer(v,low,high):
    _require(type(v) is int and low<=v<=high)
    return v


def _bounded(v):
    _require(type(v) is int and v>=0 and v.bit_length()<=MAX_BITS)
    return v


@dataclass(frozen=True)
class FiniteTask:
    kind:str
    population:int|None=None
    size:int|None=None
    groups:tuple[int,...]|None=None
    marked:int|None=None
    draws:int|None=None
    exactly:int|None=None

    def wire(self):
        if self.kind in ('ordered_selection','unordered_selection'):
            return {'kind':self.kind,'population':self.population,'size':self.size}
        if self.kind=='multiset_arrangements':return {'kind':self.kind,'groups':list(self.groups or ())}
        if self.kind=='one_draw':return {'kind':self.kind,'population':self.population,'marked':self.marked}
        if self.kind in ('with_replacement','without_replacement'):
            return {'kind':self.kind,'population':self.population,'marked':self.marked,'draws':self.draws,'exactly':self.exactly}
        raise FiniteMathError()


def parse_task(raw):
    _require(type(raw) is dict and type(raw.get('kind')) is str)
    kind=raw['kind']
    if kind in ('ordered_selection','unordered_selection'):
        _require(set(raw)=={'kind','population','size'})
        n=_integer(raw['population'],0,MAX_POPULATION);size=_integer(raw['size'],0,n)
        return FiniteTask(kind,population=n,size=size)
    if kind=='multiset_arrangements':
        _require(set(raw)=={'kind','groups'} and type(raw['groups']) is list and 2<=len(raw['groups'])<=MAX_GROUPS)
        groups=tuple(sorted((_integer(v,1,MAX_GROUP_TOTAL) for v in raw['groups']),reverse=True))
        _require(sum(groups)<=MAX_GROUP_TOTAL)
        return FiniteTask(kind,groups=groups)
    if kind in PROBABILITY_KINDS:
        _require(set(raw)==({'kind','population','marked'} if kind=='one_draw' else {'kind','population','marked','draws','exactly'}))
        n=_integer(raw['population'],1,MAX_POPULATION);marked=_integer(raw['marked'],0,n)
        if kind=='one_draw':return FiniteTask(kind,population=n,marked=marked)
        draws=_integer(raw['draws'],1,MAX_DRAWS if kind=='with_replacement' else min(n,MAX_DRAWS))
        exactly=_integer(raw['exactly'],0,draws)
        # Impossible marked counts are valid zero-probability events, not
        # impossible sample spaces. Sampling more than n is rejected.
        return FiniteTask(kind,population=n,marked=marked,draws=draws,exactly=exactly)
    raise FiniteMathError()


def _canonical(task):
    _require(isinstance(task,FiniteTask) and parse_task(task.wire())==task)
    return task


def _choose(n,k):return comb(n,k) if 0<=k<=n else 0


def solve_finite(task):
    """Primary integer closed forms. Candidate proof must independently agree."""
    _canonical(task);kind=task.kind;n=task.population;k=task.size
    count=favourable=total=probability=None
    if kind=='ordered_selection':count=perm(n,k)
    elif kind=='unordered_selection':count=comb(n,k)
    elif kind=='multiset_arrangements':
        groups=task.groups;divisor=prod(factorial(g) for g in groups);numerator=factorial(sum(groups))
        _require(numerator%divisor==0);count=numerator//divisor
    elif kind=='one_draw':favourable,total=task.marked,n
    else:
        draws,marked,exactly=task.draws,task.marked,task.exactly
        if kind=='with_replacement':
            favourable=comb(draws,exactly)*marked**exactly*(n-marked)**(draws-exactly);total=n**draws
        else:
            favourable=_choose(marked,exactly)*_choose(n-marked,draws-exactly);total=comb(n,draws)
    if kind in PROBABILITY_KINDS:
        _bounded(favourable);_bounded(total);_require(0<=favourable<=total and total>0)
        probability=str(Fraction(favourable,total))
    else:_bounded(count)
    raw={'schema_version':1,'kind':'finite_math_checked','engine_version':VERSION,'task':task.wire(),
         'outcome':'count' if kind in COUNT_KINDS else 'probability',
         'count':None if count is None else str(count),'favourable':None if favourable is None else str(favourable),
         'total':None if total is None else str(total),'probability':probability}
    return verify_finite_result(task,raw)


def _pascal(n,k):
    """Independent subset count by one-item include/exclude recurrence."""
    if k<0 or k>n:return 0
    row=[1]+[0]*k
    for i in range(n):
        for j in range(min(i+1,k),0,-1):row[j]=_bounded(row[j]+row[j-1])
    return row[k]


def _orders(k):
    answer=1
    for i in range(2,k+1):answer=_bounded(answer*i)
    return answer


def _replacement_counts(n,marked,draws):
    counts=[1]
    for _ in range(draws):
        nxt=[0]*(len(counts)+1)
        for successes,v in enumerate(counts):
            nxt[successes]=_bounded(nxt[successes]+v*(n-marked))
            nxt[successes+1]=_bounded(nxt[successes+1]+v*marked)
        counts=nxt
    return counts


def _subset_marked_counts(n,marked,draws):
    # Process each distinct token exactly once. The descending sample size
    # transition ensures no replacement; the marked-count axis tracks exact r.
    rows=[[0]*(draws+1) for _ in range(draws+1)];rows[0][0]=1
    for i in range(n):
        mark=int(i<marked)
        for j in range(min(i+1,draws),0,-1):
            for r in range(mark,j+1):rows[j][r]=_bounded(rows[j][r]+rows[j-1][r-mark])
    return rows[draws]


def _read_count(raw):
    _require(type(raw) is str and len(raw)<=39 and _COUNT.fullmatch(raw) is not None)
    return _bounded(int(raw))


def _read_probability(raw):
    _require(type(raw) is str and len(raw)<=79 and _FRACTION.fullmatch(raw) is not None)
    v=Fraction(raw);_require(str(v)==raw and 0<=v<=1 and v.numerator.bit_length()<=MAX_BITS and 0<v.denominator.bit_length()<=MAX_BITS)
    return v


def verify_finite_result(task,raw):
    """Independent proof checker: exact finite DP counts and reduced fraction.

    Does not call the primary solver, math.comb, math.perm or math.factorial.
    Canonical task and all fields are bound to the exact teacher question.
    """
    try:
        _canonical(task);_require(type(raw) is dict and set(raw)=={'schema_version','kind','engine_version','task','outcome','count','favourable','total','probability'})
        _require(type(raw['schema_version']) is int and raw['schema_version']==1 and raw['kind']=='finite_math_checked' and raw['engine_version']==VERSION)
        _require(raw['task']==task.wire() and parse_task(raw['task'])==task)
        _require(len(json.dumps(raw,ensure_ascii=True,allow_nan=False).encode())<=MAX_PROOF_BYTES)
        kind=task.kind;n=task.population;k=task.size
        if kind in COUNT_KINDS:
            _require(raw['outcome']=='count' and raw['favourable'] is None and raw['total'] is None and raw['probability'] is None)
            if kind=='ordered_selection':expected=_bounded(_pascal(n,k)*_orders(k))
            elif kind=='unordered_selection':expected=_pascal(n,k)
            else:
                # Successively insert each group into distinct positions.
                used=0;expected=1
                for g in task.groups:
                    expected=_bounded(expected*_pascal(used+g,g));used+=g
            _require(_read_count(raw['count'])==expected)
        else:
            _require(raw['outcome']=='probability' and raw['count'] is None)
            if kind=='one_draw':
                # Direct finite labelled outcomes rather than the primary m/n.
                labels=tuple(i<task.marked for i in range(n));favourable=sum(labels);total=len(labels)
            else:
                d=task.draws;m=task.marked;r=task.exactly
                counts=_replacement_counts(n,m,d) if kind=='with_replacement' else _subset_marked_counts(n,m,d)
                favourable=counts[r];total=_bounded(sum(counts));_require(total>0)
                if kind=='without_replacement':_require(total==_pascal(n,d))
            _require(_read_count(raw['favourable'])==favourable and _read_count(raw['total'])==total and 0<=favourable<=total and total>0)
            value=_read_probability(raw['probability'])
            _require(value.numerator*total==value.denominator*favourable)
        return raw
    except (FiniteMathError,ValueError,TypeError,KeyError,ZeroDivisionError,OverflowError,RecursionError):
        raise FiniteMathError() from None
