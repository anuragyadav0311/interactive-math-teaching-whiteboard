#!/usr/bin/env python3
"""Compile exactly 68 reviewed, independently checked authored questions offline.

Only fixed, digest-pinned source/receipt inputs are supported. The source fixture
contains 49 bounded public licensed source units, not any teacher/student data.
No caller-provided source, model output or pending database is accepted.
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
REVIEW=Path(__file__).with_name('engineering-author-68')
BASE=ROOT/'backend/app/assistance/question_bank_catalogue.json'
PACKS=BASE.with_name('question_bank_packs')
SOURCE_SHA='7459d1bf666092bd2a2d3948d2ad6e349138665e6974310d4cbf45700cfc4cc1'
PRIOR={BASE:'c3688f8a50482491ab3b71133ef3a6e19eed4acd696f3cead165d4d72a6886ac',
       PACKS/'reviewed-author-64.json':'8ad8c96c6b50db01c00580722f37bb4f7c5e0ef160d0e8e17ba464819d23d590',
       PACKS/'reviewed-engineering-114.json':'cf174a96c86795e694b5cb756ab98c18b033167bbcb2b8827100f73c3666a736'}
PINNED={
 'next-engineering-wave-review':('fbc6b2efaa7e491dab113daf8cf4ef8702d62a93fe9d3ebfc28e19923b7c4e27',23,'lebl-diffyqs-2026'),
 'next-chasnov-vector-flux-review':('4f56450cd52c5552f404f584af7fc3ac58d8afebefbc846b48b9ad4e4d735d58',22,'chasnov-vector-2022'),
 'next-chasnov-numerical-review':('fe89f68d2b6793ebe39398c37b78a660d6f4f7f00b84151fcd72c9bed1021925',23,'chasnov-numerical-2022'),
}
TOPICS={
 'eng-wave-finite-modes':('Fixed-string wave equation','Exact finite modes, boundary and initial velocity conditions.'),
 'eng-wave-fourier-series':('Fourier series for vibrating strings','Plucked and struck strings, damping, frequencies and series coefficients.'),
 'eng-dalembert-reflections':("D’Alembert solution and wave reflections",'Odd periodic extensions, point evaluations, piecewise snapshots and traveling pulses.'),
 'eng-vector-potentials':('Gradient theorem and conservative fields','Gradients, line integrals and exact scalar potentials.'),
 'eng-surface-flux':('Surface integrals and divergence theorem','Cylinder, cube, sphere and pipe flux with exact volume cross-checks.'),
 'eng-green-stokes':('Green and Stokes theorems','Oriented boundary and surface integrals in two and three dimensions.'),
 'eng-singular-vector-fields':('Singular sources and point vortices','Punctured-domain and distributional divergence/curl, with explicit scope.'),
 'eng-root-convergence':('Convergence of root-finding methods','Error recurrence, asymptotic order and independently checked numerical estimates.'),
 'eng-complex-roots':('Complex roots of unity','Exact roots and completeness checks.'),
 'eng-computation-scaling':('Computational cost and finite sums','Operation scaling, summation identities and exact induction.'),
 'eng-numerical-matrix-methods':('Numerical matrix methods','Triangular substitution, operation counts and power iteration.'),
 'eng-nonlinear-systems':('Nonlinear equation systems','Jacobian Newton steps and exact Lorenz fixed points.'),
 'eng-quadrature-derivations':('Numerical quadrature and error','Midpoint, trapezoid, Simpson and composite rules, exact error comparison.'),
 'eng-cubic-splines':('Cubic spline interpolation','Endpoint slope and not-a-knot constraints, exact spline pieces.'),
}
OPS={
 **{k:'eng-wave-finite-modes' for k in ('finite-wave-solution','zero-wave-speed')},
 **{k:'eng-wave-fourier-series' for k in ('wave-sine-series','plucked-string-wave','wave-impact-velocity','damped-wave-series','midpoint-node-modes')},
 **{k:'eng-dalembert-reflections' for k in ('dalembert-snapshot','dalembert-tabulated-evaluation','dalembert-periodic-formula','dalembert-three-snapshots','derive-dalembert','dalembert-triangular-pulse')},
 **{k:'eng-vector-potentials' for k in ('gradient-polynomial','gradient-theorem','piecewise-line-integral','conservative-field','scalar-potential')},
 **{k:'eng-surface-flux' for k in ('closed-cylinder-flux','laminar-pipe-mass-flux','cube-divergence-test','cube-position-field-flux','sphere-position-field-flux')},
 **{k:'eng-green-stokes' for k in ('green-square','green-circle','green-plane-from-stokes','stokes-hemisphere')},
 **{k:'eng-singular-vector-fields' for k in ('integrable-singular-radial-flux','spherical-source-coordinate','spherical-source-divergence','distributional-point-source','point-vortex-coordinate','point-vortex-classical-curl','distributional-point-vortex')},
 **{k:'eng-root-convergence' for k in ('error-convergence-table','secant-error-recurrence','secant-taylor-recurrence','secant-leading-error','secant-convergence-order')},
 'fourth-roots-unity':'eng-complex-roots',
 **{k:'eng-computation-scaling' for k in ('exponential-operation-scaling','finite-summation-identity')},
 **{k:'eng-numerical-matrix-methods' for k in ('forward-substitution-count','power-method-iteration-estimate','power-method-dominant-eigenpair')},
 **{k:'eng-nonlinear-systems' for k in ('three-variable-newton','lorenz-fixed-points')},
 **{k:'eng-quadrature-derivations' for k in ('midpoint-quadratic-error','derive-trapezoidal-rule','simpson-quadratic-interpolant','derive-simpson-rule','composite-simpson-38','trapezoid-two-grid-error')},
 **{k:'eng-cubic-splines' for k in ('clamped-spline-endpoint-constraints','not-a-knot-cubic-spline')},
}


def need(ok,message):
    if not ok:raise ValueError(message)


def canonical(doc):return (json.dumps(doc,sort_keys=True,ensure_ascii=True,indent=2)+'\n').encode()


def digest(raw):return sha256(raw).hexdigest()


def pinned(path,sha):
    need(path.is_file() and not path.is_symlink(),'Regular checked input required')
    raw=path.read_bytes();need(digest(raw)==sha,'Exact checked input differs: '+path.name)
    return json.loads(raw)


def replay_certificates():
    with tempfile.TemporaryDirectory(prefix='inkplot-author68-') as directory:
        for name,(h,_,_) in PINNED.items():
            path=REVIEW/(name+'.json');pinned(path,h)
            subprocess.run([sys.executable,'-B',str(path.with_suffix('.py')),directory],check=True,timeout=180)
            need((Path(directory)/path.name).read_bytes()==path.read_bytes(),'Exact mathematical replay differs: '+name)


def origin_rows():
    f=pinned(REVIEW/'source-excerpts.json',SOURCE_SHA)
    need(len(f['sources'])==3 and sum(map(len,f['source_rows'].values()))==49,'Exact source unit inventory changed')
    need(f['sources']['lebl-diffyqs-2026']['source_commit']=='27b9e725d757eb61dccb38dcb7e1a3cbe7250799' and f['sources']['lebl-diffyqs-2026']['license']=='https://creativecommons.org/licenses/by-sa/4.0/','Lebl rights or edition changed')
    need(f['sources']['chasnov-vector-2022']['pdf_sha256']=='7621fcfcd730c2b06f549b6ef8b79d0864aeb229086da597204321a47666f82e' and f['sources']['chasnov-numerical-2022']['pdf_sha256']=='7e68e286bae0564e0dea3952e5ea04a2b982318d58f93faeb40923e714ddbeba','Chasnov author editions changed')
    rows=[];units=set();locators=set();mathematical_targets=set()
    for name,(h,count,sid) in PINNED.items():
        doc=pinned(REVIEW/(name+'.json'),h)
        need(doc['review_only'] is True and doc.get('active',doc.get('activated')) is False and len(doc['records'])==count,'Exact review batch changed')
        book=f['sources'][sid]
        for r in doc['records']:
            loc=r['locator'];unit=re.sub(r'\([a-z]\)$','',loc);src=f['source_rows'][sid][unit]
            need(r['source_id']==sid and not r['active'] and r['wrong_key_control_refused'] is True and (sid,loc) not in locators,'Invalid checked source identity/control')
            need(r['source_prompt_sha256']==digest(r['source_prompt'].encode()),'Invalid source hash')
            if sid.startswith('lebl-'):
                need(r['rights']=='CC BY-SA 4.0 International' and r['source_commit']==book['source_commit'] and r['source_path']==src['path'] and r['source_start_line']==src['source_start_line'] and r['source_end_line']==src['source_end_line'] and r['source_prompt']==src['raw_prompt'] and r['author_answer_raw']==(src['author_answer'] or None) and src['active']==0 and src['overlaps_active_json']=='[]','Lebl reviewed source binding changed')
            else:
                need(book['license']=='https://creativecommons.org/licenses/by/3.0/hk/' and r['rights']=='CC BY 3.0 Hong Kong' and r['source_url']==book['source_url'] and r['pdf_sha256']==book['pdf_sha256'] and r['source_prompt']==src['source_prompt'] and r['source_prompt_sha256']==src['source_prompt_sha256'] and r['author_answer_raw']==src['author_answer_raw'] and r['source_pdf_page_range']==src['source_pdf_page_range'] and r['source_printed_page']==src['source_printed_page'] and r['author_answer_pdf_page_range']==src['author_answer_pdf_page_range'] and r['author_key_confirmed'],'Chasnov reviewed source binding changed')
                if sid=='chasnov-vector-2022':need(r['source_visual_page_sha256']==src['source_visual_page_sha256'],'Vector visual source binding differs')
            target=digest(canonical([r['operation'],r['task']]))
            need(target not in mathematical_targets,'Repeated exact mathematical task')
            mathematical_targets.add(target);locators.add((sid,loc));units.add((sid,unit));rows.append(r)
    need(len(rows)==len(locators)==len(mathematical_targets)==68 and len(units)==49 and sum(r['author_key_confirmed'] for r in rows)==56,'Exact verified counts differ')
    return rows


def fmt(x):return str(x).replace('**','^')

def vec(a):return '('+', '.join(fmt(v) for v in a)+')'

def mat(a):return '; '.join('['+', '.join(fmt(v) for v in row)+']' for row in a)

def points(a):return ', '.join(vec(v) for v in a)

def wave(d):
    L='L' if d['L']=='L>0' else d['L']; speed=d.get('speed','0'); speed='a' if speed=='a>0' else speed
    coefficient={'0':'0','1':'1','2':'4','3':'9','5':'25','sqrt(2)':'2','a':'a^2'}[speed]
    equation="y_tt = a^2*y_xx - k*y_t" if 'damping' in d else 'y_tt = 0' if coefficient=='0' else 'y_tt = y_xx' if coefficient=='1' else f'y_tt = {coefficient}*y_xx'
    return [f'{equation}, 0 < x < {L}, t > 0.']+[f'y(0,t)=y({L},t)=0.',f"y(x,0) = {fmt(d['initial'])}; y_t(x,0) = {fmt(d['initial_velocity'])}."]


def prompt(r):
    op=r['operation'];d=r['task'];loc=r['locator'];k=r['verified_key']
    if op=='finite-wave-solution':
        return [('Solve using the d’Alembert formula.' if d['method']=="d'Alembert" else 'Solve the fixed-end wave equation.'),*wave(d)]
    if op=='zero-wave-speed':return ['Find the solution when the wave speed is zero.',*wave(d)]
    if op=='wave-sine-series':return ['Find a Fourier sine series solution to the fixed-end wave equation.',*wave(d)]
    if op=='plucked-string-wave':return ['A string of length L>0 with wave speed a>0 is raised a distance b at its midpoint and released from rest. Derive the solution.',*wave(d)]
    if op=='wave-impact-velocity':return ['A stringed instrument hits the ground, with its string initially at rest position but moving with the stated velocity. Find y(x,t).',*wave(d)]
    if op=='damped-wave-series':return ['Find a series solution for the string with air resistance proportional to velocity.',*wave(d),'Assume a>0 and 0 < k < 2*pi*a. Express coefficients as integrals of f(x).']
    if op=='midpoint-node-modes':return ['A string of length L>0 and wave speed a>0 has fixed endpoints.', 'Its midpoint is also held at zero displacement for all time. Which multiples of the fundamental frequency pi*a/L can occur?']
    if op=='dalembert-snapshot':return [f"Use the d’Alembert solution and find y(x,t) at t={d['time']}; split into cases if needed.",*wave(d)]
    if op=='dalembert-tabulated-evaluation':return [f"Use the d’Alembert solution to compute y({d['x']},{d['t']}).",'y_tt=100*y_xx, 0<x<4, t>0; y(0,t)=y(4,t)=0.','y(x,0)=F(x); y_t(x,0)=0.','F(0)=0, F(1)=2, F(2)=3, F(3)=1; the fixed endpoint gives F(4)=0.']
    if op=='dalembert-periodic-formula':return ['Solve using the d’Alembert formula. You may use the Fourier sine series for initial displacement.',*wave(d)]
    if op=='dalembert-three-snapshots':return ['Using d’Alembert’s formula, find y(x,t) as a function of x at t=1/2, 1 and 2. Do not use the sine series.',*wave(d)]
    if op=='derive-dalembert':return ['Derive d’Alembert’s solution using the Fourier series and a trigonometric identity. Begin with the single mode sin(n*x)*cos(n*a*t).',*wave(d),'Assume a>0.']
    if op=='dalembert-triangular-pulse':return ['Solve the wave equation on the whole real line, t>=0, using d’Alembert’s formula. Give a piecewise definition.', 'y_tt=y_xx; y_t(x,0)=0; y(x,0)=F(x).','F(x)=0 for |x|>=1; F(x)=1+x for -1<=x<=0; F(x)=1-x for 0<=x<=1.','Sketch the solution at t=0, 1/2, 1 and 2.']
    if op=='closed-cylinder-flux':return ['Find the outward surface flux of F=(x,y,z) through a closed cylinder centered at the origin of radius a and length l.']
    if op=='laminar-pipe-mass-flux':return ['Compute the mass flux of a laminar fluid through the circular cross-section of a pipe of radius R. Density rho, kinematic viscosity nu and pressure gradient G are constants.','The axial velocity is u(r)=u_m*(1-(r/R)^2) z_hat, where u_m=G*R^2/(4*nu*rho) and r is radial distance.']
    if op=='gradient-polynomial':return [f"Let phi(x,y,z) = {fmt(d['potential'])}.",'Compute grad(phi).']
    if op=='gradient-theorem':return [f"Let phi(x,y,z) = {fmt(d['potential'])}.",f"Compute the line integral of grad(phi) from {vec(d['start'])} to {vec(d['end'])} using the gradient theorem."]
    if op=='piecewise-line-integral':return [f"Let phi(x,y,z) = {fmt(d['potential'])}.",'Compute the line integral of grad(phi) along these successive line segments:', ' to '.join(vec(v) for v in d['ordered_path'])+'.']
    if op in ('conservative-field','scalar-potential'):return ['Let F(x,y,z) = '+vec(d['field'])+'.','Show that F is conservative on R^3.' if op=='conservative-field' else 'Find a scalar field phi such that grad(phi)=F on R^3.']
    if op=='cube-divergence-test':return ['Test the divergence theorem for F='+vec(d['field'])+' on the cube [0,L]^3, L>0. Compare outward surface flux and volume integral.']
    if op=='cube-position-field-flux':return ['Compute the outward flux of F=(x,y,z) through a cube of side L>0 using the divergence theorem.']
    if op=='integrable-singular-radial-flux':return ['Test the divergence theorem for F=r_hat/r on a sphere of radius R centered at the origin. Address the singularity at r=0.']
    if op=='sphere-position-field-flux':return ['Compute the outward flux of F=(x,y,z) through a sphere of radius R>0 using the divergence theorem.']
    if op=='spherical-source-coordinate':return ['For constant Lambda let F=Lambda*(x,y,z)/(4*pi*(x^2+y^2+z^2)^(3/2)).','Use spherical coordinates to show F=Lambda*r_hat/(4*pi*r^2), r>0.']
    if op=='spherical-source-divergence':return ['For constant Lambda let F=Lambda*r_hat/(4*pi*r^2).','Use spherical coordinates to show div(F)=0 for r>0.']
    if op=='distributional-point-source':return ['For constant Lambda let F=Lambda*r_hat/(4*pi*r^2), singular at the origin.','Use the divergence theorem to show the volume integral of div(F) is Lambda if the region contains the origin, zero otherwise. Deduce its distributional divergence.']
    if op=='green-square':return ['Test Green’s theorem for F=(-y,x) on the square [0,L]^2 with positive counterclockwise orientation.']
    if op=='green-circle':return ['Test Green’s theorem for F=(-y,x) on a circle of radius R centered at the origin, oriented counterclockwise.']
    if op=='green-plane-from-stokes':return [f"From Stokes’ theorem derive the form of Green’s theorem for a curve in the {d['plane']} plane.",f"Use smooth F=(u1,u2,u3), normal {d['normal']}, with compatible boundary orientation."]
    if op=='stokes-hemisphere':return ['Test Stokes’ theorem for F=(-y,x,0) on the upper hemisphere of radius R centered at the origin. Use outward orientation and compatible equatorial boundary orientation.']
    if op=='point-vortex-coordinate':return ['For constant Gamma let F=Gamma*(-y,x,0)/(2*pi*(x^2+y^2)).','Use cylindrical coordinates to show F=Gamma*phi_hat/(2*pi*rho) for rho>0.']
    if op=='point-vortex-classical-curl':return ['For constant Gamma let F=Gamma*phi_hat/(2*pi*rho). The vorticity is curl(F).','Use cylindrical coordinates to show the vorticity is zero for rho>0.']
    if op=='distributional-point-vortex':return ['For constant Gamma let F=Gamma*phi_hat/(2*pi*rho), singular on the z-axis.','Using Stokes’ theorem, show the vorticity surface integral over a positively oriented region in the x-y plane containing the origin is Gamma. Deduce the point-vortex distribution.']
    if op=='error-convergence-table':return ['Complete the error table for iterations n=0,1,2,3,4,5 with p=1, p=1.6 and p=2.','Assume |e_(n+1)|=|e_n|^p/2, with |e_0|=1 and |e_1|=1/2 for every p.']
    if op=='secant-error-recurrence':return ['The secant method is x_next=x_n-(x_n-x_prev)*f(x_n)/(f(x_n)-f(x_prev)).','Let r be a root and e_n=r-x_n, e_prev=r-x_prev. Subtract both sides from r and obtain the error recurrence in terms of e_n and e_prev.']
    if op=='secant-taylor-recurrence':return ['For the secant method the error recurrence is e_next=e_n+(e_prev-e_n)*f(r-e_n)/(f(r-e_n)-f(r-e_prev)).','Here r is a simple root, f(r)=0, a0=f\'(r) is nonzero, a1=f\'\'(r), e_n=r-x_n and e_prev=r-x_prev; both errors are small.','Taylor expand f(r-e_n) and f(r-e_prev) to quadratic order and derive the resulting error recurrence.']
    if op=='secant-leading-error':return ['Let e_n=r-x_n and e_prev=r-x_prev for the secant method at a simple root, with a0=f\'(r) nonzero and a1=f\'\'(r).','A Taylor-expanded recurrence is e_next=e_n+(-a0*e_n+a1*e_n^2/2)/(a0-a1*(e_prev+e_n)/2)+higher terms.','Use 1/(1-e)=1+e+e^2+... for small e to derive the leading absolute-error relation.']
    if op=='secant-convergence-order':return ['Near a simple root r with nonzero leading error coefficient, let e_n=r-x_n and e_prev=r-x_prev. The secant error obeys |e_next| proportional to |e_n|*|e_prev|.','Try |e_next|=K*|e_n|^p and |e_n|=K*|e_prev|^p. Derive p^2=p+1 and determine the positive convergence order p.']
    if op=='fourth-roots-unity':return ['Find all four complex fourth roots of unity (z^4=1).']
    if op=='exponential-operation-scaling':return ['A genetic recombination algorithm takes time proportional to 3^L, where L is the number of loci. It takes 10 seconds for L=15. Estimate the time for L=16.']
    if op=='finite-summation-identity':return [f"Derive the summation identity for positive integer n: {d['sum']} = {fmt(k['closed_form'])}."]
    if op=='forward-substitution-count':return ['For an n-by-n nonsingular lower triangular system A*x=b, solve for x_i in terms of x_j with j<i.','Count the total multiplication/additions for a complete forward substitution, distinguishing divisions if necessary.']
    if op=='power-method-iteration-estimate':return ['The two largest eigenvalues in absolute value of a matrix with real eigenvalues are lambda1=1 and lambda2=1/2.','Estimate the power iterations needed to make the asymptotic error less than 10^-8. Assume a nonzero dominant component and comparable starting coefficients.']
    if op=='power-method-dominant-eigenpair':return ['Use the power method without normalizing after each iteration to determine the dominant eigenvalue and a corresponding eigenvector.','A = '+mat(d['A'])+'. You may choose any starting vector having a nonzero dominant component.']
    if op=='three-variable-newton':return ['The two-variable Newton algorithm solves its Jacobian system for a correction, then adds that correction to the current iterate.','Write the corresponding method for f(x,y,z)=0, g(x,y,z)=0, h(x,y,z)=0. Include the three-by-three Jacobian and update.']
    if op=='lorenz-fixed-points':return ['Find the fixed points of the Lorenz equations as functions of the parameters sigma>0, beta>0 and r>1.',*d['equations'],'Evaluate all three points numerically for r=28, sigma=10, beta=8/3.']
    if op=='midpoint-quadratic-error':return ['Let f(x)=a+b*x+c*x^2, a,b,c constant. Prove by explicit calculation:', "integral from 0 to h of f(x) dx = h*f(h/2)+h^3*f''(h/2)/24, h>0."]
    if op=='derive-trapezoidal-rule':return ['Derive the trapezoidal rule on [0,h], h>0. Approximate f(x) by the line through (0,f0), (h,f1), where f0=f(0), f1=f(h).','The line is f0+(f1-f0)*x/h.']
    if op=='simpson-quadratic-interpolant':return ['Let g(x)=a+b*x+c*x^2 approximate f at x=0,h,2h, h>0, with respective values f0,f1,f2.','Determine a,b,c so that the quadratic passes through these three points.']
    if op=='derive-simpson-rule':return ['Derive Simpson’s rule on [0,2h] by integrating the quadratic interpolating the points (0,f0),(h,f1),(2h,f2), h>0.']
    if op=='composite-simpson-38':return ['The elementary Simpson 3/8 rule on [0,3h] is (3h/8)*(f0+3f1+3f2+f3).','For equally spaced x_i=a+i*h, i=0,...,n, x_n=b, with n a positive multiple of 3 and f_i=f(x_i), derive the composite Simpson 3/8 rule.']
    if op=='trapezoid-two-grid-error':return ['For I=integral from 0 to h of x^3 dx, h>0, compute trapezoidal approximations S1 (one panel) and S2 (two equal panels).','Compute E1=I-S1 and E2=I-S2, and show E1=4*E2.']
    if op=='clamped-spline-endpoint-constraints':return ['Given ascending knots x0,...,xn, define g_i(x)=a_i*(x-x_i)^3+b_i*(x-x_i)^2+c_i*(x-x_i)+d_i on [x_i,x_(i+1)].','Endpoint slopes f\'(x0)=y0prime and f\'(xn)=ynprime are known. Derive the two additional constraints on a,b,c coefficients. Define h_i=x_(i+1)-x_i.']
    if op=='not-a-knot-cubic-spline':return ['Construct the cubic spline with not-a-knot conditions through the points '+points(d['points'])+'.','Use local cubics g_i(x)=a_i*(x-x_i)^3+b_i*(x-x_i)^2+c_i*(x-x_i)+d_i.','Determine the four-by-four equation for b coefficients, solve for all a,b,c,d coefficients, and plot the spline.']
    raise ValueError('Unknown exact author task: '+op)


LABELS={'solution':'Solution','a_n':'a_n','b_n':'b_n','omega_n':'omega_n','scope':'Scope','allowed_modes':'Allowed frequencies','value':'Value','reflected_samples':'Reflected samples','odd_extension':'Odd periodic extension','single_mode_identity':'Single-mode identity','gradient':'Gradient','line_integral':'Line integral','segment_integrals':'Segment integrals in order','sum':'Total','curl':'Curl','potential':'Potential','divergence':'Divergence','opposite_face_pairs':'Flux through opposite face pairs','volume_integral':'Volume integral','surface_flux':'Surface flux','flux':'Outward flux','mass_flux':'Mass flux','both_caps':'Both caps','lateral':'Lateral surface','total_flux':'Total flux','radial_field':'Spherical radial field','distributional_divergence':'Distributional divergence','integral':'Volume integral','area_integral':'Area integral','boundary_integral':'Boundary integral','curl_2d':'Scalar curl','surface_integrand':'Surface integrand','boundary_form':'Boundary form','orientation':'Orientation','surface_integral':'Surface integral','cylindrical_field':'Cylindrical form','circulation':'Circulation','vorticity_distribution':'Distributional vorticity','error_recurrence':'Error recurrence','F_approx':'Expansion of f(r-e_n)','G_approx':'Expansion of f(r-e_prev)','absolute_leading_error':'Leading absolute error','signed_leading_error':'Leading signed error','exponent_equation':'Equation for order','positive_order':'Convergence order','roots':'Roots','estimated_seconds':'Estimated seconds','closed_form':'Identity','proof':'Induction check','formula':'Forward substitution','multiply_division_count':'Multiplication-equivalent count','addition_subtraction_count':'Addition/subtraction count','estimate':'Asymptotic estimate','dominant_eigenvalue':'Dominant eigenvalue','eigenvector':'Corresponding eigenvector','rayleigh_ratio':'Rayleigh quotient after fifth iteration','J':'Jacobian','step':'Correction equation','advance':'Update','identity':'Identity','rule':'Rule','composite':'Composite rule','E1':'E1','E2':'E2','I':'Exact integral','S1':'S1','S2':'S2','ratio':'E1/E2','left':'Left endpoint constraint','right':'Right endpoint constraint'}


def answer(r):
    k=r['verified_key'];op=r['operation'];d=r['task'];lines=[]
    if op=='dalembert-snapshot':return [f"y(x,{d['time']}) = {fmt(v['value'])} for {v['x_interval']}" for v in k['piecewise']]
    if op=='dalembert-three-snapshots':return [f"t={t}: y = {fmt(v['value'])} for {v['x_interval']}" for t in d['times'] for v in k['piecewise_by_time'][t]]
    if op=='dalembert-triangular-pulse':return [k['piecewise_definition'],*(f"t={t} vertices: {points(k['sketch_vertices_by_time'][t])}" for t in d['sketch_times']),k['sketch_instruction']]
    if op=='error-convergence-table':return ['Iterations n=0,1,2,3,4,5 in that order.',*(f"p={p}: "+', '.join(k['columns'][p]) for p in ('1','8/5','2'))]
    if op=='lorenz-fixed-points':return ['General: '+points(k['general_roots']),'At the given parameters: '+points(k['numeric_exact'])+'. These are exact numerical values (6*sqrt(2) is approximately 8.4853).']
    if op=='not-a-knot-cubic-spline':
        return ['Matrix for (b0,b1,b2,b3)^T: '+mat(k['matrix_b']),'Right-hand side: '+vec(k['rhs']),'b vector: '+vec(k['b']),*(f"On [{v['interval'][0]},{v['interval'][1]}]: (a_i,b_i,c_i,d_i) = "+vec([v['a'],v['b'],v['c'],v['d']]) for v in k['pieces']),f"Plot y={fmt(k['global_curve'])} on [0,3].",k['plot_instruction']]
    if op=='simpson-quadratic-interpolant':return [f"{x} = {fmt(k['coefficients'][x])}" for x in ('a','b','c')]
    if op=='three-variable-newton':return ["Jacobian evaluated at (x_n,y_n,z_n): [f_x,f_y,f_z]; [g_x,g_y,g_z]; [h_x,h_y,h_z].","Correction: J*(Delta_x,Delta_y,Delta_z)^T=-(f,g,h)^T, all functions evaluated at the current iterate.","Update: (x,y,z)_(n+1)=(x,y,z)_n+(Delta_x,Delta_y,Delta_z)."]
    if op=='power-method-dominant-eigenpair':return ['Example starting vector: '+vec(d['example_start']), 'Five successive unnormalized vectors: '+points(k['iterates']),*[f'{LABELS[x]}: '+(vec(k[x]) if isinstance(k[x],list) else fmt(k[x])) for x in ('rayleigh_ratio','dominant_eigenvalue','eigenvector')]]
    if op=='conservative-field':return ['curl(F) = '+vec(k['curl']),'Therefore F is conservative on the simply connected domain R^3.']
    order=['a_n','b_n','omega_n','single_mode_identity','odd_extension','solution','scope','I','S1','S2','E1','E2','ratio','J','step','advance','error_recurrence','absolute_leading_error','signed_leading_error']
    for key in [*filter(lambda key:key in k,order),*filter(lambda key:key not in order,k)]:
        if key=='source_visual_confirmation':continue # Evidence metadata, not worksheet content.
        need(key in LABELS,'Unmapped verified answer field '+key);val=k[key]
        if key=='roots':text=', '.join(fmt(v).replace('I','i') for v in val)
        elif isinstance(val,list):text=vec(val)
        else:text=fmt(val)
        lines.append(LABELS[key]+': '+text)
    if op=='midpoint-quadratic-error':lines+=['Both sides equal a*h+b*h^2/2+c*h^3/3 because f\'\'(h/2)=2*c.']
    if op=='derive-trapezoidal-rule':lines+=['Integrate the stated straight line over [0,h].']
    if op=='derive-simpson-rule':lines+=['With a=f0, b=(-3*f0+4*f1-f2)/(2*h), c=(f0-2*f1+f2)/(2*h^2), integrate 2*h*a+2*h^2*b+(8*h^3/3)*c.']
    if op=='finite-summation-identity':lines+=['At n=1 both sides equal 1; subtract the right-hand side at n-1 from its value at n to obtain the last summand.']
    if op=='spherical-source-coordinate':lines+=['The radius vector (x,y,z)=r*r_hat.']
    if op=='spherical-source-divergence':lines+=['(1/r^2)*d(r^2*F_r)/dr = 0 on the punctured domain.']
    if op=='distributional-point-source':lines+=['Excise a small sphere about the origin: its outward radial flux is Lambda, independent of radius. Classical divergence outside is zero.']
    if op=='point-vortex-coordinate':lines+=['The vector (-y,x,0)=rho*phi_hat.']
    if op=='point-vortex-classical-curl':lines+=['(1/rho)*d(rho*F_phi)/d(rho) = 0, and all other curl components vanish away from the axis.']
    if op=='distributional-point-vortex':lines+=['Excise a circle about the origin: its counterclockwise circulation is Gamma, independent of radius. Classical curl outside is zero.']
    if op=='green-plane-from-stokes':lines+=['Equate the oriented line integral of the boundary form to the integral of the stated surface integrand over the plane region.']
    if op=='secant-convergence-order':lines+=['Equating powers of |e_prev| yields p^2=p+1, choose p>1.']
    if op=='composite-simpson-38':lines+=['Interior panel endpoints appear twice; the other interior points have weight 3.']
    if op=='dalembert-tabulated-evaluation':lines+=['Take one half of the sum of the two odd, 2L-periodic reflected samples.']
    return lines


def tier(r):
    op=r['operation'];loc=r['locator']
    if op in {'zero-wave-speed','midpoint-node-modes','gradient-polynomial','spherical-source-coordinate','spherical-source-divergence','point-vortex-coordinate','fourth-roots-unity','exponential-operation-scaling','derive-trapezoidal-rule'} or op=='finite-summation-identity' and loc.endswith('(a)'):return 'Easy'
    if op in {'wave-sine-series','plucked-string-wave','wave-impact-velocity','damped-wave-series','dalembert-three-snapshots','derive-dalembert','dalembert-triangular-pulse','integrable-singular-radial-flux','distributional-point-source','distributional-point-vortex','secant-taylor-recurrence','secant-leading-error','secant-convergence-order','lorenz-fixed-points','composite-simpson-38','not-a-knot-cubic-spline'} or loc=='4.8.3':return 'Challenge'
    return 'Standard'


def build():
    prior=[pinned(p,h) for p,h in PRIOR.items()];active=[q for doc in prior for q in doc['questions']]
    ids={q['id'] for q in active};fingers={q['fingerprint'] for q in active};locators={(q['source_id'],q['locator']) for q in active}
    need(len(active)==len(ids)==len(fingers)==len(locators)==722,'Prior unique corpus differs')
    record_text={tuple(' '.join(q['question']).split()) for q in active}
    sources={q['id']:q for doc in prior for q in doc['sources']};used=set();out=[]
    for r in origin_rows():
        sid=r['source_id'];loc=r['locator'];op=r['operation'];topic='eng-dalembert-reflections' if op=='finite-wave-solution' and r['task']['method']=="d'Alembert" else OPS[op];q=[x.replace('’',"'") for x in prompt(r)];a=[x.replace('’',"'") for x in answer(r)]
        unit=re.sub(r'\([a-z]\)$','',loc)
        # Source unit overlap is stricter than exact ID/part overlap here:
        # this cohort contains no reused active source unit at all.
        need(not any(re.search(r'(?<![0-9.])'+re.escape(unit)+r'(?![0-9.])',old) for s,old in locators if s==sid),'Known active source-unit overlap: '+loc)
        if sid.startswith('lebl-'):
            rid='lebl-diffyqs-'+loc.replace('.','-').replace('(','-').replace(')','');locator=f"Exercise {loc}, author source {r['source_path']} lines {r['source_start_line']}-{r['source_end_line']}"
        else:
            m=re.fullmatch(r'Lecture (\d+) problem (\d+)(?:\(([a-z])\))?',loc);need(m is not None,'Invalid lecture locator')
            rid=sid.replace('-2022','')+f'-l{m[1]}-{m[2]}'+(m[3] or '');locator=f"{loc}, printed p. {r['source_printed_page']}"
        fp=digest(canonical([op,r['task']]))
        # Prior active pack and this cohort must have unique exact mathematical
        # tasks, source locators and normalized complete question display.
        normalized=tuple(' '.join(q).split());need(rid not in ids and fp not in fingers and (sid,locator) not in locators and normalized not in record_text,'Duplicate reviewed question: '+rid)
        ids.add(rid);fingers.add(fp);record_text.add(normalized);used.add(sid)
        matches=q if len(q)<=4 else [q[0],' '.join(q[1:])]
        need(1<=len(q)<=12 and 1<=len(a)<=10 and 1<=len(matches)<=4 and all(0<len(x)<=512 and not any(ord(c)<32 for c in x) and '\\begin' not in x and '\\end' not in x for x in q+a+matches),'Question or answer exceeds presentation contract: '+loc)
        need(q!=a,'Unexpected identical full question and answer')
        out.append({'id':rid,'source_id':sid,'locator':locator,'topic':topic,'branch':'engineering','tier':tier(r),'question':q,'answer':a,'verification':r['independent_certificate'],'review_note':'Adapted exact author task and checked independent key. No generated variant.','fingerprint':fp,'match_expressions':matches})
    need(len(out)==68 and len(ids)==len(fingers)==len(record_text)==790,'Exact merged uniqueness differs')
    need({r['topic'] for r in out}==set(TOPICS) and len(used)==3,'Empty source/topic')
    return {'schema':1,'review_sha256':digest(canonical({'source_sha256':SOURCE_SHA,'receipts':PINNED})),'sources':[sources[s] for s in sorted(used)],'topics':[{'id':i,'branch':'engineering','title':t,'description':d} for i,(t,d) in TOPICS.items()],'questions':out,'duplicate_ids':[]}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--out',type=Path,required=True);p.add_argument('--replay',action='store_true');args=p.parse_args()
    if args.replay:replay_certificates()
    pack=build();raw=canonical(pack)
    with args.out.open('xb') as f:f.write(raw)
    print('ENGINEERING_AUTHOR68_PACK',len(pack['questions']),len(pack['topics']),dict(Counter(r['tier'] for r in pack['questions'])),dict(Counter(r['source_id'] for r in pack['questions'])),digest(raw))


if __name__=='__main__':main()
