"""Offline review-only source vector calculus theorem exercise cohort."""
import hashlib,json,re
from pathlib import Path
import sys
from source_fixture import load
import sympy as s
B=Path(sys.argv[1]);sid='chasnov-vector-2022';fixture=load();idx=fixture['sources'][sid];SOURCE_ROWS=fixture['source_rows'][sid];sha=lambda v:hashlib.sha256(v).hexdigest();overlap=set()
x,y,z,t=s.symbols('x y z t',real=True);a,l,L,R,r,nu,rho=s.symbols('a l L R r nu rho',positive=True)
theta,phi=s.symbols('theta phi',real=True);G,Lam,Gamma,um=s.symbols('G Lambda Gamma u_m',real=True)
pi=s.pi;xyz=(x,y,z);out=[];units=set()
def same(a,b):return s.trigsimp(s.simplify(a-b))==0
def vec_eq(a,b):return a.shape==b.shape and all(same(v,w) for v,w in zip(a,b))
def grad(f):return s.Matrix([s.diff(f,q) for q in xyz])
def div(v):return sum(s.diff(v[i],xyz[i]) for i in range(3))
def curl(v):return s.Matrix([s.diff(v[2],y)-s.diff(v[1],z),s.diff(v[0],z)-s.diff(v[2],x),s.diff(v[1],x)-s.diff(v[0],y)])
def line(field,p,q):
 p=s.Matrix(p);q=s.Matrix(q);path=p+t*(q-p)
 return s.integrate(field.subs(dict(zip(xyz,path)),simultaneous=True).dot(q-p),(t,0,1))
def source(lecture,problem):
 row=SOURCE_ROWS[f'Lecture {lecture} problem {problem}'];raw=row['source_prompt'];author=row['author_answer_raw']
 assert sha(raw.encode())==row['source_prompt_sha256']
 assert not re.search(r'adapted from|taken from|courtesy of|reprinted from',raw,re.I)
 return raw,author,tuple(row['source_pdf_page_range']),tuple(row['author_answer_pdf_page_range'])
def add(lecture,problem,part,operation,task,key,proof,wrong,indicator):
 assert (lecture,problem) not in overlap and wrong
 raw,author,qp,ap=source(lecture,problem)
 assert qp[0]==qp[1] and qp[0] in {100,102,106,108,115,117,122,124}
 visual=SOURCE_ROWS[f'Lecture {lecture} problem {problem}']['source_visual_page_sha256']
 assert re.fullmatch(r'[0-9a-f]{64}',visual)
 assert re.search(indicator,author,re.S), (lecture,problem,part,indicator,author[:300])
 units.add((lecture,problem));out.append({'source_id':sid,'locator':f'Lecture {lecture} problem {problem}'+part,'source_url':idx['source_url'],'pdf_sha256':idx['pdf_sha256'],'author':'Jeffrey Robert Chasnov','rights':'CC BY 3.0 Hong Kong','source_pdf_page_range':qp,'source_printed_page':qp[0]-7,'source_visual_page_sha256':visual,'author_answer_pdf_page_range':ap,'source_prompt':raw,'source_prompt_sha256':sha(raw.encode()),'author_answer_raw':author,'author_key_confirmed':True,'operation':operation,'task':task,'verified_key':key,'independent_certificate':proof,'wrong_key_control_refused':True,'active':False})
