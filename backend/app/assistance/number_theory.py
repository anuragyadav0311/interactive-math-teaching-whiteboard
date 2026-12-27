"""Bounded exact elementary number theory. No arbitrary expression execution.

Each primary answer is certified independently by finite integer arguments:
common divisor/multiple minimality, Euclidean quotient uniqueness, or a complete
finite modular-residue cycle (including a non-coprime transient).
"""
from __future__ import annotations
from dataclasses import dataclass
from math import gcd, lcm
import json

VERSION='inkplot-number-theory-v1'
MAX_FACTOR=512
MAX_DIVIDEND=9999
MAX_MODULUS=97
MAX_EXPONENT=1_000_000_000
MAX_PROOF_BYTES=2048
KINDS=frozenset(('gcd_lcm','euclidean_remainder','modular_power'))


class NumberTheoryError(ValueError):
    def __init__(self):super().__init__('Invalid or unsupported bounded elementary number theory task.')


def _require(ok):
    if not ok:raise NumberTheoryError()


def _integer(value,low,high):
    _require(type(value) is int and low<=value<=high)
    return value


@dataclass(frozen=True)
class NumberTask:
    kind:str
    first:int|None=None
    second:int|None=None
    dividend:int|None=None
    modulus:int|None=None
    base:int|None=None
    exponent:int|None=None

    def wire(self):
        if self.kind=='gcd_lcm':return {'kind':self.kind,'first':self.first,'second':self.second}
        if self.kind=='euclidean_remainder':return {'kind':self.kind,'dividend':self.dividend,'modulus':self.modulus}
        if self.kind=='modular_power':return {'kind':self.kind,'base':self.base,'exponent':self.exponent,'modulus':self.modulus}
        raise NumberTheoryError()


def parse_number_task(raw):
    _require(type(raw) is dict and type(raw.get('kind')) is str)
    kind=raw['kind']
    if kind=='gcd_lcm':
        _require(set(raw)=={'kind','first','second'})
        a,b=sorted((_integer(raw['first'],1,MAX_FACTOR),_integer(raw['second'],1,MAX_FACTOR)),reverse=True)
        return NumberTask(kind,first=a,second=b)
    if kind=='euclidean_remainder':
        _require(set(raw)=={'kind','dividend','modulus'})
        return NumberTask(kind,dividend=_integer(raw['dividend'],-MAX_DIVIDEND,MAX_DIVIDEND),modulus=_integer(raw['modulus'],2,MAX_MODULUS))
    if kind=='modular_power':
        _require(set(raw)=={'kind','base','exponent','modulus'})
        return NumberTask(kind,base=_integer(raw['base'],-MAX_DIVIDEND,MAX_DIVIDEND),exponent=_integer(raw['exponent'],1,MAX_EXPONENT),modulus=_integer(raw['modulus'],2,MAX_MODULUS))
    raise NumberTheoryError()


def _canonical(task):
    _require(isinstance(task,NumberTask) and parse_number_task(task.wire())==task)
    return task


def _residue_cycle(base,modulus):
    """Exact deterministic recurrence from exponent 0, even if not coprime.

    At most modulus unique residues; the first repeated state proves a complete
    cycle and any transient. No primality assumption, large integer power, or
    loop proportional to the requested exponent.
    """
    residues=[];seen={};r=1
    while r not in seen:
        _require(len(residues)<modulus)
        seen[r]=len(residues);residues.append(r)
        r=(r*base)%modulus
    start=seen[r];period=len(residues)-start
    _require(0<=start<len(residues)<=modulus and period>0)
    return residues,start,period


def solve_number(task):
    _canonical(task)
    raw={'schema_version':1,'kind':'number_theory_checked','engine_version':VERSION,'task':task.wire(),
         'gcd':None,'lcm':None,'quotient':None,'remainder':None,'cycle_start':None,'cycle_length':None}
    if task.kind=='gcd_lcm':
        raw['gcd']=gcd(task.first,task.second);raw['lcm']=lcm(task.first,task.second)
    elif task.kind=='euclidean_remainder':raw['quotient'],raw['remainder']=divmod(task.dividend,task.modulus)
    else:
        raw['remainder']=pow(task.base,task.exponent,task.modulus)
        _,raw['cycle_start'],raw['cycle_length']=_residue_cycle(task.base,task.modulus)
    return verify_number_result(task,raw)


def verify_number_result(task,raw):
    """Independent complete integer evidence; never invoke gcd/lcm/pow solver.

    For GCD and LCM enumerate divisors and bounded multiples separately.
    For Euclidean division a*n+r=x and 0<=r<n imply a unique integer pair.
    For modular powers replay only the first complete finite residue cycle and
    select the exact exponent's index, including a possible non-coprime prefix.
    """
    try:
        _canonical(task)
        _require(type(raw) is dict and set(raw)=={'schema_version','kind','engine_version','task','gcd','lcm','quotient','remainder','cycle_start','cycle_length'})
        _require(type(raw['schema_version']) is int and raw['schema_version']==1 and raw['kind']=='number_theory_checked' and raw['engine_version']==VERSION)
        _require(raw['task']==task.wire() and parse_number_task(raw['task'])==task)
        _require(len(json.dumps(raw,ensure_ascii=True,allow_nan=False).encode())<=MAX_PROOF_BYTES)
        if task.kind=='gcd_lcm':
            _require(all(raw[k] is None for k in ('quotient','remainder','cycle_start','cycle_length')))
            a,b=task.first,task.second;g=_integer(raw['gcd'],1,b);l=_integer(raw['lcm'],a,a*b)
            largest=max(k for k in range(1,b+1) if a%k==0 and b%k==0)
            least=next(k for k in range(a,a*b+1,a) if k%b==0)
            _require(g==largest and l==least and g*l==a*b)
        elif task.kind=='euclidean_remainder':
            _require(all(raw[k] is None for k in ('gcd','lcm','cycle_start','cycle_length')))
            q=_integer(raw['quotient'],-MAX_DIVIDEND,MAX_DIVIDEND);r=_integer(raw['remainder'],0,task.modulus-1)
            _require(q*task.modulus+r==task.dividend)
        else:
            _require(all(raw[k] is None for k in ('gcd','lcm','quotient')))
            r=_integer(raw['remainder'],0,task.modulus-1)
            start=_integer(raw['cycle_start'],0,task.modulus-1);period=_integer(raw['cycle_length'],1,task.modulus)
            values,expected_start,expected_period=_residue_cycle(task.base,task.modulus)
            _require((start,period)==(expected_start,expected_period))
            index=task.exponent if task.exponent<start else start+(task.exponent-start)%period
            _require(index<len(values) and r==values[index])
        return raw
    except (NumberTheoryError,ValueError,TypeError,KeyError,ZeroDivisionError,OverflowError,RecursionError,StopIteration):
        raise NumberTheoryError() from None
