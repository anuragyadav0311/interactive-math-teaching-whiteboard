"""P13 specialist handwritten input and native codec research boundary.

No network route, connector, auth key, actual OCR or model is configured. A
future P11-admitted specialist gateway must receive an exact authorized
source lease and settle vendor-specific costs separately. Pure request/reply
codecs here are exercised only with synthetic data and trusted fixtures.
"""
from __future__ import annotations
from dataclasses import dataclass
import base64,hashlib,hmac,json,math,re,time
from app.assistance.access import AccessIdentity
from app.assistance.ink_source import validate_tidy_rows,ink_source_digest
from app.assistance.ink_smooth import INK_MAX_STROKES,INK_MAX_STROKE_POINTS,INK_MAX_TOTAL_POINTS
from app.assistance.hosted_visual import validate_crop
from app.assistance.contracts import _pairs,_nonfinite

class HandwritingRejected(Exception):
    def __init__(self):super().__init__('Handwriting source or specialist reply cannot be verified. Review manually.')

def _hash(data):return hashlib.sha256(data).hexdigest()
def _wire(data):return json.dumps(data,separators=(',',':'),ensure_ascii=True).encode()
def _finite(v):return type(v) in (int,float) and math.isfinite(v) and abs(v)<=1_000_000

def normalize_strokes(rows):
    try:
        if not 1<=len(rows)<=INK_MAX_STROKES:raise ValueError()
        world=[];total=0
        for r in rows:
            if not all(_finite(r[k]) for k in ('x','y','width','height','angle')) or r['width']<0 or r['height']<0 or not 1<=len(r['points'])<=INK_MAX_STROKE_POINTS:raise ValueError()
            total+=len(r['points']);cx=r['width']/2;cy=r['height']/2;c=math.cos(r['angle']);s=math.sin(r['angle']);points=[]
            if total>INK_MAX_TOTAL_POINTS:raise ValueError()
            for p in r['points']:
                if not 2<=len(p)<=3 or not all(_finite(v) for v in p):raise ValueError()
                dx=p[0]-cx;dy=p[1]-cy;x=r['x']+cx+dx*c-dy*s;y=r['y']+cy+dx*s+dy*c
                if not math.isfinite(x) or not math.isfinite(y) or max(abs(x),abs(y))>3_000_000:raise ValueError()
                points.append((x,y))
            world.append(points)
        flat=[p for row in world for p in row];mx=min(p[0] for p in flat);my=min(p[1] for p in flat);extent=max(max(p[0] for p in flat)-mx,max(p[1] for p in flat)-my)
        if not .001<=extent<=2_100_000:raise ValueError()
        norm=lambda v,m:max(0,min(1024,math.floor((v-m)*1024/extent+.5)))
        return {'schema_version':1,'coordinate_space':'aspect-fit-1024','order':'scene_order','strokes':[[[norm(x,mx),norm(y,my)] for x,y in stroke] for stroke in world]}
    except Exception:raise HandwritingRejected() from None

def packet_digest(packet):return _hash(_wire(packet))

def _selected(scene,refs):
    try:
        if type(refs) is not list or any(type(r) is not dict or set(r)!={'object_id','object_version','object_version_nonce','source_digest'} for r in refs):raise ValueError()
        rows=validate_tidy_rows(scene,[r['object_id'] for r in refs]);by_id={r['object_id']:r for r in refs}
        ordered=[]
        for row in rows:
            ref=by_id[row['id']]
            if type(ref['object_version']) is not int or type(ref['object_version_nonce']) is not int or row['version']!=ref['object_version'] or row['versionNonce']!=ref['object_version_nonce'] or not hmac.compare_digest(ink_source_digest(row),ref['source_digest']):raise ValueError()
            ordered.append(ref)
        return rows,ordered
    except Exception:raise HandwritingRejected() from None

def selection_receipt(scene,refs):
    rows,ordered=_selected(scene,refs)
    return {'schema_version':1,'source_kind':'selected_ink','source_digest':_hash(_wire([[r['object_id'],r['object_version'],r['object_version_nonce'],r['source_digest']] for r in ordered])),'stroke_digest':packet_digest(normalize_strokes(rows))}

def _crop_digest(encoded):
    try:validate_crop(encoded);return _hash(base64.b64decode(encoded,validate=True))
    except Exception:raise HandwritingRejected() from None

def _pin(v,n):return type(v) is str and re.fullmatch(r'[a-f0-9]{'+str(n)+r'}',v) is not None