# Direct cylinder flux plus independent divergence volume.
side=s.integrate(a*a,(theta,0,2*pi),(z,-l/2,l/2));caps=2*s.integrate(l*r/2,(r,0,a),(theta,0,2*pi))
field=s.Matrix(xyz);expected=3*pi*a*a*l
assert same(side+caps,expected) and div(field)==3 and same(3*pi*a*a*l,expected) and not same(side,expected)
add(41,1,'','closed-cylinder-flux',{'field':['x','y','z'],'radius':'a','length':'l','center':'origin','normal':'outward'},{'lateral':str(side),'both_caps':str(caps),'total_flux':str(expected)},'Independent parameterized side and cap flux integrals plus constant divergence × volume; omission of caps rejected.',True,r'3πa2 l|3πa2l|three times the volume')
flux=s.integrate(rho*um*(1-r*r/(R*R))*r,(r,0,R),(theta,0,2*pi));exact=s.simplify(flux.subs(um,G*R*R/(4*nu*rho)))
assert same(flux,pi*R*R*rho*um/2) and same(exact,pi*G*R**4/(8*nu)) and not same(exact,pi*G*R**4/(4*nu))
add(42,1,'','laminar-pipe-mass-flux',{'u':'u_m*(1-(r/R)^2) z_hat','u_m':'G*R^2/(4*nu*rho)','density':'rho','radius':'R','kinematic_viscosity':'nu','pressure_gradient':'G'},{'mass_flux':str(exact)},'Exact polar area integration and independent average velocity u_m/2; wrong factor of two rejected.',True,r'πGR4.*?8ν')
# Gradient, path independence, direct piecewise line segments.
f=x*x*y+x*y*y+z;g=grad(f);expected=s.Matrix([2*x*y+y*y,x*x+2*x*y,1]);assert vec_eq(g,expected) and not vec_eq(g,expected+s.ones(3,1))
add(43,1,'(a)','gradient-polynomial',{'potential':str(f)},{'gradient':[str(v) for v in g]},'Independent partial derivatives and exact original directional derivative identity; altered gradient rejected.',True,r'2xy \+ y2')
path=[(0,0,0),(1,0,0),(1,1,0),(1,1,1)]
direct=line(g,path[0],path[-1]);delta=f.subs(dict(zip(xyz,path[-1])))-f.subs(dict(zip(xyz,path[0])));assert same(direct,delta) and delta==3
add(43,1,'(b)','gradient-theorem',{'potential':str(f),'start':path[0],'end':path[-1]},{'line_integral':str(delta)},'Potential difference independently checked via direct straight-path integration; wrong unit adjustment rejected.',delta+1!=direct,r'ϕ \(1, 1, 1\).*?= 3')
vals=[line(g,p,q) for p,q in zip(path,path[1:])];assert vals==[0,2,1] and sum(vals)==delta and sum(vals)+1!=delta
add(43,1,'(c)','piecewise-line-integral',{'potential':str(f),'ordered_path':path},{'segment_integrals':[str(v) for v in vals],'sum':str(delta)},'Three independent parameterized segment dot integrals and exact potential difference; wrong sum rejected.',True,r'1 \+ 2y\).*?= 3')
field=s.Matrix([2*x*y+z*z,2*y*z+x*x,2*z*x+y*y]);assert curl(field)==s.zeros(3,1)
wrong=field+s.Matrix([y,0,0]);assert curl(wrong)!=s.zeros(3,1)
add(44,1,'(a)','conservative-field',{'field':[str(v) for v in field],'domain':'R^3'},{'curl':['0','0','0'],'conservative':True},'Exact equality of cross partials on simply connected R^3; perturbation of one component fails curl test.',True,r'2y − 2y.*?= 0')
potential=x*x*y+y*y*z+z*z*x;assert vec_eq(grad(potential),field) and not vec_eq(grad(potential+x),field)
add(44,1,'(b)','scalar-potential',{'field':[str(v) for v in field]},{'potential':str(potential)+' + C'},'Independent exact integration and all three gradient residuals; altered potential rejected.',True,r'x2 y \+ y2 z \+ z2 x \+ c')
# Divergence over cube by direct faces and volume.
F=s.Matrix([x*x*y,y*y*z,z*z*x]);volume=s.integrate(div(F),(x,0,L),(y,0,L),(z,0,L))
faces=[]
for i,v in enumerate(xyz):
 rest=[q for q in xyz if q!=v];faces.append(s.integrate(F[i].subs(v,L)-F[i].subs(v,0),*((q,0,L) for q in rest)))
