/** A conservative independent guard for untrusted literal visual readings.
 * No evaluation, guessed scripts, concatenation or normalized number values.
 * Keep behaviour in parity with the stdlib visual_notation.py plain codec. */
export function validPlainVisualNotation(raw:string):boolean{
  if(typeof raw!=='string'||!raw.length||raw.length>1000||/[\n\r\0]/.test(raw))return false
  const text=raw.trim().replace(/−/g,'-').replace(/×/g,'*').replace(/÷/g,'/').replace(/≤/g,'<=').replace(/≥/g,'>=')
  const functions=new Set(['sin','cos','tan','asin','acos','atan','log','ln','exp','abs','sqrt','floor','ceil'])
  let i=0,nodes=0
  const fail=():never=>{throw new Error('Unsupported visual notation')}
  const peek=()=>{while(text[i]===' '||text[i]==='\t')i++;return text[i]??''}
  const num=()=>/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)/.exec(text.slice(i))?.[0]
  const word=()=>/^[A-Za-z]+/.exec(text.slice(i))?.[0]
  type Kind='number'|'symbol'|'constant'|'indexed'|'group'|'function'|'power'
  type Atom={kind:Kind;boundary:boolean;length:number;value?:string}
  const group=(depth:number)=>{if(peek()!=='(')return fail();i++;return sequence(depth+1,')')}
  function primary(depth:number):Atom{
    if(depth>12||++nodes>512)return fail()
    let kind:Kind='symbol',boundary=false,length=0,value:string|undefined
    if(peek()==='('){length=group(depth)+2;kind='group';boundary=true}
    else{
      const n=num(),w=n?undefined:word()
      if(n){i+=n.length;kind='number';length=n.length}
      else if(w){i+=w.length;length=w.length;value=w
        if(functions.has(w)){length+=group(depth)+2;kind='function';boundary=true}
        else if(w==='pi'||w==='e')kind='constant'
        else if(w.length!==1)return fail()
      }else return fail()
    }
    if(peek()==='_'){
      if(kind!=='symbol'||length!==1)return fail();i++;peek()
      const index=/^[A-Za-z0-9]{1,8}/.exec(text.slice(i))?.[0];if(!index)return fail();i+=index.length
      if(/[A-Za-z0-9_.]/.test(text[i]??'')||/[A-Za-z]/.test(index)&&/[0-9]/.test(index))return fail()
      length+=index.length+1;kind='indexed';boundary=false
    }
    if(peek()==='^'){
      i++;let exponent=0
      if(peek()==='('){exponent=group(depth);boundary=true}
      else{boundary=false;if(peek()==='+'||peek()==='-'){i++;peek();exponent++}
        const n=num(),w=n?undefined:word(),v=n??w;if(!v||w&&w.length!==1)return fail();i+=v.length;exponent+=v.length}
      length+=exponent+3;kind='power'
    }
    if(peek()==='^'||peek()==='_')return fail()
    return {kind,boundary,length,value}
  }
  function sequence(depth=0,end=''):number{
    if(depth>12)return fail()
    let length=0,previous:Atom|null=null,expect=true,relation=false,signed=false
    while(peek()){
      if(++nodes>512)return fail()
      const c=peek()
      if(end&&c===end){if(expect)return fail();i++;return length}
      if('+-*/=<>'.includes(c)){
        let op=c;i++;if((op==='<'||op==='>')&&text[i]==='='){op+='=';i++}
        if(expect){if(!['+','-'].includes(op)||signed)return fail();signed=true;length++;continue}
        if(['=','<','>','<=','>='].includes(op)){if(depth||relation)return fail();relation=true}
        length+=op.length;expect=true;signed=false;previous=null;continue
      }
      const atom=primary(depth)
      if(!expect&&previous){
        if(atom.kind==='number'||previous.kind==='power'&&!previous.boundary)return fail()
        if(previous.kind==='number'&&atom.kind==='symbol'&&['m','s','g','h','l','L','K','A'].includes(atom.value??''))return fail()
        const name=(a:Atom)=>['symbol','indexed','constant'].includes(a.kind)
        if(name(previous)&&name(atom)&&!previous.boundary&&!atom.boundary)return fail()
        length++
      }
      length+=atom.length;expect=false;signed=false;previous=atom
    }
    if(end||expect||!length)return fail();return length
  }
  try{return sequence()<=512}catch{return false}
}
