#!/usr/bin/env python3
"""Convert only exact already-reviewed source certificates to a reviewed pack.

No model or raw source data executes. This creates an offline candidate only;
the production manifest is never modified by this script.
"""
from __future__ import annotations
import argparse
from collections import Counter
from pathlib import Path
import hashlib
import json
import sys
import importlib.util
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('review_compiler',ROOT/'docs/question-bank/compile.py')
compiler=importlib.util.module_from_spec(spec);spec.loader.exec_module(compiler)

def compact(value):return json.dumps(value,sort_keys=True,ensure_ascii=True,separators=(',',':'))
TOPICS=[
 {'id':'bulk-linear-system-solutions','branch':'linear-algebra','title':'Complete linear systems','description':'Unique, inconsistent and complete affine solution sets; exact rank and residual checks.'},
 {'id':'bulk-linear-inverse-systems','branch':'linear-algebra','title':'Solving systems using inverses','description':'Original numeric system tasks requiring the inverse of the coefficient matrix.'},
 {'id':'bulk-linear-basis-span','branch':'linear-algebra','title':'Bases, dimension and span','description':'Find a valid basis or independent spanning subset of given vectors.'},
 {'id':'bulk-linear-nullspace','branch':'linear-algebra','title':'Nullspace and rank-nullity','description':'Complete kernel bases, dimension and rank-nullity from exact matrices or stated premises.'},
 {'id':'bulk-linear-gram-schmidt','branch':'linear-algebra','title':'Gram-Schmidt orthogonal bases','description':'Construct a complete orthogonal basis using exact rational projections.'},
 {'id':'bulk-calculus-trig-integrals','branch':'calculus','title':'Trigonometric integrals and real intervals','description':'Original trig antiderivatives, including logarithms with absolute values on their full valid intervals.'},
 {'id':'bulk-calculus-radical-integrals','branch':'calculus','title':'Radical integrals by substitution','description':'Exact radical antiderivatives with explicitly preserved real domains.'},
 {'id':'bulk-calculus-combined-integrals','branch':'calculus','title':'Substitution and integration by parts','description':'Combined chain-rule, exponential, trigonometric and logarithmic integral evaluations.'},
 {'id':'bulk-calculus-rational-integrals','branch':'calculus','title':'Rational integrals and partial fractions','description':'Exact rational antiderivatives, real poles and connected intervals.'},
]
def linear_rows():
    origins=compiler._linear_span_origins();out=[]
    for locator,r in origins.items():
        op=r['operation'];o=r['operands'];result=r['independent_exact_result']
        if op=='system':
            topic='bulk-linear-system-solutions';tier='Challenge' if result['kind']!='unique' else 'Easy' if len(o['variables'])==2 else 'Standard'
        elif op=='inverse-system':
            topic='bulk-linear-inverse-systems';tier='Standard'
        elif op in ('basis','span'):
            topic='bulk-linear-basis-span';tier='Easy' if op=='basis' and len(o['source_vectors'])<=2 else 'Standard'
        elif op=='kernel':
            topic='bulk-linear-nullspace';tier='Challenge' if len(o['A'][0])>=4 else 'Standard'
        elif op=='rank-nullity':
            topic='bulk-linear-nullspace';tier='Easy'
        elif op=='gram-schmidt':
            topic='bulk-linear-gram-schmidt';tier='Challenge' if len(o['source_vectors'])>=3 else 'Standard'
        else:raise ValueError('Unknown original task')
        suffix=r['source_locator'].removeprefix('Exercise ').lower().replace('.','-').replace('(','-').replace(')','')
        out.append({'id':'lebl-diffyqs-'+suffix,'source_id':'lebl-diffyqs-2026','locator':locator,'topic':topic,'tier':tier,'kind':'bulk-linear-span','expressions':[op,compact(o)],'variables':[],'expected':[compact(result)],'positive':[],'note':'Original author task; exact numeric operands retained.'})
    return out

def calculus_rows():
    result=[]
    for locator,r in compiler._boelkins_origins().items():
        dom=r['real_domain'];formula=r['normalized_integrand'];path=r['source_path']
        if path.endswith('5-5.xml'):topic='bulk-calculus-rational-integrals';tier='Challenge'
        elif 'sqrt(' in formula:topic='bulk-calculus-radical-integrals';tier='Standard' if formula=='x*sqrt(x - 1)' else 'Challenge'
        elif path.endswith('5-3.xml'):topic='bulk-calculus-trig-integrals';tier='Easy' if formula in ('tan(x)','cot(x)') else 'Standard'
        else:topic='bulk-calculus-combined-integrals';tier='Challenge' if formula in ('exp(2*x)*cos(exp(x))','x**5*cos(x**3)','x**7*sin(x**4)') else 'Standard'
        result.append({'id':r['id'],'source_id':'boelkins-active-calculus-2e-2025','locator':locator,'topic':topic,'tier':tier,'kind':'boelkins-domain-antiderivative','expressions':[formula,dom],'variables':['x'],'expected':[r['normalized_verified_author_key']],'positive':[],'note':'Original author evaluation subpart; explicit real domain.'})
    return result

def construct():
    base=compiler.read_json(compiler.SOURCE)
    source=next(x for x in base['sources'] if x['id']=='lebl-diffyqs-2026')
    author={'id':'boelkins-active-calculus-2e-2025','title':'Active Calculus Single Variable','author':'Matthew Boelkins','edition':'Second edition, 2025, pinned official author repository','year':2025,'rights':'CC BY-SA 4.0 International; adapted question and checked key licensed CC BY-SA 4.0; https://creativecommons.org/licenses/by-sa/4.0/','rights_url':'https://creativecommons.org/licenses/by-sa/4.0/','source_url':'https://activecalculus.org/single/','reviewed':'2026-12-29'}
    return {'schema':1,'sources':[source,author],'topics':TOPICS,'questions':linear_rows()+calculus_rows()}

def save(path,data):
    with path.open('xb') as f:f.write(data)

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--review',type=Path,required=True);p.add_argument('--compiled',type=Path,required=True);a=p.parse_args()
    doc=construct();actual=compiler.compile_bank(doc)
    assert len(actual['questions'])==len(doc['questions'])==64 and actual['duplicate_ids']==[]
    save(a.review,compiler.canonical_bytes(doc));save(a.compiled,compiler.canonical_bytes(actual))
    print('REVIEW_ONLY',len(actual['questions']),dict(Counter(x['tier'] for x in actual['questions'])),hashlib.sha256(a.compiled.read_bytes()).hexdigest())
if __name__=='__main__':main()