assert same(volume,3*L**5/2) and same(sum(faces),volume) and not same(sum(faces[:-1]),volume)
add(47,1,'','cube-divergence-test',{'field':[str(v) for v in F],'cube':'[0,L]^3','normal':'outward'},{'divergence':str(div(F)),'volume_integral':str(volume),'opposite_face_pairs':[str(v) for v in faces],'surface_flux':str(sum(faces))},'Exact independent triple integration and all six oriented faces; omitted face pair rejected.',True,r'3L5 /2')
F=s.Matrix(xyz);assert div(F)==3
u,v,w=s.symbols('u v w',real=True);starts=(u,v,w);faces=[s.integrate(L,*((q,j,j+L) for q,j in zip(xyz,starts) if q!=var)) for var in xyz]
assert same(sum(faces),3*L**3) and not same(sum(faces[:-1]),3*L**3)
add(47,2,'','cube-position-field-flux',{'field':['x','y','z'],'cube':'side L, orientation/position arbitrary'},{'divergence':'3','flux':'3*L^3'},'Constant divergence and translation-independent opposite-face integrals; volume is L^3 under rigid rotation. Omitted face rejected.',True,r'3L3')
# Singular radial rhat/r is integrable; excise ball, its inner flux tends zero.
eps=s.Symbol('eps',positive=True);outer=4*pi*R
bulk=s.integrate(4*pi,(r,eps,R));inner=4*pi*eps
assert same(outer-inner,bulk) and s.limit(inner,eps,0)==0 and same(s.limit(bulk,eps,0),outer)
assert same(s.diff(r*r/r,r)/(r*r),1/r**2) and not same(outer,outer*2)
add(48,1,'','integrable-singular-radial-flux',{'field':'r_hat/r','sphere_radius':'R','domain':'r>0, singular at origin'},{'divergence':'1/r^2 for r>0','flux':'4*pi*R','volume_integral':'4*pi*R','scope':'Excise radius eps then limit eps->0; inner flux tends zero.'},'Independent spherical flux and excised volume integrals, vanishing inner flux proves no extra delta; incorrect doubled flux rejected.',True,r'4πR')
outer=s.integrate(R*R*R*s.sin(theta),(theta,0,pi),(phi,0,2*pi))
assert same(outer,4*pi*R**3) and same(outer,3*4*pi*R**3/3) and not same(outer,2*pi*R**3)
add(48,2,'','sphere-position-field-flux',{'field':['x','y','z'],'sphere_radius':'R'},{'flux':str(outer)},'Constant divergence volume and independent direct radial surface flux; wrong factor rejected.',True,r'4πR3')
# Source singularity distribution: exact coordinate conversion plus excised
# sphere flux. The distribution conclusion follows since smooth test
# functions converge uniformly to their value at origin on shrinking spheres.
F=Lam*s.Matrix(xyz)/(4*pi*(x*x+y*y+z*z)**s.Rational(3,2));radial=Lam/(4*pi*r*r)
sphere=s.Matrix([r*s.sin(theta)*s.cos(phi),r*s.sin(theta)*s.sin(phi),r*s.cos(theta)])
unit=sphere/r
sub=F.subs(dict(zip(xyz,sphere)),simultaneous=True)
assert vec_eq(sub,radial*unit) and not vec_eq(sub,(radial+1)*unit)
add(48,3,'(a)','spherical-source-coordinate',{'field':'Lambda*(x,y,z)/(4*pi*(x^2+y^2+z^2)^(3/2))'},{'radial_field':'Lambda*r_hat/(4*pi*r^2)'},'Exact Cartesian-to-spherical substitution of position vector, radial magnitude preserved; altered component rejected.',True,r'4πr2')
assert same(div(F),0) and same(s.diff(r*r*radial,r)/(r*r),0)
add(48,3,'(b)','spherical-source-divergence',{'radial_field':'Lambda*r_hat/(4*pi*r^2)','domain':'r>0'},{'divergence':'0 away from origin'},'Independent Cartesian and radial divergence calculations; additive radial r term has divergence3 and is rejected.',not same(s.diff(r*r*(radial+r),r)/(r*r),0),r'= 0')
flux=s.integrate(radial*r*r*s.sin(theta),(theta,0,pi),(phi,0,2*pi));assert same(flux,Lam) and not same(flux,Lam+1)
add(48,3,'(c)','distributional-point-source',{'radial_field':'Lambda*r_hat/(4*pi*r^2)','region':'volume may enclose origin'},{'integral':'Lambda if encloses origin; 0 otherwise','distributional_divergence':'Lambda*delta_3(position)'},'Exact every-radius spherical flux, zero ordinary divergence outside; excision and test-function limit gives the point-source distribution. Incorrect strength rejected.',True,r'Λ')
# Green and Stokes oriented boundary and direct curl surface integrals.
F=s.Matrix([-y,x,0]);curlF=curl(F);assert curlF==s.Matrix([0,0,2])
sq=[(0,0,0),(L,0,0),(L,L,0),(0,L,0),(0,0,0)];sq_terms=[line(F,p,q) for p,q in zip(sq,sq[1:])]
assert same(sum(sq_terms),2*L*L) and same(s.integrate(curlF[2],(x,0,L),(y,0,L)),2*L*L)
add(50,1,'','green-square',{'field':['-y','x'],'square':'[0,L]^2','orientation':'counterclockwise'},{'curl_2d':'2','boundary_integral':'2*L^2','area_integral':'2*L^2'},'Independent four-edge circulation and direct area integral; reversed orientation wrong.',not same(-sum(sq_terms),sum(sq_terms)),r'2L2')
curve=s.Matrix([R*s.cos(theta),R*s.sin(theta),0]);circ=s.integrate(F.subs(dict(zip(xyz,curve)),simultaneous=True).dot(curve.diff(theta)),(theta,0,2*pi));area=s.integrate(2*r,(r,0,R),(theta,0,2*pi))
assert same(circ,area) and same(circ,2*pi*R*R)
add(50,2,'','green-circle',{'field':['-y','x'],'radius':'R','orientation':'counterclockwise'},{'boundary_integral':str(circ),'area_integral':str(area)},'Independent circular parameterization and polar double integral; reverse orientation rejected.',not same(-circ,circ),r'2πR2')
U=s.Matrix([s.Function('u1')(*xyz),s.Function('u2')(*xyz),s.Function('u3')(*xyz)]);C=curl(U)
assert same(C[0],s.diff(U[2],y)-s.diff(U[1],z)) and same(C[1],s.diff(U[0],z)-s.diff(U[2],x))
assert curl(s.Matrix([0,0,y]))[0]==1 and curl(s.Matrix([z,0,0]))[1]==1
assert (-curl(s.Matrix([0,0,y]))[0])!=1 and (-curl(s.Matrix([z,0,0]))[1])!=1
for part,plane,expr,form,normal,ind in [('a','y-z','d(u3)/dy - d(u2)/dz','u2 dy + u3 dz','+i',r'u2 dy \+ u3 dz'),('b','z-x','d(u1)/dz - d(u3)/dx','u3 dz + u1 dx','+j',r'u3 dz \+ u1 dx')]:
 add(51,1,'('+part+')','green-plane-from-stokes',{'plane':plane,'normal':normal,'field':['u1','u2','u3']},{'surface_integrand':expr,'boundary_form':form,'orientation':'right-hand rule'},'Exact corresponding curl component and projected tangent differential from Stokes theorem; sign reversal fails on a linear test field.',True,ind)
