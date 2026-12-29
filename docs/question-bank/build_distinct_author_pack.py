#!/usr/bin/env python3
"""Offline compilation of exact licensed distinct author exercises; no generation.

Three independent receipts are digest-pinned and independently replayable from
bounded source excerpts. The current worksheet contract cannot faithfully
render authored circuit input figures, so those whole units stay review-only.
"""
from __future__ import annotations
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[2]
REVIEW=Path(__file__).with_name('distinct-author-review')
BASE=ROOT/'backend/app/assistance/question_bank_catalogue.json'
PACKS=BASE.with_name('question_bank_packs')
SOURCE_SHA='b645cd85322e099dbf171e543ece9b63bb9474acb51ae34ffbec8238a70727a5'
PRIOR={BASE:'c3688f8a50482491ab3b71133ef3a6e19eed4acd696f3cead165d4d72a6886ac',
       PACKS/'reviewed-author-64.json':'8ad8c96c6b50db01c00580722f37bb4f7c5e0ef160d0e8e17ba464819d23d590',
       PACKS/'reviewed-engineering-114.json':'cf174a96c86795e694b5cb756ab98c18b033167bbcb2b8827100f73c3666a736',
       PACKS/'reviewed-engineering-68.json':'9252d9981150058b754dc82c34b22ec27b03a7050da084e89eeab9ffe459d072'}
PINNED={
 'levin-49-distinct-source-review.json':('6af8d34afc35e274f662261041cc50a8d9a2966a80c758a6ffc3a6d7ef06f8dc','review-levin-recurrence-generating-number.py',49),
 'active-multi2-30-distinct-source-review.json':('45a758a389d1f126e36a93e56fb94c1246bbf635d28b1ed4f0a16c306991ffe6','review-active-multi2-integrals-constrained.py',30),
 'schultz-13-distinct-source-review.json':('2e793da53c801a6b47f2124f0881068424d14f9d31ebee8ebd0961fb9a2ef1a7','review-schultz-direct-z-transform.py',13),
}
SOURCES=[
 {'id':'levin-discrete-3e-2019','title':'Discrete Mathematics: An Open Introduction','author':'Oscar Levin','edition':'Third edition (2019), exact dmoi3 edition','year':2019,'rights':'CC BY-SA 4.0 International; adapted question and checked key licensed CC BY-SA 4.0; https://creativecommons.org/licenses/by-sa/4.0/','rights_url':'https://creativecommons.org/licenses/by-sa/4.0/','source_url':'https://discrete.openmathbooks.org/dmoi3.html','reviewed':'2026-12-29'},
 {'id':'active-multi2-2026','title':'Active Calculus Multivariable','author':'Nicholas Long, Mitchel T. Keller, Steven Schlicker','edition':'Second edition, August 2026, published author HTML','year':2026,'rights':'CC BY-SA 4.0 International; adapted question and checked key licensed CC BY-SA 4.0; https://creativecommons.org/licenses/by-sa/4.0/','rights_url':'https://creativecommons.org/licenses/by-sa/4.0/','source_url':'https://activecalculus.org/multi2e/','reviewed':'2026-12-29'},
 {'id':'schultz-rostock-signals-2025-v06','title':'Continuous- and Discrete-Time Signals and Systems – A Tutorial Featuring Computational Examples','author':'Frank Schultz (main author), Robert Hauser, University of Rostock','edition':'Author release v0.6 (2025)','year':2025,'rights':'CC BY 4.0 International; translated question and independently checked key; https://creativecommons.org/licenses/by/4.0/','rights_url':'https://creativecommons.org/licenses/by/4.0/','source_url':'https://github.com/spatialaudio/signals-and-systems-exercises/tree/d2d9357c6ebe1c0b9e7cb23498f7e219bdf9c42e','reviewed':'2026-12-29'},
]
TOPICS={
 'discrete-linear-recurrences':('proofs','Linear recurrence relations','Find and solve constant coefficient recurrences, including repeated roots and colored tilings.'),
 'discrete-generating-functions':('proofs','Ordinary generating functions','Exact formal power series from recurrences, shifts, interleaving and coefficient extraction.'),
 'discrete-divisibility-proofs':('proofs','Divisibility and congruence proofs','Prove integer divisibility and modular congruence identities.'),
 'discrete-modular-arithmetic':('proofs','Modular arithmetic and powers','Residue classes, modular exponents and congruence solutions.'),
 'discrete-diophantine-equations':('proofs','Linear Diophantine equations','General integer solutions by congruences and greatest common divisors.'),
 'calculus-triple-integrals':('calculus','Triple integrals and coordinate systems','Exact Cartesian, cylindrical and spherical integrals and regions.'),
 'calculus-volume-centroid':('calculus','Solid volumes and centroids','Mass, volume and exact first moments of three-dimensional solids.'),
 'calculus-change-variables':('calculus','Multiple integrals and change of variables','Parallelogram mapping, Jacobian and transformed ellipsoid integrals.'),
 'calculus-lagrange-optimization':('calculus','Constrained optimization and Lagrange multipliers','Budget, nearest points, constrained distances and global extrema.'),
 'eng-z-transform-causal':('engineering','Direct Z-transform and regions of convergence','Causal discrete exponential/sinusoidal sequences, poles, zeros and exact regions of convergence.'),
 'eng-z-transfer-response':('engineering','Z-domain transfer functions and responses','Zero-state discrete systems, transfer functions, poles, zeros, impulse and step responses.'),
}
# All five 94... parts rely on the original input circuit drawing, which the
# current worksheet contract cannot display. F0... (a) requests a circuit
# drawing as answer, not a text-only answer. Keep these six in review evidence.
HELD={('94A7A6D9E9',p):'original input circuit diagram not supported by text-only worksheet' for p in 'abcde'}
HELD[('F0EF9C3FA6','a')]='authored response requires a circuit diagram; textual topology alone is not a rendered answer'