@dataclass
class HandwritingLease:
    """Short-lived exact one-shot private receipt, no persisted raw material."""
    authority:AccessIdentity
    tab:str
    request:str
    profile_revision:str
    protocol:str
    specialist_version:str
    source_digest:str
    stroke_digest:str|None
    expires_at:float
    dispatched:bool=False
    consumed:bool=False

    @classmethod
    def _new(cls,authority,tab,request,profile_revision,protocol,version,digest,stroke_digest,consent,now):
        if not isinstance(authority,AccessIdentity) or not _pin(tab,64) or not _pin(request,32) or not _pin(profile_revision,32) or type(version) is not str or not re.fullmatch(r'[A-Za-z0-9_.@/-]{1,96}',version) or consent is not True or not _pin(digest,64) or stroke_digest is not None and not _pin(stroke_digest,64):raise HandwritingRejected()
        return cls(authority,tab,request,profile_revision,protocol,version,digest,stroke_digest,(time.monotonic() if now is None else now)+300)

    @classmethod
    def strokes(cls,authority,tab,request,profile_revision,protocol,version,scene,refs,receipt,consent,*,now=None):
        if protocol not in ('mathpix-strokes-v1','myscript-strokes-v1') or receipt!=selection_receipt(scene,refs):raise HandwritingRejected()
        return cls._new(authority,tab,request,profile_revision,protocol,version,receipt['source_digest'],receipt['stroke_digest'],consent,now)

    @classmethod
    def crop(cls,authority,tab,request,profile_revision,version,encoded,digest,consent,*,now=None):
        if digest!=_crop_digest(encoded):raise HandwritingRejected()
        return cls._new(authority,tab,request,profile_revision,'mathpix-image-v1',version,digest,None,consent,now)

    def cancel(self):
        self.consumed=True

    def _scope(self,authority,tab,request,revision,now):
        if self.consumed or self.authority!=authority or self.tab!=tab or self.request!=request or self.profile_revision!=revision or (time.monotonic() if now is None else now)>=self.expires_at:raise HandwritingRejected()

    def source(self,authority,tab,request,revision,source,refs,now):
        self._scope(authority,tab,request,revision,now)
        if self.protocol=='mathpix-image-v1':
            if refs is not None or not hmac.compare_digest(self.source_digest,_crop_digest(source)):raise HandwritingRejected()
            return source
        r=selection_receipt(source,refs)
        if not hmac.compare_digest(self.source_digest,r['source_digest']) or not hmac.compare_digest(self.stroke_digest,r['stroke_digest']):raise HandwritingRejected()
        rows,_=_selected(source,refs);return normalize_strokes(rows)


def _mathpix_options():return {'formats':['text','latex_styled'],'metadata':{'improve_mathpix':False}}

def prepare_specialist_strokes(lease,authority,tab,request,revision,scene,refs,*,now=None,scale_mm=None):
    if lease.dispatched or lease.protocol not in ('mathpix-strokes-v1','myscript-strokes-v1'):raise HandwritingRejected()
    packet=lease.source(authority,tab,request,revision,scene,refs,now);rows=packet['strokes'];x=[[p[0] for p in row] for row in rows];y=[[p[1] for p in row] for row in rows]
    if lease.protocol=='mathpix-strokes-v1':
        if scale_mm is not None:raise HandwritingRejected()
        payload={'strokes':{'strokes':{'x':x,'y':y}},**_mathpix_options()}
    else:
        # Vendor requires a physical mm-per-unit scale. No calibration of a
        # real board is inferred; fixture caller must explicitly supply it.
        if type(scale_mm) not in (int,float) or not math.isfinite(scale_mm) or not 0<scale_mm<=10:raise HandwritingRejected()
        payload={'scaleX':scale_mm,'scaleY':scale_mm,'contentType':'Math','strokes':[{'x':a,'y':b} for a,b in zip(x,y)]}
    if len(_wire(payload))>512*1024:raise HandwritingRejected()
    lease.dispatched=True;return payload

def prepare_mathpix_crop(lease,authority,tab,request,revision,encoded,*,now=None):
    if lease.dispatched or lease.protocol!='mathpix-image-v1':raise HandwritingRejected()
    crop=lease.source(authority,tab,request,revision,encoded,None,now);lease.dispatched=True
    return {'src':'data:image/png;base64,'+crop,**_mathpix_options()}