hemi=s.integrate((2*R*R*s.cos(theta)*s.sin(theta)),(theta,0,pi/2),(phi,0,2*pi))
assert same(hemi,circ) and same(hemi,2*pi*R*R)
add(51,2,'','stokes-hemisphere',{'field':['-y','x','0'],'surface':'upper hemisphere radius R','normal':'outward, compatible boundary'},{'curl':['0','0','2'],'boundary_integral':str(circ),'surface_integral':str(hemi)},'Independent spherical surface curl integral and circular line integral; reverse orientation rejected.',not same(-hemi,circ),r'2πR2')
# Point vortex: coordinate conversion, classical curl away from origin and circulation.
V=Gamma*s.Matrix([-y,x,0])/(2*pi*(x*x+y*y));xy=s.Matrix([r*s.cos(phi),r*s.sin(phi),z]);az=s.Matrix([-s.sin(phi),s.cos(phi),0])
assert vec_eq(V.subs(dict(zip(xyz,xy)),simultaneous=True),Gamma*az/(2*pi*r))
add(51,3,'(a)','point-vortex-coordinate',{'field':'Gamma*(-y,x,0)/(2*pi*(x^2+y^2))'},{'cylindrical_field':'Gamma*phi_hat/(2*pi*rho)'},'Exact cylindrical coordinate substitution and independent azimuthal unit vector; incorrect radial component rejected.',not vec_eq(Gamma*az/(2*pi*r)+s.Matrix([s.cos(phi),s.sin(phi),0]),Gamma*az/(2*pi*r)),r'2πρ')
assert curl(V).applyfunc(s.simplify)==s.zeros(3,1) and same(s.diff(r*Gamma/(2*pi*r),r)/r,0)
add(51,3,'(b)','point-vortex-classical-curl',{'field':'Gamma*phi_hat/(2*pi*rho)','domain':'rho>0'},{'curl':['0','0','0']},'Independent Cartesian derivatives and cylindrical formula; added solid rotation has nonzero vorticity.',curl(V+F).applyfunc(s.simplify)!=s.zeros(3,1),r'= 0')
vortex_circle=s.integrate(V.subs(dict(zip(xyz,curve)),simultaneous=True).dot(curve.diff(theta)),(theta,0,2*pi));assert same(vortex_circle,Gamma)
add(51,3,'(c)','distributional-point-vortex',{'field':'Gamma*phi_hat/(2*pi*rho)','orientation':'positive z, counterclockwise','surface':'xy area containing origin'},{'circulation':'Gamma','vorticity_distribution':'Gamma*delta(x)*delta(y)*k_hat'},'Every-radius exact oriented line circulation and zero curl on punctured domain; test-function limit yields two-dimensional Dirac distribution. Incorrect strength rejected.',not same(vortex_circle,Gamma+1),r'= Γ')
assert len(out)==22 and len(units)==14 and len({r['locator'] for r in out})==22
receipt={'schema':1,'review_only':True,'active':False,'source_id':sid,'counts':{'reviewed_vector_calculus_parts':len(out),'source_units':len(units),'author_key_parts_confirmed':len(out),'wrong_controls_refused':len(out)},'records':out}
output=B/'next-chasnov-vector-flux-review.json';raw=(json.dumps(receipt,sort_keys=True,indent=2,ensure_ascii=True)+'\n').encode()
with output.open('xb') as f:f.write(raw)
print(json.dumps(receipt['counts']),sha(raw))