def need(ok,msg):
    if not ok:raise ValueError(msg)

def digest(raw):return sha256(raw).hexdigest()

def canonical(v):return (json.dumps(v,sort_keys=True,ensure_ascii=True,indent=2)+'\n').encode()

def pinned(path,h):
    need(path.is_file() and not path.is_symlink(),'Regular reviewed file required')
    raw=path.read_bytes();need(digest(raw)==h,'Exact reviewed file differs: '+path.name)
    return json.loads(raw)

def replay_certificates():
    with tempfile.TemporaryDirectory(prefix='inkplot-distinct-author-') as d:
        for name,(h,script,_) in PINNED.items():
            pinned(REVIEW/name,h)
            subprocess.run([sys.executable,'-B',str(REVIEW/script),d],check=True,timeout=180)
            need((Path(d)/name).read_bytes()==(REVIEW/name).read_bytes(),'Independent proof receipt differs: '+name)

def origin_rows():
    f=pinned(REVIEW/'source-excerpts.json',SOURCE_SHA)
    need(f['schema']==1 and not f['active'] and [len(f[k]) for k in ('levin','active_multi','schultz')]==[24,9,5],'Exact authored source boundary differs')
    rights=f['rights']
    need(rights['levin-discrete-3e-2019']['license_url']=='https://creativecommons.org/licenses/by-sa/4.0/' and rights['levin-discrete-3e-2019']['source_commit']=='1e2e26b0be8f47c9862b756ba5d7265b60c47854','Levin license or edition differs')
    need(rights['active-multi2-2026']['license_url']=='https://creativecommons.org/licenses/by-sa/4.0/','Published calculus license differs')
    need(rights['schultz-rostock-signals-2025-v06']['source_commit']=='d2d9357c6ebe1c0b9e7cb23498f7e219bdf9c42e' and rights['schultz-rostock-signals-2025-v06']['license_url']=='https://creativecommons.org/licenses/by/4.0/','Schultz license or edition differs')
    records=[];loc=set();units=set();targets=set()
    for name,(h,_,count) in PINNED.items():
        doc=pinned(REVIEW/name,h)
        rr=doc.get('records',doc.get('reviewed_parts'));need(not doc['active'] and len(rr)==count,'Reviewed count differs')
        for r in rr:
            sid=r['source_id'];part=r['source_subpart']
            need(not r['active'] and r['wrong_key_control_refused'] is True,'Unverified source or incorrect-key control')
            if sid=='levin-discrete-3e-2019':
                unit=r['source_permid'];s=f['levin'][r['source_path']+'#'+str(r['source_exercise_ordinal'])]
                need(s['permid']==unit and s['source_file_sha256']==r['source_file_sha256'] and digest(s['raw_xml'].encode())==r['source_exercise_sha256'] and s['status']=='static-with-authored-key-review' and not s['active'] and r['source_commit']==rights[sid]['source_commit'] and r['rights']=='CC BY-SA 4.0 International' and r['author_key_confirmed'] and r['author_answer_raw'],'Levin excerpt or rights differ')
            elif sid=='active-multi2-2026':
                unit=r['source_article_id'];s=f['active_multi'][unit]
                need(s['locator']['article_sha256']==r['source_article_sha256']==digest(s['reviewed_original_article'].encode()) and s['locator']['page_sha256']==r['source_page_sha256'] and s['text']==r['source_prompt'] and s['locator']['status']=='static-author-candidate-no-key' and not s['locator']['active'] and r['rights']=='CC BY-SA 4.0 International' and not r['author_key_confirmed'] and r['author_answer_raw'] is None,'Published calculus excerpt or rights differ')
            elif sid=='schultz-rostock-signals-2025-v06':
                unit=r['source_exercise'];s=f['schultz'][unit]
                need(s['source_file_sha256']==r['source_file_sha256']==rights[sid]['source_sha256'] and s['source_prompt']==r['source_prompt'] and digest(s['source_prompt'].encode())==r['source_prompt_sha256'] and r['source_commit']==rights[sid]['source_commit'] and r['rights']=='CC BY 4.0 International' and r['author_key_confirmed'] and all(m in '\n'.join(s['authored_answer_snippets']) for m in r['source_author_solution_anchors']),'Schultz excerpt or rights differ')
            else:raise ValueError('Unknown source')
            key=(sid,unit,part)
            fingerprint=digest(canonical([r['operation'],r['task']]))
            need(key not in loc and fingerprint not in targets,'Repeated authored locator or exact mathematical task')
            loc.add(key);units.add((sid,unit));targets.add(fingerprint);records.append((r,unit,part,fingerprint))
    need(len(records)==len(loc)==len(targets)==92 and len(units)==38 and sum(r['author_key_confirmed'] for r,_,_,_ in records)==62,'Exact independently reviewed source counts differ')
    return records

