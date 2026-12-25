export interface DiffToken {text:string;changed:boolean}
const tokens=(text:string)=>text.match(/\p{L}[\p{L}\p{N}_]*|[0-9]+(?:\.[0-9]+)?|\s+|./gu)??[]
/** Preserve exact original text and highlight token changes. Bound the LCS
 * table; huge expressions use a conservative changed-span rather than a
 * potentially expensive edit-distance matrix. */
export function diffReading(original:string,edited:string):{original:DiffToken[];edited:DiffToken[]} {
  const a=tokens(original),b=tokens(edited),old=a.map(text=>({text,changed:true})),next=b.map(text=>({text,changed:true}))
  let start=0,endA=a.length,endB=b.length
  while(start<endA&&start<endB&&a[start]===b[start]){old[start].changed=false;next[start].changed=false;start++}
  while(endA>start&&endB>start&&a[endA-1]===b[endB-1]){old[--endA].changed=false;next[--endB].changed=false}
  const n=endA-start,m=endB-start
  if(n<=512&&m<=512){
    const cols=m+1,dp=new Uint16Array((n+1)*cols)
    for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i*cols+j]=a[start+i]===b[start+j]?1+dp[(i+1)*cols+j+1]:Math.max(dp[(i+1)*cols+j],dp[i*cols+j+1])
    for(let i=0,j=0;i<n&&j<m;){
      if(a[start+i]===b[start+j]){old[start+i++].changed=false;next[start+j++].changed=false}
      else if(dp[(i+1)*cols+j]>=dp[i*cols+j+1])i++
      else j++
    }
  }
  return {original:old,edited:next}
}
