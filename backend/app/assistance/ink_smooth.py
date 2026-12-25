"""S10 bounded, deterministic, conservative stroke-local proposal.

The browser uses the same fixed-point calculation. No model, author
identification, shape inference, dropped or newly joined samples.
"""
from __future__ import annotations
import math

INK_SCALE = 256
INK_MAX_STROKE_POINTS = 10_000
INK_MAX_TOTAL_POINTS = 16_384
INK_MAX_STROKES = 32


def _finite(v):
    return type(v) in (int, float) and math.isfinite(v) and abs(v) <= 1_000_000


def _invalid():
    raise ValueError("Stroke outside safe smoothing limits.")


def _div_round(n, d):
    return (2*n+d)//(2*d)


def _cross(a,b,c):
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])


def _hull(points):
    unique=sorted(set(points))
    def chain(rows):
        result=[]
        for p in rows:
            while len(result)>=2 and _cross(result[-2],result[-1],p)<=0:
                result.pop()
            result.append(p)
        return result
    return set(chain(unique)+chain(reversed(unique)))


def _extrema(points,angle):
    c,s=math.cos(angle),math.sin(angle)
    def project(p):
        return p[0],p[1],p[0]*c-p[1]*s,p[0]*s+p[1]*c
    lo=[math.inf]*4;hi=[-math.inf]*4
    for point in points:
        for i,v in enumerate(project(point)):lo[i]=min(lo[i],v);hi[i]=max(hi[i],v)
    return lo,hi,project


def smooth_moves(points,pressures,angle,strength):
    if (type(strength) is not int or not 0<=strength<=100 or not _finite(angle) or not 1<=len(points)<=INK_MAX_STROKE_POINTS
        or any(not 2<=len(p)<=3 or any(not _finite(v) for v in p) for p in points)
        or (pressures and len(pressures)!=len(points)) or any(not _finite(v) or not 0<=v<=1 for v in pressures)):
        _invalid()
    lo,hi,project=_extrema(points,angle);w=hi[0]-lo[0];h=hi[1]-lo[1]
    if w>8192 or h>8192:_invalid()
    if not strength or len(points)<5 or max(w,h)<24 or min(w,h)<=2:return []
    fixed=[(math.floor(p[0]*INK_SCALE+.5),math.floor(p[1]*INK_SCALE+.5)) for p in points]
    protected_hull=_hull(fixed);moves=[]
    for i in range(1,len(fixed)-1):
        a,b,c=fixed[i-1:i+2]
        if b in protected_hull or any(v-lo[j]<=1e-7 or hi[j]-v<=1e-7 for j,v in enumerate(project(points[i]))):continue
        if pressures and (abs(pressures[i]-pressures[i-1])>=.12 or abs(pressures[i]-pressures[i+1])>=.12):continue
        ux,uy=b[0]-a[0],b[1]-a[1];vx,vy=c[0]-b[0],c[1]-b[1]
        left,right=abs(ux)+abs(uy),abs(vx)+abs(vy);dot=ux*vx+uy*vy
        if min(left,right)<128 or max(left,right)>8192 or dot<=0 or abs(ux*vy-uy*vx)*2>dot:continue
        tx=_div_round(a[0]*right+c[0]*left,left+right);ty=_div_round(a[1]*right+c[1]*left,left+right)
        dx=_div_round((tx-b[0])*strength*35,10000);dy=_div_round((ty-b[1])*strength*35,10000)
        budget=min(384,min(left,right)//10);size=abs(dx)+abs(dy)
        if size>budget:dx=_div_round(dx*budget,size);dy=_div_round(dy*budget,size)
        if abs(dx)+abs(dy)>budget or not (dx or dy):continue
        x,y=b[0]+dx,b[1]+dy;p=[x/INK_SCALE,y/INK_SCALE]
        if (any(v<lo[j] or v>hi[j] for j,v in enumerate(project(p))) or
            any(v<min(points[i-1][j],points[i][j],points[i+1][j]) or v>max(points[i-1][j],points[i][j],points[i+1][j]) for j,v in enumerate(p))):continue
        moves.append([i,x,y])
    return moves


def apply_ink_moves(points,moves):
    result=[list(p) for p in points];last=0
    for i,x,y in moves:
        if type(i) is not int or not last<i<len(result)-1 or type(x) is not int or type(y) is not int:_invalid()
        result[i][0]=x/INK_SCALE;result[i][1]=y/INK_SCALE;last=i
    return result