def fmt(v):return str(v).replace('**','^')
def vec(v):return '('+', '.join(fmt(x) for x in v)+')'
def seq(v):return ', '.join(fmt(x) for x in v)
def levin(r,id,p):
    d=r['task'];k=r['verified_key'];op=r['operation']
    if id=='maM':return ['A sequence a_n for n>=0 begins 3, 5, 11, 21, 43, 85. Assume the intended model is a constant-coefficient homogeneous second-order recurrence.','Find the next two terms, the recurrence and a closed formula using characteristic roots.'],['Next terms: 171, 341.','a_n=a_(n-1)+2*a_(n-2), a_0=3, a_1=5.','Characteristic roots: 2 and -1.','a_n=(8/3)*2^n+(1/3)*(-1)^n.'],'discrete-linear-recurrences','Standard'
    if id=='ewn':return ['Show that a_n=4^n solves a_n=3*a_(n-1)+4*a_(n-2) for n>=2.'],[k['identity']+'. Both sides equal 16*4^(n-2).'],'discrete-linear-recurrences','Easy'
    if id=='Pnp':
        premise='Let a_n count tilings of a 1-by-n strip using 1-by-1 tiles in 4 colors and 1-by-2 dominoes in 5 colors.'
        if p=='a':return [premise,'Derive and explain the recurrence relation, including initial values.'],['a_n=4*a_(n-1)+5*a_(n-2), n>=2.','a_0=1, a_1=4. The leading tile is one of 4 squares or one of 5 dominoes, leaving n-1 or n-2 positions.'],'discrete-linear-recurrences','Standard'
        if p=='b':return [premise,'Using a_0=1 and a_1=4, compute a_1 through a_6.'],['a_1 through a_6: '+seq(k['terms'])+'.'],'discrete-linear-recurrences','Easy'
        return [premise,'Given a_n=4*a_(n-1)+5*a_(n-2), a_0=1, a_1=4, solve for a closed formula.'],['Roots: 5 and -1.','a_n=(5/6)*5^n+(1/6)*(-1)^n.'],'discrete-linear-recurrences','Standard'
    if id=='bBH':
        premise='Consider a_n=2*a_(n-1)-a_(n-2) for n>=2.'
        if p=='a':return [premise,'Find the closed formula if a_0=1 and a_1=2.'],['Repeated root 1; a_n=1+n.'],'discrete-linear-recurrences','Standard'
        if p=='b':return [premise,'What initial values a_0,a_1 make a_9=30? Give an example and the general condition.'],['Write a_n=A+B*n. Then A+9*B=30.','a_0=30-9*B and a_1=30-8*B. Example: a_0=21, a_1=22.'],'discrete-linear-recurrences','Challenge'
        return [premise,'For which x can initial terms be chosen so that a_9=x? Give a construction.'],['For every real x if initial terms are real (every integer x if they are integers).','Take a_0=x-9 and a_1=x-8; then a_n=x-9+n.'],'discrete-linear-recurrences','Standard'
    if op=='sequence-generating-function':
        pre='Use the ordinary generating function A(x)=sum_(n>=0) a_n*x^n.'
        if id=='eVQ':q=[pre,'Find A(x) for a_n=3*a_(n-1)-a_(n-2), n>=2, a_0=1, a_1=5.']
        elif id=='LcZ':q=[pre,'Use F_0=0, F_1=1, F_n=F_(n-1)+F_(n-2) to find the Fibonacci generating function.']
        elif id=='rki':q=[pre,'Let F_0=0, F_1=1, F_n=F_(n-1)+F_(n-2). Find the generating function of S_n=sum_(j=0)^n F_j using multiplication.']
        elif id=='Xrr':q=[pre,'Find A(x) for a_n=2*5^n+7*(-3)^n.']
        elif id=='Gtg':q=[pre,'Find the generating function of '+d['sequence']+'. Continue the indicated pattern and relate it to a known generating function.']
        elif id=='cbk':q=[pre,'Use the known generating function 1/(1-x)^2 for 1,2,3,4,... to find the generating function of '+d['sequence']+'.']
        elif id=='yOH':q=[pre,'Use differencing to find the generating function of '+d['sequence']+'. Assume successive differences are 1,2,3,... .']
        else:q=[pre,'Find the generating function of '+d['sequence']+'. Continue the indicated pattern.']
        answers=['A(x) = '+fmt(k['generating_function'])+'.']
        if id=='yOH':answers.append('Differences: (1-x)A=4+x/(1-x)^2.')
        elif id=='eVQ':answers.append('(1-3x+x^2)A=1+2x.')
        elif id=='LcZ':answers.append('(1-x-x^2)A=x.')
        elif id=='rki':answers.append('Multiply x/(1-x-x^2) by 1/(1-x).')
        elif id=='Xrr':answers.append('Add 2/(1-5x) and 7/(1+3x).')
        else:answers.append('Check coefficients a_0 through a_5: '+seq(k['first_16_coefficients'][:6])+'.')
        tier='Challenge' if id in {'rki','eVQ','yOH'} or (id,p) in {('Gtg','g'),('cbk','d')} else 'Easy' if (id,p) in {('Gtg','a'),('Gtg','d'),('Gtg','e')} else 'Standard'
        return q,answers,'discrete-generating-functions',tier
    if op=='generating-function-coefficients':
        if id=='DyA':return ['For A(x)=3*x/(1-4*x)+1/(1-x), find a closed formula for the n-th coefficient (n>=0).'],['a_0=1; a_n=1+3*4^(n-1) for n>=1.','Expand each geometric series and combine coefficients.'],'discrete-generating-functions','Standard'
        pre=['Use the ordinary generating function indexed from a_0.']
        if id=='Iit':pre=['You may use 1/(1-x-x^2) as the generating function of 1,1,2,3,5,... (F_0=0, F_1=1).']
        prompts=pre+['Find the sequence generated by A(x)='+fmt(d['generating_function'])+'.']
        patterns={('mAp','a'):'a_0=0; a_n=4 for n>=1.',('mAp','b'):'a_n=4^n.',('mAp','c'):'a_0=0; a_n=(-1)^(n-1) for n>=1.',('mAp','d'):'a_0=0; a_n=3*n*(-1)^(n-1) for n>=1.',('mAp','e'):'a_0=1; a_n=3*n for n>=1.',('Iit','a'):'a_0=a_1=0; a_n=F_(n-1) for n>=2.',('Iit','b'):'a_(2j)=F_(j+1); a_(2j+1)=0.',('Iit','c'):'a_n=3^n*F_(n+1).',('Iit','d'):'a_n=sum_(j=1)^(n+1) F_j=F_(n+3)-1.'}
        answers=[patterns[id,p],'First eight coefficients: '+seq(k['first_16_coefficients'][:8])+', ...']
        return prompts,answers,'discrete-generating-functions','Easy' if (id,p) in {('mAp','a'),('mAp','b'),('mAp','c')} else 'Standard'
    if op=='divisibility-product-proof':return ['Let a,b,c be integers. Prove that if a divides b, then a divides b*c.'],[k['proof']],'discrete-divisibility-proofs','Easy'
    if op=='congruence-subtraction-proof':return ['Let a,b,c,d be integers and n a positive integer. Prove that if a is congruent to b mod n and c is congruent to d mod n, then a-c is congruent to b-d mod n.'],[k['proof'],'The difference is a multiple of n, which proves the desired congruence.'],'discrete-divisibility-proofs','Standard'
    if op=='residue-classes':return ['Write all four remainder classes modulo 4, including negative integers.'],[f'Class {i}: {{4*k+{i} : k is an integer}}.' for i in range(4)],'discrete-modular-arithmetic','Easy'
    if op=='modular-exponent-remainder':return [f'Find the remainder when 3^456 is divided by {d["modulus"]}.'],[{2:'3 is congruent to 1 mod 2. Remainder: 1.',5:'3^2 is congruent to -1 mod 5; 456/2=228 is even. Remainder: 1.',7:'3^2 is congruent to 2 mod 7, and 2^3 is congruent to 1 mod 7; 456=6*76. Remainder: 1.',9:'3^2 is a multiple of 9. Remainder: 0.'}[d['modulus']]],'discrete-modular-arithmetic','Easy' if d['modulus'] in {2,9} else 'Standard'
    if op=='congruence-residue-enumeration':
        q=[f'Determine all solutions, if any, to {d["congruence"]} (mod {d["modulus"]}) among residues from 0 through {d["modulus"]-1}, by trial and error.']
        a=['Solutions: '+(seq(k['solutions']) if k['solutions'] else 'none')+'.']
        return q,a,'discrete-modular-arithmetic','Easy'
    if op=='solve-linear-congruence':
        if id=='QLh':return ['An integer is multiplied by 7, increased by 5, and then gives remainder 2 on division by 11.','What remainder does the original integer give on division by 11?'],['7x+5 is congruent to 2 mod 11, hence x is congruent to 9 mod 11.','Remainder: 9.'],'discrete-modular-arithmetic','Standard'
        expr='5x+8=11 (mod 22)' if id=='six' else '4x=24 (mod 30)'
        return ['Find the general integer solution of the congruence '+expr+'.'],['General solution: '+k['general']+', k an integer.','Canonical residues modulo '+str(d['modulus'])+': '+seq(k['canonical_solutions'])+'.'],'discrete-modular-arithmetic','Standard'
    if op=='linear-diophantine-general':return ['Solve 6x+10y=32 in integers using modular arithmetic, and give all solutions.'],['Divide by 2: 3x+5y=16. Modulo 3 gives 2y=1 (mod 3), so y=2+3k.','Substitution gives x=2-5k. Thus (x,y)=(2-5k, 2+3k), k any integer.'],'discrete-diophantine-equations','Standard'
    raise ValueError('Unmapped Levin task: '+id)