# Deliberately small non-evaluating OCR presentation parser: exact grouping,
# indices and powers; unsupported structures are refused, never flattened.
def normalize_ocr_latex(raw):
    if type(raw) is not str or not 0<len(raw)<=1000 or any(c in raw for c in ('\n','\r','\x00')):raise HandwritingRejected()
    from app.assistance.semantic_protocol import ambiguous_math_span
    # Complete integer superscript runs have always been grouped as one
    # exponent here; do not guess across adjacent baseline digits or carets.
    if ambiguous_math_span(raw,allow_integer_run=True):raise HandwritingRejected()
    raw=raw.strip().replace('−','-').replace('×','*').replace('÷','/').replace('≤','<=').replace('≥','>=')
    raw=re.sub(r'([⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)',lambda m:'^{'+m.group(1).translate(str.maketrans('⁻⁰¹²³⁴⁵⁶⁷⁸⁹','-0123456789'))+'}',raw)
    i=0;nodes=0
    def spaces():
        nonlocal i
        while i<len(raw) and raw[i] in ' \t':i+=1
    def atom(depth,subscript=False):
        nonlocal i
        spaces()
        if i>=len(raw):raise HandwritingRejected()
        if raw[i]=='{':
            i+=1;v=sequence('}',depth+1)
            if not v:raise HandwritingRejected()
            return v
        c=raw[i];i+=1
        if not re.fullmatch(r'[A-Za-z0-9]',c):raise HandwritingRejected()
        return c
    def sequence(end,depth):
        nonlocal i,nodes
        if depth>12:raise HandwritingRejected()
        out=''
        while i<len(raw):
            nodes+=1
            if nodes>512:raise HandwritingRejected()
            c=raw[i]
            if end and c==end:i+=1;return out
            if c in ' \t':
                spaces();following=raw[i] if i<len(raw) else ''
                if out and following and re.fullmatch(r'[0-9.]',out[-1]) and re.fullmatch(r'[0-9.]',following):raise HandwritingRejected()
                if out and following and re.fullmatch(r'[A-Za-z0-9_)]',out[-1]) and re.fullmatch(r'[A-Za-z0-9_(]',following):out+=' '
                continue
            if c=='\\':
                m=re.match(r'\\([A-Za-z]+)',raw[i:])
                if not m:raise HandwritingRejected()
                cmd=m[1];i+=len(m[0]);spaces()
                if cmd=='frac':out+='(('+atom(depth)+')/('+atom(depth)+'))'
                elif cmd=='sqrt':
                    if i>=len(raw) or raw[i]=='[':raise HandwritingRejected()
                    if raw[i]!='{':raise HandwritingRejected()
                    if out and re.fullmatch(r'[A-Za-z0-9_)]',out[-1]):out+=' '
                    out+='sqrt('+atom(depth)+')'
                elif cmd in ('cdot','times','div','le','leq','ge','geq'):out+=dict(cdot='*',times='*',div='/',le='<=',leq='<=',ge='>=',geq='>=')[cmd]
                elif cmd=='left':
                    if i>=len(raw) or raw[i]!='(':raise HandwritingRejected()
                    i+=1;out+='('+sequence('right',depth+1)+')'
                elif cmd=='right':
                    if end!='right' or i>=len(raw) or raw[i]!=')':raise HandwritingRejected()
                    i+=1;return out
                elif cmd=='pi':
                    if out and re.fullmatch(r'[A-Za-z0-9_)]',out[-1]):out+=' '
                    out+='pi'
                elif cmd in ('sin','cos','tan','log','ln','exp','abs'):
                    if i>=len(raw) or raw[i] not in ('{','('):raise HandwritingRejected()
                    if raw[i]=='{':v=atom(depth)
                    else:i+=1;v=sequence(')',depth+1)
                    if out and re.fullmatch(r'[A-Za-z0-9_)]',out[-1]):out+=' '
                    out+=cmd+'('+v+')'
                else:raise HandwritingRejected()
            elif c=='(':
                i+=1;out+='('+sequence(')',depth+1)+')'
            elif c in '^_':
                if not out or not re.fullmatch(r'[A-Za-z0-9_)]',out[-1]):raise HandwritingRejected()
                i+=1;spaces();braced=i<len(raw) and raw[i]=='{';v=atom(depth)
                if not braced and i<len(raw) and re.fullmatch(r'[A-Za-z0-9_.]',raw[i]):raise HandwritingRejected()
                if c=='_':
                    if not re.search(r'(?<![A-Za-z0-9_])[A-Za-z]$',out) or not re.fullmatch(r'[A-Za-z0-9]{1,8}',v):raise HandwritingRejected()
                    out+='_'+v
                else:out+='^('+v+')'
            elif c=='{':i+=1;out+='('+sequence('}',depth+1)+')'
            elif c in ')},[]' or not re.fullmatch(r'[A-Za-z0-9.+=*/<>-]',c):raise HandwritingRejected()
            else:out+=c;i+=1
        if end:raise HandwritingRejected()
        return out
    value=sequence('',0)
    if not value or len(value)>512 or re.search(r'\d(?:\.\d*){2,}',value) or len(re.findall(r'<=|>=|=|<|>',value))>1 or value[0] in '<>=' or value[-1] in '<>=':raise HandwritingRejected()
    # Consecutive unseparated numeric tokens or unsafe markup are not
    # silently repaired. A teacher can preserve/resolve them manually.
    return value


