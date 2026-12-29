/** Display only: exact real-root identity remains the checked polynomial and
 * rational open isolation interval. This never solves or certifies a root. */
const ROOT=/^RootOf\(([^;]+); (-?[0-9]+(?:\.[0-9]+)?) < ([A-Za-z][A-Za-z0-9_]{0,15}) < (-?[0-9]+(?:\.[0-9]+)?)\)$/
export function algebraicRootDisplay(value:string):{approximate:string;exact:string}|null {
  if(value.length>512)return null
  const match=ROOT.exec(value)
  if(!match)return null
  const [,polynomial,lower,variable,upper]=match
  const a=Number(lower),b=Number(upper),mid=a+(b-a)/2
  if(!Number.isFinite(mid)||a>b)return null
  return {approximate:'≈ '+String(Number(mid.toPrecision(12))),exact:'Unique root of '+polynomial+' = 0 in '+lower+' < '+variable+' < '+upper}
}