def multi(r,id,p):
    op=r['operation'];d=r['task'];k=r['checked_key'];top='calculus-triple-integrals'
    if op=='sphere-cap-volume-centroid':return ['Find the volume and z-coordinate of the centroid of the spherical cap of x^2+y^2+z^2<=4 cut off above z=1.','Set up iterated integrals, then evaluate by hand and verify with technology.'],['V=integral_0^(2*pi) integral_0^sqrt(3) integral_1^sqrt(4-r^2) r dz dr dtheta.','First moment about xy-plane: same bounds with integrand z*r.','V=5*pi/3; Mz=9*pi/4; z_bar=27/20.'],'calculus-volume-centroid','Challenge'
    if op=='first-octant-density-centroid':return ['Find the x-coordinate of the center of mass of x^2+y^2+z^2<=1 in the first octant, density 1/(1+x^2+y^2+z^2).','Set up iterated integrals, evaluate by hand and check with technology.'],['Spherical ranges: rho 0..1, phi 0..pi/2, theta 0..pi/2.','Mass integrand rho^2*sin(phi)/(1+rho^2); x-moment integrand rho^3*sin(phi)^2*cos(theta)/(1+rho^2).','M=pi*(4-pi)/8; Mx=pi*(1-log(2))/8; x_bar=(1-log(2))/(4-pi).'],'calculus-volume-centroid','Challenge'
    if op=='sphere-cone-sector-volume':return ['Find the volume inside rho=2, above the xy-plane and below the cone phi=pi/3, with standard spherical angles.','Set up and evaluate the iterated integral. Check by technology.'],['V=integral_(theta=0)^(2*pi) integral_(phi=pi/3)^(pi/2) integral_(rho=0)^2 rho^2*sin(phi) d rho d phi d theta.','Volume: 8*pi/3.'],'calculus-volume-centroid','Standard'
    if op=='cylinder-radial-roof-centroid':return ['A solid of uniform density lies above z=0, below z=(x^2+y^2)^(1/4) and inside x^2+y^2<=4.','Set up and evaluate the integrals giving the z-coordinate of its center of mass. Check by technology.'],['Cylindrical bounds: theta 0..2*pi, r 0..2, z 0..sqrt(r). Integrate r for volume and z*r for moment.','V=16*sqrt(2)*pi/5; Mz=8*pi/3; z_bar=5*sqrt(2)/12.'],'calculus-volume-centroid','Challenge'
    if op=='offset-sphere-outside-unit-ball':return ['Find the volume outside x^2+y^2+z^2=1 but inside x^2+y^2+z^2=2z.','Set up and evaluate an iterated integral and verify with technology.'],['Outer sphere rho=2*cos(phi); to be outside unit ball rho>=1 gives phi<=pi/3.','Spherical bounds theta 0..2*pi, phi 0..pi/3, rho 1..2*cos(phi). Integrand rho^2*sin(phi).','Volume: 11*pi/12.'],'calculus-volume-centroid','Challenge'
    if op=='triple-integral-cone-sphere':return ['Sketch the integration region, convert to cylindrical or spherical coordinates, and evaluate by hand:','integral_(x=0)^1 integral_(y=0)^sqrt(1-x^2) integral_(z=sqrt(x^2+y^2))^sqrt(2-x^2-y^2) x*y dz dy dx.'],['Region: above cone z=sqrt(x^2+y^2), inside sphere radius sqrt(2), x,y>=0.','Spherical ranges theta 0..pi/2, phi 0..pi/4, rho 0..sqrt(2). Integrand rho^4*sin(phi)^3*cos(theta)*sin(theta).','Value: -1/3+4*sqrt(2)/15.'],top,'Challenge'
    if op=='triple-integral-quarter-ball':return ['Sketch the region, convert into cylindrical or rectangular coordinates, and evaluate:','integral_(theta=0)^(pi/2) integral_(phi=0)^pi integral_(rho=0)^1 rho^2*sin(phi) d rho d phi d theta.'],['Region: quarter unit ball with x>=0, y>=0 and either sign of z.','Cylindrical theta 0..pi/2, r 0..1, z -sqrt(1-r^2)..sqrt(1-r^2). Integrand r.','Value: pi/3.'],top,'Standard'
    if op=='triple-integral-odd-horizontal-moment':return ['Sketch the integration region, convert to spherical coordinates and evaluate:','integral_(theta=0)^(2*pi) integral_(r=0)^1 integral_(z=r)^1 r^2*cos(theta) dz dr dtheta.'],['Region: cone z>=sqrt(x^2+y^2), bounded by z<=1.','Spherical theta 0..2*pi, phi 0..pi/4, rho 0..1/cos(phi). Integrand rho^3*sin(phi)^2*cos(theta).','Value: 0 (odd in x, or integral of cos(theta) over a full revolution).'],top,'Standard'
    if op=='two-paraboloid-region':
        pre='Let S be bounded above by z=16-x^2-y^2 and below by z=3x^2+3y^2.'
        if p=='a':return [pre,'Parametrize the curve in R^3 where the surfaces intersect.'],['x^2+y^2=4 and z=12: '+k['curve']+'.'],top,'Standard'
        if p=='b':return [pre,'Give an equation for the projection of the intersection curve onto the xy-plane.'],[k['equation']+'.'],top,'Easy'
        if p=='c':return [pre,'Which coordinate system is most natural for the iterated volume integral, and why?'],[k['system']+' The projection is the disk 0<=r<=2.'],top,'Easy'
        if p=='d':return [pre,'Set up, without evaluating, an iterated integral expression for the average z-value in S.'],['Mean z = Mz/V.','Mz=integral_(theta=0)^(2*pi) integral_(r=0)^2 integral_(z=3*r^2)^(16-r^2) z*r dz dr dtheta.','V: same bounds, integrand r.'],top,'Standard'
        return [pre,'Plot both surfaces using technology and find the average z-value of S using an iterated integral. Discuss whether the result is intuitive.'],['Plot the stated surfaces over x^2+y^2<=4; they meet at r=2 and z=12.','Cylindrical theta 0..2*pi, r 0..2, z 3*r^2..16-r^2. Integrate r and z*r.','V=32*pi; mean z=28/3 (about 9.333).','The mean is below the intersection height 12 because the horizontal cross-sections have more total weight below that height.'],top,'Challenge'
    if op=='linear-change-of-variables-parallelogram':
        pre='D is the xy-plane parallelogram with vertices (3,3), (4,5), (5,4), (6,6).'
        mapping='Use x=2u+v and y=u+2v.'
        if p=='a':return [pre,'Sketch and label D.'],['Join the vertices cyclically: (3,3), (5,4), (6,6), (4,5), back to (3,3).'],'calculus-change-variables','Easy'
        if p=='b':return [pre,'Explain why setting up the integral of x+y over D in rectangular coordinates is difficult.'],['Vertical slices need three pieces: x from 3..4, y from (x+3)/2 to 2x-3; x from 4..5, y from (x+3)/2 to (x+6)/2.','x from 5..6, y from 2x-6 to (x+6)/2.'],'calculus-change-variables','Standard'
        if p=='c':return [mapping,'Using elimination or substitution, solve for u,v in terms of x,y.'],['u=(2x-y)/3; v=(2y-x)/3.'],'calculus-change-variables','Easy'
        if p=='d':return [pre,mapping,'Find the preimage of D in the uv-plane, including the point corresponding to (3,3).'],['Vertices: (1,1), (2,1), (2,2), (1,2). Region: [1,2] x [1,2]. The point (3,3) maps to (1,1).'],'calculus-change-variables','Standard'
        if p=='e':return [pre,mapping,'Write the equivalent iterated integral in u,v for the integral of x+y over D.'],['Absolute Jacobian=3; x+y=3(u+v). Preimage [1,2] x [1,2].','Integral: integral_(u=1)^2 integral_(v=1)^2 9*(u+v) dv du.'],'calculus-change-variables','Standard'
        return [pre,mapping,'Evaluate the integral of x+y over D using the uv-plane and explain why it is easier.'],['Evaluate integral_(u=1)^2 integral_(v=1)^2 9*(u+v) dv du = 27.','The mapped domain is a single rectangle with constant Jacobian instead of three Cartesian pieces.'],'calculus-change-variables','Standard'
    if op=='spherical-coordinate-jacobian':return ['Given x=rho*sin(phi)*cos(theta), y=rho*sin(phi)*sin(theta), z=rho*cos(phi), find the signed Jacobian determinant with column order (rho,theta,phi).','Explain its relation to the positive volume element for rho>=0, 0<=phi<=pi.'],['Signed determinant in column order (rho,theta,phi): -rho^2*sin(phi).','The absolute value is rho^2*sin(phi), which is the spherical volume factor. Reversing theta and phi changes determinant sign.'],'calculus-change-variables','Standard'
    if op=='general-ellipsoid-volume-change':
        pre='Consider the solid ellipsoid x^2/a^2+y^2/b^2+z^2/c^2<=1 with a,b,c>0.'
        sub='Use x=a*s, y=b*t, z=c*u and symmetry over the eight octants.'
        if p=='a':return [pre,'Set up the rectangular-coordinate volume integral using 8 times the first-octant volume.'],['V=8*integral_(x=0)^a integral_(y=0)^(b*sqrt(1-x^2/a^2)) integral_(z=0)^(c*sqrt(1-x^2/a^2-y^2/b^2)) dz dy dx.'],'calculus-change-variables','Standard'
        if p=='b':return [pre,sub,'Explain why the proposed substitution makes the region easier.'],['The first octant maps onto s^2+t^2+u^2<=1, s,t,u>=0, independent of the axis lengths.'],'calculus-change-variables','Easy'
        if p=='c':return [pre,sub,'Compute the Jacobian determinant of the given change of variables.'],['Jacobian matrix diag(a,b,c), so determinant=a*b*c>0.'],'calculus-change-variables','Easy'
        if p=='d':return [pre,sub,'Set up the volume integral in s,t,u.'],['V=8*a*b*c*integral_(s=0)^1 integral_(t=0)^sqrt(1-s^2) integral_(u=0)^sqrt(1-s^2-t^2) du dt ds.'],'calculus-change-variables','Standard'
        if p=='e':return [pre,sub,'Why is the resulting rectangular integral easier but still awkward? Which additional change of variables would simplify it?'],['The scaled solid is the unit ball, but rectangular bounds still contain square roots. Use spherical coordinates with constant radius and both angle bounds in the first octant.'],'calculus-change-variables','Easy'
        if p=='f':return [pre,sub,'Convert the scaled first-octant volume integral into spherical coordinates.'],['V=8*a*b*c*integral_(theta=0)^(pi/2) integral_(phi=0)^(pi/2) integral_(rho=0)^1 rho^2*sin(phi) d rho d phi d theta.'],'calculus-change-variables','Standard'
        return [pre,sub,'Evaluate the volume by using an iterated spherical-coordinate integral.'],['V=8*a*b*c*(pi/2)*1*(1/3)=4*pi*a*b*c/3.'],'calculus-change-variables','Standard'
    if op=='cobb-douglas-constrained-budget':return ['Productivity f(x,y)=50*x^(2/5)*y^(3/5), x dollars spent on labor and y dollars on equipment, x,y>=0.','Use Lagrange multipliers to optimize spending under x+y=1,500,000.'],['Interior optimum obeys f_x=f_y, so (2/5)*y=(3/5)*x and y=3*x/2.','Labor x=600,000 dollars; equipment y=900,000 dollars. Boundary productivity is zero.','Maximum productivity: '+fmt(k['maximum_productivity'])+'.'],'calculus-lagrange-optimization','Challenge'
    if op=='closest-point-on-line':return ['Use Lagrange multipliers to find the closest point on x-2y=5 to (1,3).','Write squared distance and constraint, derive and solve the multiplier equations, then determine the extremum.'],['Minimize (x-1)^2+(y-3)^2 under x-2y=5.','2(x-1)=lambda, 2(y-3)=-2lambda, x-2y=5.','Unique point (3,-1), minimum squared distance 20 and distance 2*sqrt(5). The squared distance along the line is strictly convex.'],'calculus-lagrange-optimization','Standard'
    if op=='three-distance-constrained-optimization':
        return ['Use Lagrange multipliers to solve all three constrained optimization problems:','(1) Minimize and maximize (x-1)^2+(y-2)^2 on x^2+y^2=16.','(2) Find points on x^2+y^2+z^2=4 closest to and farthest from (3,1,-1).','(3) Find min and max of x^2+y^2+z^2 on (x-3)^2+(y+2)^2+(z-5)^2<=16, including interior critical points.'],['(1) Gradients imply the point is parallel to (1,2).','Min '+fmt(k['circle_min'])+' at '+vec(k['circle_min_point'])+'; max '+fmt(k['circle_max'])+' at '+vec(k['circle_max_point'])+'.','(2) Points parallel to (3,1,-1). Nearest '+vec(k['sphere_nearest'])+'; farthest '+vec(k['sphere_farthest'])+'.','(3) The only interior critical point of squared norm is the origin, which is outside the ball. Boundary extrema lie on the center-to-origin line.','Min '+fmt(k['ball_min'])+' at '+vec(k['ball_min_point'])+'.','Max '+fmt(k['ball_max'])+' at '+vec(k['ball_max_point'])+'.'],'calculus-lagrange-optimization','Challenge'
    raise ValueError('Unmapped published calculus task: '+id)