def _manual(reason='Read one complete expression manually; the specialist result is unsupported.'):
    return {'schemaVersion':1,'disposition':'manual_required','notation':'','uncertain':[],'clarification':[reason]}

def _review(notation):
    # These are conservative review prompts, not vendor-reported probabilities.
    # Exact character ranges refer to the normalized plain draft only.
    uncertain=[]
    rules=[(r'(?<![A-Za-z0-9_])(?:y|Y)(?![A-Za-z0-9_])',lambda m:['y','Y']),(r'(?<![A-Za-z0-9_])(?:1|l)(?![A-Za-z0-9_])',lambda m:['1','l']),(r'(?<![A-Za-z0-9_])(?:0|O)(?![A-Za-z0-9_])',lambda m:['0','O']),(r'<=|>=|<|>',lambda m:[m[0][0],m[0][0]+'='])]
    spans=[]
    for pattern,candidates in rules:
        for m in re.finditer(pattern,notation):spans.append((m.start(),m.end(),candidates(m)))
    end=0
    for a,b,c in sorted(spans):
        if a>=end and len(uncertain)<32:uncertain.append({'start':a,'end':b,'alternatives':c});end=b
    hints=['Review the original against every symbol. Check variable case, 1/l, 0/O, decimal separators and units.']
    if '-' in notation or '/' in notation:hints.append('Check minus signs, fraction bars and grouping against the original.')
    if '^' in notation or 'sqrt(' in notation:hints.append('Confirm multiplication versus powers, exponent signs and radical extent.')
    if '<' in notation or '>' in notation:hints.append('Verify each strict or inclusive inequality; choose its domain manually before checking.')
    return {'schemaVersion':1,'disposition':'review_required','notation':notation,'uncertain':uncertain,'clarification':hints}


def _mathpix_reply(raw,version):
    data=json.loads(raw.decode('utf-8'),object_pairs_hook=_pairs,parse_constant=_nonfinite)
    if type(data) is not dict or data.get('version')!=version or data.get('error') or data.get('error_info'):return _manual()
    if any(type(data.get(k)) not in (int,float) or not .8<=data[k]<=1 for k in ('confidence','confidence_rate')):return _manual('The proposed reading has missing or low confidence; compare the original and enter it manually.')
    text=data.get('text');latex=data.get('latex_styled')
    if type(text) is not str or not text.strip():return _manual('Blank or unclear writing. Select one complete problem again.')
    if latex is not None:
        # One and only one explicit math block; never trust a LaTeX field if
        # another line, diagram, text or second expression was also returned.
        m=re.fullmatch(r'\s*\\\((.*?)\\\)\s*|\s*\\\[(.*?)\\\]\s*',text)
        if not m or type(latex) is not str:return _manual('Select one mathematical expression; multiple or mixed readings need manual review.')
        a=normalize_ocr_latex(latex);b=normalize_ocr_latex(m[1] if m[1] is not None else m[2]);return _review(a) if a==b else _manual('The two native math readings disagree; verify the original manually.')
    if len(text)<=512 and all(ord(c)>=32 for c in text) and not re.search(r'[\\<>`{}\[\]]|https?://',text):return _review(text.strip())
    return _manual('Unstructured, multiline or mixed text/diagram requires a manual selection.')


def accept_specialist_reply(lease,authority,tab,request,revision,source,refs,raw,*,now=None):
    if not lease.dispatched or lease.consumed:raise HandwritingRejected()
    try:
        lease.source(authority,tab,request,revision,source,refs,now)
        if type(raw) is not bytes or not 0<len(raw)<=64*1024:raise HandwritingRejected()
        try:
            if lease.protocol.startswith('mathpix'):return _mathpix_reply(raw,lease.specialist_version)
            return _review(normalize_ocr_latex(raw.decode('utf-8')))
        except Exception:return _manual('Unsupported structure or uncertain specialist reply. Compare the source and enter it manually.')
    except HandwritingRejected:
        # Exact stale source/authority errors must not become a usable proposal.
        raise
    finally:lease.consumed=True
