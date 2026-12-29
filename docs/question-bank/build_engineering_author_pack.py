#!/usr/bin/env python3
"""Compile the exact seven independently certified author cohorts, offline only.

Only digest-pinned reviewed source receipts are eligible. A separate portable
certificate replay executes the original symbolic checks on the exact licensed
excerpt fixture. This compiler never ingests arbitrary source text or answers
from users, pending databases, URLs, or model output.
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

ROOT = Path(__file__).resolve().parents[2]
REVIEW = Path(__file__).with_name('engineering-author-114')
BASE = ROOT / 'backend/app/assistance/question_bank_catalogue.json'
PREVIOUS = ROOT / 'backend/app/assistance/question_bank_packs/reviewed-author-64.json'
SOURCE_ID = 'lebl-diffyqs-2026'
SOURCE_COMMIT = '27b9e725d757eb61dccb38dcb7e1a3cbe7250799'
PINNED = {
    'matrix-exponential': ('b7c3f163fbf19949d90b799dc0dd8018510291fc406d54d84acb3fe36cf9acb0', 24),
    'power-series': ('5e3292b0598a0c0219f7a560d5eb0d6271f6ba8455198378507b97983d37d360', 17),
    'convolution': ('8d293e0e6a61d0406befcd31de2aa6dfcada8dce326453fe0cca674d00ddef04', 13),
    'impulse': ('1380efb163e0277af5566645995ede12459b4511354ad812c8c9703cbec02aa9', 12),
    'fourier-extension': ('5e2ab8af46947730c17e28fdb21f00f28e54a0aba1613caefd82dd20e35a79f1', 17),
    'heat-pde': ('aae7254f1582334e68c876e4b8a58545f8c7f894db589108e6eb60fdd5fc3102', 14),
    'disk-pde': ('03edb27c3063496f88b2b9994b5835d4295d5749864d2a370c226b131388bc85', 17),
}
SOURCE_SHA = '89161f8206e4cf41113d0cd763699029ca7cdeda500448fe9b1473a7cec5ae03'
TOPICS = {
    'eng-matrix-exponentials': ('engineering','Matrix exponentials and linear ODEs','Fundamental matrices, exact IVPs and finite Taylor approximations.'),
    'linear-integer-matrix-powers': ('linear-algebra','Distinct eigenvectors and matrix powers','Exact eigenvector reconstruction and positive integer matrix powers.'),
    'calculus-power-series-radius': ('calculus','Power series and convergence radius','Exact ratio limits and convergence radii around specified centers.'),
    'calculus-taylor-analytic-series': ('calculus','Taylor expansions and analytic functions','Taylor series, analytic values and exact coefficient reindexing.'),
    'eng-causal-convolution': ('engineering','Causal convolution and inverse Laplace','Convolution integrals, inverse transforms and integral equations.'),
    'eng-ode-green-kernels': ('engineering','Zero-state ODEs and Green kernels','Damped and forced differential equations, zero-state responses and convolution kernels.'),
    'eng-impulse-distributions': ('engineering','Impulse responses and distributions','Delayed Dirac impulses, distributions and causal inverse Laplace transforms.'),
    'eng-beam-deflection': ('engineering','Simply supported beam deflection','Exact piecewise cubic solutions and point-load jump conditions.'),
    'eng-fourier-extensions': ('engineering','Odd and even Fourier extensions','Fourier coefficients, parity, extension values and continuity.'),
    'eng-fourier-boundary-value': ('engineering','Fourier boundary value problems','Dirichlet and Neumann problems with constant, trigonometric or series forcing.'),
    'eng-heat-boundary-series': ('engineering','Heat equation with boundary data','Homogeneous, nonhomogeneous, insulated, mixed and periodic boundaries.'),
    'eng-heat-temperature-analysis': ('engineering','Heat equation temperature analysis','Mean, extrema, point temperature and time-dependent temperature variation.'),
    'eng-pde-separated-solutions': ('engineering','Separation of variables examples','Nontrivial product or sum solutions to partial differential equations.'),
    'eng-disk-harmonic-dirichlet': ('engineering','Harmonic functions and disk Dirichlet problems','Fourier modes, polar/Cartesian solutions and regular harmonic polynomial lifts.'),
    'eng-disk-poisson-kernel': ('engineering','Poisson kernels and radial equations','Disk Poisson formula, source forcing and radial Euler ODEs.'),
}
OPS = {
    **{k:'eng-matrix-exponentials' for k in ('matrix-exp','linear-ode-ivp','matrix-exp-at-one','matrix-exp-taylor','matrix-exp-taylor-eval')},
    **{k:'linear-integer-matrix-powers' for k in ('matrix-from-eigenvectors','positive-integer-matrix-power')},
    'power-series-radius':'calculus-power-series-radius',
    **{k:'calculus-taylor-analytic-series' for k in ('taylor-series','analytic-value','power-series-reindex')},
    **{k:'eng-causal-convolution' for k in ('causal-convolution','inverse-laplace-by-convolution','volterra-convolution-equation')},
    **{k:'eng-ode-green-kernels' for k in ('zero-state-ode-convolution','given-impulse-forced-response')},
    **{k:'eng-impulse-distributions' for k in ('causal-impulse-response','inverse-distribution-laplace')},
    'simply-supported-beam-point-load':'eng-beam-deflection',
    **{k:'eng-fourier-extensions' for k in ('paired-fourier-with-continuity','paired-fourier','fourier-even-extension','fourier-odd-extension','odd-periodic-values','average-of-extensions')},
    **{k:'eng-fourier-boundary-value' for k in ('second-order-boundary-value','forced-sine-series-bvp')},
    **{k:'eng-heat-boundary-series' for k in ('dirichlet-heat-series','nonhomogeneous-dirichlet-heat','neumann-heat-series','mixed-boundary-heat-series','periodic-heat-series')},
    **{k:'eng-heat-temperature-analysis' for k in ('temperature-mean','temperature-variation-half-time','point-temperature','initial-temperature-extrema','maximum-temperature-half-time')},
    **{k:'eng-pde-separated-solutions' for k in ('separated-laplace-example','separated-pde-example','sum-separated-pde-example')},
    **{k:'eng-disk-harmonic-dirichlet' for k in ('disk-dirichlet-series','disk-dirichlet-finite-modes','disk-radius-series','disk-harmonic-polynomial','disk-general-monomial-harmonic-lift','disk-general-polynomial-harmonic-lift')},
    **{k:'eng-disk-poisson-kernel' for k in ('disk-poisson-indicator','euler-radial-equation','disk-poisson-forcing','disk-radius-poisson-kernel')},
}


def need(condition, message):
    if not condition:
        raise ValueError(message)


def canonical(doc):
    return (json.dumps(doc, sort_keys=True, ensure_ascii=True, indent=2)+'\n').encode()


def digest(raw):
    return sha256(raw).hexdigest()


def read_pinned(path, expected):
    need(path.is_file() and not path.is_symlink(), 'Regular exact review input required')
    raw = path.read_bytes()
    need(digest(raw)==expected, 'Exact review input differs: '+path.name)
    return json.loads(raw)


def receipt_path(cohort):
    return REVIEW / ('next-engineering-'+cohort+'-review.json')


def replay_certificates():
    """Recompute all mathematical receipts with pinned SymPy; no raw data executes."""
    with tempfile.TemporaryDirectory(prefix='inkplot-author114-') as temporary:
        for cohort,(expected,_) in PINNED.items():
            path = receipt_path(cohort)
            read_pinned(path, expected)
            cmd=[sys.executable,'-B',str(path.with_suffix('.py')),temporary]
            subprocess.run(cmd,check=True,timeout=120)
            reproduced=Path(temporary)/path.name
            need(reproduced.read_bytes()==path.read_bytes(), 'Mathematical receipt changed: '+cohort)


def origins():
    fixture=read_pinned(REVIEW/'source-excerpts.json',SOURCE_SHA)
    need(fixture['source_commit']==SOURCE_COMMIT and fixture['source_id']==SOURCE_ID and fixture['license']=='https://creativecommons.org/licenses/by-sa/4.0/', 'Author rights/edition differs')
    source_rows={r['locator']:r for rows in fixture['source_rows_by_topic'].values() for r in rows}
    need(len(source_rows)==99, 'Exact original source inventory differs')
    seen={}
    for cohort,(expected,count) in PINNED.items():
        data=read_pinned(receipt_path(cohort),expected)
        need(data['review_only'] is True and data['activated'] is False and len(data['records'])==count, 'Exact review cohort differs')
        for r in data['records']:
            loc=r['locator']; base=re.sub(r'\([a-z]\)$','',loc); original=source_rows[base]
            need(loc not in seen and r['active'] is False and r['source_id']==SOURCE_ID and r['source_commit']==SOURCE_COMMIT and r['rights']=='CC BY-SA 4.0 International', 'Invalid exact source identity')
            need(r['source_path']==original['path'] and r['source_start_line']==original['source_start_line'] and r['source_end_line']==original['source_end_line'] and r['source_prompt']==original['raw_prompt'] and r['source_prompt_sha256']==digest(original['raw_prompt'].encode()) and r['author_answer_raw']==(original['author_answer'] or None), 'Original reviewed excerpt differs')
            need(r.get('wrong_key_control_refused',cohort=='matrix-exponential') is True, 'Missing independent wrong-key control')
            need(original['overlaps_active_json']=='[]' or loc in {'4.6.11(b)','4.6.11(c)'} and original['overlaps_active_json']=='["lebl-diffyqs-4-6-11-a"]','Known active source overlap')
            seen[loc]=r
    need(len(seen)==114 and sum(r['author_key_confirmed'] for r in seen.values())==43 and len({re.sub(r'\([a-z]\)$','',l) for l in seen})==87,'Exact independently checked source counts differ')
    return seen


def fmt(x):
    # Display-only exact notational adaptations of pinned reviewed keys.
    raw=str(x).replace('**','^')
    piecewise={
        'Piecewise((1, Eq(n, 1)), (0, True))':'1 if n=1; 0 otherwise',
        'Piecewise((4/(pi*(1 - n^2)), Eq(Mod(n, 2), 0)), (0, True))':'4/(pi*(1-n^2)) for even n; 0 for odd n',
        'Piecewise((1, Eq(n, 2)), (0, True))':'1 if n=2; 0 otherwise',
        'Piecewise((4*n/(pi*(n^2 - 4)), Eq(Mod(n, 2), 1)), (0, True))':'4*n/(pi*(n^2-4)) for odd n; 0 for even n',
    }
    return piecewise.get(raw,re.sub(r'\bE\b','e',raw) if raw!='oo' else 'infinity')


def matrix(rows):
    return ['[ '+', '.join(fmt(v) for v in row)+' ]' for row in rows]


def vec(rows):
    return '('+', '.join(fmt(row[0]) for row in rows)+')^T'


def odes(coef, var='x'):
    terms=[]
    for i,c in reversed(list(enumerate(coef))):
        if c=='0':continue
        v=var+"'"*i
        if c=='1':terms.append(v)
        elif c=='-1':terms.append('-'+v)
        else:terms.append(c+'*'+v)
    return ' + '.join(terms).replace('+ -','- ')


def prompt(r):
    op=r['operation'];d=r.get('operands',r.get('task'));loc=r['locator']
    if op in {'matrix-exp','matrix-exp-at-one','linear-ode-ivp','matrix-exp-taylor','matrix-exp-taylor-eval','positive-integer-matrix-power'}:
        q=['Matrix A:',*matrix(d['A'])]
        if loc in {'3.8.8(b)','3.8.8(c)'}:
            q=['A has eigenvalues -1 and 1 with corresponding eigenvectors (1, 1)^T and (0, 1)^T.']
        if op=='matrix-exp':
            return (['Find the fundamental matrix e^(tA) for the system x\' = A*x.'] if loc in {'3.8.2','3.8.4(a)','3.8.8(b)'} else ['Compute e^(tA).'])+q
        if op=='matrix-exp-at-one':return ['Compute the matrix exponential e^A.',*q]
        if op=='linear-ode-ivp':return ["Solve x' = A*x with x(0) = "+vec(d['initial'])+'.',*q]
        if op=='matrix-exp-taylor':return [f"Approximate e^(tA) by its Taylor expansion through degree {d['degree']}. Write one matrix.",*q]
        if op=='matrix-exp-taylor-eval':return [f"Use the degree {d['degree']} Taylor approximation of e^(tA) to approximate it at t = {d['t']}.",*q]
        return ['Find a formula or recipe for A^n, n any positive integer.',*q]
    if op=='matrix-from-eigenvectors':
        return ['Find the matrix A with these eigenvalues and corresponding eigenvectors.',*(f"Eigenvalue {v}: {vec(w)}" for v,w in zip(d['eigenvalues'],d['vectors'],strict=True))]
    if op=='power-series-radius':
        start=1 if loc in {'7.1.101','7.1.102'} else 0
        term='x^k' if d['center']=='0' else '(x - '+d['center']+')^k'
        return ['Does this power series converge away from its center? Find its radius of convergence.',f"sum from k={start} to infinity of ({fmt(d['coefficient'])})*{term}"]
    if op=='taylor-series':
        out=[f"Find the Taylor series of f(x) = {fmt(d['function'])} about x = {d['center']}."]
        if loc in {'7.1.6','7.1.7','7.1.8'}:out.append('Find the radius of convergence.')
        if loc=='7.1.8':out.append('Use the ratio test on the series itself.')
        if loc=='7.1.103':out.append('Use the geometric series and determine all real x for which it converges.')
        return out
    if op=='analytic-value':return ['Suppose f is analytic and f^(n)(0) = n for every nonnegative integer n. Find f(1).']
    if op=='power-series-reindex':return ['Reindex the following series so the powers are x^k.',f"sum from k={d['initial_index']} to infinity of ({fmt(d['coefficient'])})*x^({d['original_power']})"]
    if op=='causal-convolution':return ['Compute the causal convolution (f * g)(t), t >= 0.',f"f(t) = {d['f']}; g(t) = {d['g']}."]
    if op=='inverse-laplace-by-convolution':return ['Find the inverse Laplace transform using convolution.',fmt(d['transform'])]
    if op=='volterra-convolution-equation':return ['Solve the integral equation.',f"x(t) = {fmt(d['g'])} + integral from 0 to t of cos(t-tau)*x(tau) d tau."]
    if op=='zero-state-ode-convolution':
        if loc in {'6.3.3','6.3.4','6.3.5'}:return ["Find x(t) as a definite integral for an arbitrary forcing f(t).","m*x'' + c*x' + k*x = f(t); x(0)=x'(0)=0.",'Assume '+d['conditions']+'.']
        if loc=='6.3.104':return ["Solve x''' + x' = f(t) with x(0)=x'(0)=x''(0)=0.","Use convolution and write the result as a definite integral."]
        return [f"Use convolution to solve {d['operator']} = {d['forcing']}, x(0)=x'(0)=0.",*(['Write the result as a definite integral; do not transform the forcing directly.'] if loc=='6.3.9' else [])]
    if op=='given-impulse-forced-response':
        return [f"The zero-state impulse response for Lx = delta(t) is {fmt(d['impulse'])} for t > 0.",f"Find x(t) for Lx = {fmt(d['forcing'])} and x(0)=x'(0)=0, t>0.",*(['Give a closed form.'] if loc=='6.4.103' else [])]
    if op=='causal-impulse-response':
        delay=d['delay']; amp=d['amplitude']; delta='delta(t)' if delay=='0' else 'delta(t-'+delay+')'
        order=len(d['operator_coefficients_ascending'])-1
        initial='; '.join("x"+"'"*k+"(0)=0" for k in range(order))
        return ['Find the causal impulse response.',odes(d['operator_coefficients_ascending'])+' = '+('' if amp=='1' else amp+'*')+delta+'.',initial+'. Use zero pre-impulse initial values.']
    if op=='inverse-distribution-laplace':return ['Compute the causal inverse Laplace transform, allowing Dirac impulse terms.',fmt(d['transform'])]
    if op=='simply-supported-beam-point-load':
        return [f"A simply supported beam of length {d['length']} has EI=1 and a unit downward point load at x={d['load_position']}.",f"Find its deflection y(x), with {d['boundaries']}; upward is positive.",*(['Use four integrations in x.'] if loc=='6.4.7' else [])]
    if op.startswith('paired-fourier') or op in {'fourier-even-extension','fourier-odd-extension'}:
        parity='both the odd and even' if op.startswith('paired') else ('the even' if op=='fourier-even-extension' else 'the odd')
        interval=('0 <= t <= '+d['L']) if 'L' in d else d['half_interval']
        return [f"Find the Fourier series of {parity} periodic extension{'s' if op.startswith('paired') else ''}.",f"For {interval}: f(t) = {fmt(d['f'])}.",*(['Which extension is continuous? Justify from the coefficients.'] if op=='paired-fourier-with-continuity' else [])]
    if op=='odd-periodic-values':return [f"Let F(t) be the odd periodic extension of f(t)={d['f']} on 0 <= t <= {d['L']}.","Evaluate F at t = "+', '.join(d['points'])+'. Do not compute the sine series.']
    if op=='average-of-extensions':return ['Let f be defined on 0 <= t < 1; F_odd and F_even are its odd and even periodic extensions.',f"Find and justify g(t)=(F_odd(t)+F_even(t))/2 for {d['interval']}."]
    if op=='second-order-boundary-value':
        bc="x(0)=x(1)=0" if d['boundary'].startswith('Dirichlet') else "x'(0)=x'(1)=0"
        return [f"Solve x'' + {d['operator_coefficient']}*x = {d['forcing']} on 0<t<1.",'Boundary conditions: '+bc+'.']
    if op=='forced-sine-series-bvp':return [f"Solve {d['operator']} = {d['forcing'].replace('sum ', 'sum_(n>=1) ')} with {d['boundary']}.",'Write the solution as a Fourier sine series with coefficients expressed in terms of the given forcing.']
    if op in {'dirichlet-heat-series','nonhomogeneous-dirichlet-heat','neumann-heat-series','mixed-boundary-heat-series','periodic-heat-series'}:
        L=d['L'];coef=d.get('diffusivity_k',d.get('k'));bc=d.get('boundary')
        if not bc:bc=f"u(0,t)={d['boundary_at_0']}; u(L,t)={d['boundary_at_L']}"
        if bc=='insulated both ends':bc="u_x(0,t)=u_x(L,t)=0"
        if bc=='periodic value and first derivative':bc="u(0,t)=u(L,t); u_x(0,t)=u_x(L,t)"
        return ['Find a series solution to the heat equation.',('u_t = k*u_xx, 0 < x < L, t>0; k>0 and L>0.' if L=='L>0' else f'u_t = k*u_xx, 0 < x < L, t>0; L={L}, k={coef}.'),bc+'.',f"u(x,0) = {fmt(d['initial'])}.",*(['Give the series coefficients as integrals of f(x).'] if op in {'mixed-boundary-heat-series','periodic-heat-series'} else [])]
    if op in {'temperature-mean','temperature-variation-half-time'}:
        return ['A wire of length 1 is insulated at both ends, with diffusivity k=1 and initial temperature cos(pi*x)^2.', 'Find the average temperature.' if op=='temperature-mean' else 'Initially max minus min is 1. Find the time at which this variation is 1/2.']
    if op in {'point-temperature','initial-temperature-extrema','maximum-temperature-half-time'}:
        task={'point-temperature':'Find the temperature at x=1/2 at any time.','initial-temperature-extrema':'Find the maximum and minimum temperatures at t=0.','maximum-temperature-half-time':'Find the time at which the maximum equals one half of its initial maximum.'}[op]
        return ['A wire of length L=1 has diffusivity k=1, both ends at 0, and initial temperature 100*sin(2*pi*x).',task]
    if op in {'separated-laplace-example','separated-pde-example','sum-separated-pde-example'}:
        return ['Find a nontrivial solution by separation of variables.',d['equation'],*([d['boundary']] if 'boundary' in d else []),*(['Try u(x,t)=X(x)+T(t).'] if op=='sum-separated-pde-example' else [])]
    if op=='euler-radial-equation':return ['Solve the radial Euler equation for every nonnegative integer n.',d['equation']+'; r>0.']
    if op in {'disk-radius-series','disk-radius-poisson-kernel'}:
        return ['Derive the solution to Delta u=0 in a disk of radius rho>0 by '+('Fourier series.' if op=='disk-radius-series' else 'the Poisson kernel.'),'Boundary condition: u(rho,theta)=g(theta).']
    if op=='disk-poisson-forcing':
        return ['Solve Delta u=-1 in the unit disk.',('Boundary condition: u(1,theta)=0.' if loc.endswith('(a)') else 'Boundary condition: u(1,theta)=sin(2*theta).'), 'Use superposition.' if loc.endswith('(b)') else 'Try a radial solution.']
    if op=='disk-poisson-indicator':
        return ['Use the Poisson kernel to solve Delta u=0 in the unit disk.',f"Boundary data: u(1,theta) = {d['boundary']}."]
    if op in {'disk-dirichlet-series','disk-dirichlet-finite-modes','disk-harmonic-polynomial','disk-general-monomial-harmonic-lift','disk-general-polynomial-harmonic-lift'}:
        out=['Solve Delta u=0 in the unit disk with the stated boundary data.',f"u(1,theta) = {fmt(d['boundary']).replace('sum sin(n*theta)','sum_(n>=1) sin(n*theta)') }."]
        if op in {'disk-harmonic-polynomial','disk-general-monomial-harmonic-lift','disk-general-polynomial-harmonic-lift'} or loc in {'4.10.6','4.10.102'}:out.append('Give the answer in Cartesian coordinates x and y.')
        if op=='disk-dirichlet-finite-modes' or op=='disk-dirichlet-series':out.append('Use the Fourier series solution.')
        if op=='disk-general-monomial-harmonic-lift':out.append('Hint: express z=x+i*y and its conjugate; expand by the binomial theorem.')
        if op=='disk-general-polynomial-harmonic-lift':out.append('Give a general formula for a polynomial with finitely many terms.')
        return out
    raise ValueError('Unknown source exercise operation: '+op)


LABELS = {'result':'Result','radius':'Radius of convergence','ratio_limit':'Ratio limit','series':'Series','solution':'Solution','kernel':'Kernel g(t)',
          'boundary':'Boundary','scope':'Scope','continuity':'Continuity','endpoint_test':'Endpoint test','real_interval':'Interval of convergence',
          'value_at_1':'f(1)','taylor_function':'Analytic function','coefficient':'Coefficient','new_start':'New starting index','power':'Power of x',
          'laplace_X':'X(s)','inverse':'Inverse transform','causal_solution':'Causal solution','jump_in_order_0':'Jump in value','jump_in_order_1':'Jump in first derivative',
          'causal_regular_part':'Regular part for t >= 0','left_polynomial':'Left polynomial (x <= load position)','right_polynomial':'Right polynomial (x >= load position)',
          'domain':'Domain','a0':'a0','a_n':'a_n','b_n':'b_n','steady':'Steady term','mean':'Mean','frequencies':'Frequencies','coefficients':'Coefficients',
          'time':'Time','variation':'Variation','temperature':'Temperature','min':'Minimum','max':'Maximum','values':'Values in requested order',
          'one_nontrivial_separated_solution':'One separated solution','one_separated_family':'One separated family',
          'polar_solution':'Polar form','Cartesian_solution':'Cartesian form','Cartesian_formula':'Cartesian formula','n_positive':'For n >= 1','n_zero':'For n=0',
          'regular_disk_modes':'Regular disk modes','at_jumps':'Boundary limit at jumps','converges_for':'Convergence region'}


def answer(r):
    k=r['verified_key']
    if isinstance(k,list):return ['Result:',*matrix(k)]
    lines=[]
    def emit(obj):
        for key,value in obj.items():
            if key in {'even','odd'}:
                lines.append(key.capitalize()+' extension: a0 = '+fmt(value['a0'])+'; a_n = '+fmt(value['a_n'])+'; b_n = '+fmt(value['b_n']))
                lines.append('Series: '+fmt(value['series']))
            elif key=='delta_terms':
                lines.append('Impulse terms: '+', '.join(f"{v['amplitude']}*delta(t-{v['location']})" if v['location']!='0' else f"{v['amplitude']}*delta(t)" for v in value))
            elif isinstance(value,list):lines.append(LABELS[key]+': '+', '.join(fmt(v) for v in value))
            else:
                need(key in LABELS,'Unknown checked answer field '+key)
                lines.append(LABELS[key]+': '+fmt(value))
    # Preserve conventional coefficient order, not JSON dictionary sort order.
    order=['a0','a_n','b_n','steady','mean','frequencies','coefficients','series','solution','kernel','even','odd','continuity']
    emit({key:k[key] for key in [*filter(lambda key:key in k,order),*filter(lambda key:key not in order,k)]})
    op=r['operation'];d=r.get('operands',r.get('task'));loc=r['locator']
    if op=='zero-state-ode-convolution' and d.get('mapping'):
        lines.extend('Parameter '+key+': '+fmt(value) for key,value in d['mapping'].items())
    if op.startswith('paired-fourier') or op in {'fourier-even-extension','fourier-odd-extension'}:
        L=d.get('L') or d['half_interval'].rsplit('<= ',1)[-1]
        lines.append('Here L = '+L+', the half-period.')
    if op=='average-of-extensions':
        lines.append('Justification: '+d['identity']+'.')
    if loc=='4.6.6':lines.append('KroneckerDelta(1,n) equals 1 for n=1, and 0 otherwise.')
    if op=='mixed-boundary-heat-series':lines.append('The sum runs over j=0,1,2,... .')
    elif op in {'periodic-heat-series','neumann-heat-series','nonhomogeneous-dirichlet-heat','forced-sine-series-bvp','disk-dirichlet-series'}:lines.append('Every unmarked mode sum runs over n=1,2,3,... .')
    if loc=='4.10.6':lines.append('The boundary polynomial x*y is already harmonic, so this is expected.')
    if loc=='4.10.9(c)':lines.append('d_{j,k,ell} is the coefficient of t^j in (1+t)^k*(1-t)^ell.')
    if op=='power-series-radius':
        lines=[line for line in lines if not line.startswith('Boundary: ')]
    return lines


def difficulty(r):
    op=r['operation'];loc=r['locator'];d=r.get('operands',r.get('task'))
    if op in {'temperature-mean','point-temperature','initial-temperature-extrema','average-of-extensions','odd-periodic-values','matrix-exp-at-one','power-series-reindex','euler-radial-equation'}:return 'Easy' if op!='euler-radial-equation' else 'Standard'
    if op=='power-series-radius':return 'Challenge' if loc=='7.1.102' else 'Easy' if loc in {'7.1.1','7.1.2','7.1.101'} else 'Standard'
    if op=='positive-integer-matrix-power':return 'Easy' if loc in {'3.8.12(a)','3.8.12(c)'} else 'Standard'
    if op in {'matrix-exp','linear-ode-ivp'}:return 'Challenge' if len(d['A'])==3 else 'Standard'
    if op in {'paired-fourier','paired-fourier-with-continuity','volterra-convolution-equation','zero-state-ode-convolution','simply-supported-beam-point-load','forced-sine-series-bvp','nonhomogeneous-dirichlet-heat','mixed-boundary-heat-series','periodic-heat-series','disk-dirichlet-series','disk-radius-series','disk-radius-poisson-kernel','disk-general-monomial-harmonic-lift','disk-general-polynomial-harmonic-lift','disk-harmonic-polynomial','disk-poisson-indicator'}:return 'Challenge'
    return 'Standard'


def build():
    reviewed=origins()
    base=read_pinned(BASE,'c3688f8a50482491ab3b71133ef3a6e19eed4acd696f3cead165d4d72a6886ac')
    previous=read_pinned(PREVIOUS,'8ad8c96c6b50db01c00580722f37bb4f7c5e0ef160d0e8e17ba464819d23d590')
    active=[*base['questions'],*previous['questions']]
    old_ids={r['id'] for r in active};old_fingers={r['fingerprint'] for r in active}
    old_locators={m.group(1) for r in active if r['source_id']==SOURCE_ID and (m:=re.match(r'Exercise (\d+(?:\.\d+)+(?:\([a-z]\))?)',r['locator']))}
    source=next(x for x in base['sources'] if x['id']==SOURCE_ID)
    records=[]
    for loc,r in reviewed.items():
        op=r['operation'];topic=OPS[op];q=prompt(r);a=answer(r)
        d=r.get('operands',r.get('task'))
        # Fingerprints depend on mathematical task/operands, never book, ID,
        # source-locator, answer, display prose or difficulty.
        key=digest(canonical([op,d]))
        rid='lebl-diffyqs-'+loc.replace('.','-').replace('(','-').replace(')','')
        need(loc not in old_locators and rid not in old_ids and key not in old_fingers,'Duplicate exact exercise '+loc)
        old_ids.add(rid);old_fingers.add(key)
        matches=q if len(q)<=4 else [q[0], ' '.join(q[1:])]
        note='Adapted exact author task; independent checked key. '
        if loc=='4.4.6':note+='Combined odd/even exercise; even half overlaps earlier Exercise 4.2.4.'
        else:note+='No generated variant.'
        need(1<=len(q)<=12 and 1<=len(a)<=10 and 1<=len(matches)<=4 and all(0<len(x)<=512 and not any(ord(c)<32 for c in x) for x in q+a+matches),'Question or answer exceeds presentation contract: '+loc)
        need(q!=a,'Unexpected identical full prompt and answer '+loc)
        records.append({'id':rid,'source_id':SOURCE_ID,'locator':f"Exercise {loc}, author source {r['source_path']} lines {r['source_start_line']}-{r['source_end_line']}",'topic':topic,'branch':TOPICS[topic][0],'tier':difficulty(r),'question':q,'answer':a,'verification':r['independent_certificate'],'review_note':note,'fingerprint':key,'match_expressions':matches})
    need(len(records)==114 and len(old_ids)==len(old_fingers)==722,'Cross-pack exact uniqueness failed')
    # The combined 4.4.6 exercise genuinely asks both parity tasks, unlike
    # prior single parity 4.2.4. Partial overlap is disclosed; it is not a
    # second copy of the same complete question.
    need(len({r['topic'] for r in records})==len(TOPICS), 'Empty certified topic')
    topics=[{'id':k,'branch':b,'title':t,'description':d} for k,(b,t,d) in TOPICS.items()]
    return {'schema':1,'review_sha256':digest(canonical({'source_sha256':SOURCE_SHA,'receipts':PINNED})),'sources':[source],'topics':topics,'questions':records,'duplicate_ids':[]}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--out',type=Path,required=True);p.add_argument('--replay',action='store_true');args=p.parse_args()
    if args.replay:replay_certificates()
    pack=build();raw=canonical(pack)
    with args.out.open('xb') as output:output.write(raw)
    print('ENGINEERING_AUTHOR_PACK',len(pack['questions']),dict(Counter(r['branch'] for r in pack['questions'])),dict(Counter(r['tier'] for r in pack['questions'])),digest(raw))


if __name__=='__main__':
    main()