def schultz(r,id,p):
    op=r['operation']
    if id=='542FA69517':return ['Causal signals x_+[k]=exp(i*pi*k/4)*u[k] and x_-[k]=exp(-i*pi*k/4)*u[k], where u[k]=1 for k>=0 and 0 otherwise.','Give pole-zero diagrams of X_+(z), X_-(z) and their sum X(z), and sketch all three time signals.'],['X_+(z)=z/(z-(1+i)/sqrt(2)), X_-(z)=z/(z-(1-i)/sqrt(2)). Each has zero 0 and indicated pole.','X(z)=2*(z^2-z/sqrt(2))/(z^2-sqrt(2)*z+1).','Sum zeros: 0, 1/sqrt(2); conjugate poles (1+i)/sqrt(2), (1-i)/sqrt(2); gain 2. All ROCs |z|>1.','Time sketches: zero for k<0; for k>=0 real parts cos(pi*k/4), imaginary parts +/-sin(pi*k/4); sum 2*cos(pi*k/4). Repeat every eight nonnegative samples.'],'eng-z-transform-causal','Challenge'
    if id=='EF72605A91':return ['Find the Z-transform of x[k]=2*(3/4)^k*sin(pi*k/3)*u[k], where u[k] is the causal unit step.','Sketch the pole-zero diagram and indicate the region of convergence.'],['X(z)=(3*sqrt(3)/4)*z/(z^2-3*z/4+9/16).','Zero 0; conjugate poles 3/8 +/- 3*i*sqrt(3)/8; gain 3*sqrt(3)/4. ROC |z|>3/4.','Draw conjugate poles on a circle of radius 3/4 at angles +/-pi/3, zero at origin and exterior ROC.'],'eng-z-transform-causal','Standard'
    if id=='A1D74A9E5B':return ['A causal LTI system satisfies y[k]=x[k]+(1/2)*y[k-1], k>=0, y[-1]=0.','Find impulse and step responses directly in time and using the Z-transform.'],['H(z)=z/(z-1/2), ROC |z|>1/2.','Impulse response h[k]=(1/2)^k*u[k].','Unit-step response s[k]=(2-(1/2)^k)*u[k].','Step transform z^2/((z-1/2)*(z-1)), ROC |z|>1.'],'eng-z-transfer-response','Standard'
    need(id=='F0EF9C3FA6','Unmapped direct Z source unit')
    pre='A causal discrete-time LTI system satisfies y[k]=x[k]-x[k-2], with zero initial state.'
    if p=='b':return [pre,'Find the transfer function H(z).'],['H(z)=1-z^(-2)=(z^2-1)/z^2.'],'eng-z-transfer-response','Easy'
    if p=='c':return [pre,'Give poles, zeros, gain, ROC and sketch the pole-zero diagram.'],['H(z)=(z-1)*(z+1)/z^2. Poles: double at 0. Zeros: +1 and -1. Gain 1. ROC |z|>0.','Mark double pole at origin, zeros at both real unit-circle points; ROC excludes only origin.'],'eng-z-transfer-response','Standard'
    if p=='d':return [pre,'Find and sketch impulse response h[k].'],['h[k]=delta[k]-delta[k-2]. Nonzero stem values: h[0]=1, h[2]=-1; all other samples zero.'],'eng-z-transfer-response','Easy'
    if p=='e':return [pre,'Find and sketch the response to a unit step.'],['s[k]=u[k]-u[k-2]; s[0]=s[1]=1, all other samples zero.','Step transform H(z)*z/(z-1)=1+z^(-1).'],'eng-z-transfer-response','Easy'
    raise ValueError('Unsupported direct Z source subpart')

