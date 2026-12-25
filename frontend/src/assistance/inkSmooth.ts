/** Conservative S10 local path proposal. Work in the existing stroke-local
 * coordinate frame with fixed 1/256-unit arithmetic, without dropping,
 * inserting or joining samples. Server independently recomputes these moves.
 * Only small interior deviations are eligible; preserve support hull, turns,
 * endpoints, fine marks, pressure transitions and disjoint gaps. */
export const INK_SCALE=256
export const INK_MAX_STROKE_POINTS=10_000
export const INK_MAX_TOTAL_POINTS=16_384
export const INK_MAX_STROKES=32
export type InkPoint=readonly number[]
export type InkMove=[index:number,x:number,y:number]
type QPoint=[number,number]
const invalid=():never=>{throw new Error('This stroke is outside the safe smoothing limits.')}
const finite=(v:number)=>Number.isFinite(v)&&Math.abs(v)<=1_000_000
const divRound=(n:number,d:number)=>Math.floor((2*n+d)/(2*d))
const key=([x,y]:QPoint)=>x+':'+y
const cross=(a:QPoint,b:QPoint,c:QPoint)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
function hull(points:QPoint[]):Set<string>{
  const unique=[...new Map(points.map(p=>[key(p),p])).values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1])
  const chain=(rows:QPoint[])=>{const result:QPoint[]=[];for(const p of rows){while(result.length>=2&&cross(result[result.length-2],result[result.length-1],p)<=0)result.pop();result.push(p)}return result}
  return new Set([...chain(unique),...chain(unique.slice().reverse())].map(key))
}
function extrema(points:readonly InkPoint[],angle:number){
  const c=Math.cos(angle),s=Math.sin(angle),project=(p:InkPoint)=>[p[0],p[1],p[0]*c-p[1]*s,p[0]*s+p[1]*c]
  const lo=[Infinity,Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity,-Infinity]
  for(const p of points)project(p).forEach((v,i)=>{lo[i]=Math.min(lo[i],v);hi[i]=Math.max(hi[i],v)})
  return {lo,hi,project}
}
export function smoothMoves(points:readonly InkPoint[],pressures:readonly number[],angle:number,strength:number):InkMove[]{
  if(!Number.isInteger(strength)||strength<0||strength>100||!finite(angle)||points.length<1||points.length>INK_MAX_STROKE_POINTS||
    points.some(p=>p.length<2||p.length>3||p.some(v=>!finite(v)))||
    pressures.length!==0&&pressures.length!==points.length||pressures.some(v=>!Number.isFinite(v)||v<0||v>1))invalid()
  const {lo,hi,project}=extrema(points,angle),w=hi[0]-lo[0],h=hi[1]-lo[1]
  if(w>8192||h>8192)invalid()
  // Fine notation, decimal points, minus/fraction bars, tiny exponents and
  // sparse paths are deliberately unchanged. One stroke never joins another.
  if(!strength||points.length<5||Math.max(w,h)<24||Math.min(w,h)<=2)return []
  const fixed:QPoint[]=points.map(p=>[Math.floor(p[0]*INK_SCALE+.5),Math.floor(p[1]*INK_SCALE+.5)])
  const protectedHull=hull(fixed),moves:InkMove[]=[]
  for(let i=1;i<fixed.length-1;i++){
    const a=fixed[i-1],b=fixed[i],c=fixed[i+1]
    if(protectedHull.has(key(b))||project(points[i]).some((v,j)=>v-lo[j]<=1e-7||hi[j]-v<=1e-7))continue
    if(pressures.length&&(Math.abs(pressures[i]-pressures[i-1])>=.12||Math.abs(pressures[i]-pressures[i+1])>=.12))continue
    const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-b[0],vy=c[1]-b[1]
    const left=Math.abs(ux)+Math.abs(uy),right=Math.abs(vx)+Math.abs(vy),dot=ux*vx+uy*vy
    // Protect duplicate/subpixel samples, wide discontinuities and turns
    // greater than ~26.6 degrees (or reversal). No segment simplification.
    if(Math.min(left,right)<128||Math.max(left,right)>8192||dot<=0||Math.abs(ux*vy-uy*vx)*2>dot)continue
    const tx=divRound(a[0]*right+c[0]*left,left+right),ty=divRound(a[1]*right+c[1]*left,left+right)
    let dx=divRound((tx-b[0])*strength*35,10000),dy=divRound((ty-b[1])*strength*35,10000)
    const budget=Math.min(384,Math.floor(Math.min(left,right)/10)),size=Math.abs(dx)+Math.abs(dy)
    if(size>budget){dx=divRound(dx*budget,size);dy=divRound(dy*budget,size)}
    if(Math.abs(dx)+Math.abs(dy)>budget||!dx&&!dy)continue
    const x=b[0]+dx,y=b[1]+dy,p=[x/INK_SCALE,y/INK_SCALE]
    // Quantization never extends original local/rotated support bounds or
    // a local neighboring segment's coordinate extent.
    if(project(p).some((v,j)=>v<lo[j]||v>hi[j])||
      p.some((v,j)=>v<Math.min(points[i-1][j],points[i][j],points[i+1][j])||v>Math.max(points[i-1][j],points[i][j],points[i+1][j])))continue
    moves.push([i,x,y])
  }
  return moves
}
export function applyInkMoves(points:readonly InkPoint[],moves:readonly InkMove[]):number[][]{
  const result=points.map(p=>[...p]);let last=0
  for(const [i,x,y] of moves){
    if(!Number.isSafeInteger(i)||i<=last||i>=result.length-1||!Number.isSafeInteger(x)||!Number.isSafeInteger(y))invalid()
    result[i][0]=x/INK_SCALE;result[i][1]=y/INK_SCALE;last=i
  }
  return result
}
