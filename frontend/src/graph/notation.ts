/** New entry only; legacy graph reads continue to use the original grammar.
 * Never let a compatibility fold independently "verify" the same wrong AST.
 * Offsets are into the untouched authored string (UTF-16 for the DOM).
 * Keep parity with backend/app/assistance/semantic_protocol.py. */
export const notationMessage='Write the full exponent as x^23. Use * for multiplication.'
export type NotationSpan={start:number;end:number}
export function ambiguousMathSpan(text:string,allowIntegerRun=false):NotationSpan|null {
  const scripts=/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾ⁿⁱ]+/gu
  for(const match of text.matchAll(scripts)){
    const start=match.index,end=start+match[0].length
    const before=text.slice(0,start).trimEnd(),after=text.slice(end),right=after.trimStart()
    let nested=/\^\s*[+\-−]?\s*[A-Za-z0-9_.]+$/.test(before)
    if(before.endsWith(')')){
      let depth=1,j=before.length-2
      for(;j>=0&&depth;j--){
        if(before[j]===')')depth++
        else if(before[j]==='(')depth--
      }
      if(!depth)nested=nested||/\^\s*(?:[A-Za-z]+)?$/.test(before.slice(0,j+1).trimEnd())
    }
    if(!before||before.endsWith('^')||nested||
      (!allowIntegerRun&&match[0]!=='²'&&match[0]!=='³')||
      (allowIntegerRun&&!/^[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/u.test(match[0]))||
      /^(?:[0-9^]|\.[0-9])/.test(right)||/^[A-Za-z_(]/.test(after))return {start,end}
  }
  for(let start=0;start<text.length;start++){
    if(text[start]==='π'&&(/[A-Za-z_π]/.test(text[start-1]??'')||/[A-Za-z0-9_π]/.test(text[start+1]??'')))return {start,end:start+1}
  }
  return null
}