def normalized(q):
    # Include the whole student-visible task and normalize typography,
    # whitespace, and casing. Exact structured targets separately pinned.
    return re.sub(r'\W+','',' '.join(q).casefold().replace('**','^'))

def build():
    prior=[pinned(p,h) for p,h in PRIOR.items()];old=[q for d in prior for q in d['questions']]
    ids={q['id'] for q in old};fps={q['fingerprint'] for q in old};loc={(q['source_id'],q['locator']) for q in old}
    need(len(old)==len(ids)==len(fps)==len(loc)==790,'Existing exact 790 corpus changed')
    old_source={s['id'] for d in prior for s in d['sources']};need(not old_source.intersection(s['id'] for s in SOURCES),'New source already active')
    shown={normalized(q['question']) for q in old}
    # Older records may have typography-only differences, so preserve them
    # byte-identically rather than retroactively rewriting old source units.
    out=[];held=[];used=set()
    for r,unit,part,fp in origin_rows():
        sid=r['source_id']
        if sid=='schultz-rostock-signals-2025-v06' and (unit,part) in HELD:
            held.append((unit,part));continue
        if sid=='levin-discrete-3e-2019':
            q,a,topic,tier=levin(r,unit,part)
            source_section={'seq-recurrence':'Recurrence Relations','addtops-genfun':'Generating Functions','addtops-numbth':'Number Theory'}[Path(r['source_path']).stem]
            rid='levin-discrete-'+Path(r['source_path']).stem+'-'+str(r['source_exercise_ordinal'])+part
            locator=f'{source_section}, exercise {r["source_exercise_ordinal"]}'+f'({part})'*(bool(part))+f', author ID {unit}'
        elif sid=='active-multi2-2026':
            q,a,topic,tier=multi(r,unit,part)
            chapter='triple-integrals' if 'Triple-Integrals-' in unit else 'change-variables' if 'Change-of-Variable' in unit else 'lagrange'
            rid='active-multi2-'+chapter+'-'+str(r['source_printed_exercise'])+part
            locator=f'{chapter.replace("-"," ").title()}, exercise {r["source_printed_exercise"]}'+f'({part})'*(bool(part))+f', author ID {unit}'
        else:
            q,a,topic,tier=schultz(r,unit,part);rid='schultz-signals-z-'+unit.lower()+part;locator=f'Chapter 9, exercise {unit}'+f'({part})'*(bool(part))
        norm=normalized(q)
        need(rid not in ids and fp not in fps and (sid,locator) not in loc and norm not in shown,'Duplicate exact or normalized question: '+rid)
        need(1<=len(q)<=4 and 1<=len(a)<=10 and all(0<len(x)<=512 and not any(ord(c)<32 for c in x) and '\\begin' not in x and '\\end' not in x for x in q+a),'Question/answer exceeds worksheet contract: '+rid)
        need(q!=a and len(r['independent_certificate'])<=512,'Invalid answer or proof')
        ids.add(rid);fps.add(fp);loc.add((sid,locator));shown.add(norm);used.add(sid)
        note='Adapted exact author question; separate independently checked teacher solution. No generated variant.'
        if sid=='schultz-rostock-signals-2025-v06':note='Translated exact German author exercise; separate independently checked teacher solution. No generated variant.'
        branch=TOPICS[topic][0]
        out.append({'id':rid,'source_id':sid,'locator':locator,'topic':topic,'branch':branch,'tier':tier,'question':q,'answer':a,'verification':r['independent_certificate'],'review_note':note,'fingerprint':fp,'match_expressions':q})
    need(len(out)==86 and len(ids)==len(fps)==len(loc)==876 and set(held)==set(HELD),'Eligible authored subset or preserve-old uniqueness differs')
    need(len(used)==3 and {r['topic'] for r in out}==set(TOPICS),'Empty source or topic')
    return {'schema':1,'review_sha256':digest(canonical({'source_sha256':SOURCE_SHA,'receipts':PINNED,'held':sorted(HELD)})),
        'sources':SOURCES,'topics':[{'id':i,'branch':b,'title':t,'description':d} for i,(b,t,d) in TOPICS.items()],'questions':out,'duplicate_ids':[]}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--out',required=True,type=Path);p.add_argument('--replay',action='store_true');a=p.parse_args()
    if a.replay:replay_certificates()
    pack=build();raw=canonical(pack)
    with a.out.open('xb') as f:f.write(raw)
    print('DISTINCT_AUTHORS_PACK',len(pack['questions']),len(pack['topics']),dict(Counter(r['tier'] for r in pack['questions'])),dict(Counter(r['branch'] for r in pack['questions'])),dict(Counter(r['source_id'] for r in pack['questions'])),digest(raw))

if __name__=='__main__':main()
