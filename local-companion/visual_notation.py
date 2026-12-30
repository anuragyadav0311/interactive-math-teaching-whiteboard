"""Bounded structural reading of an untrusted single visual math transcription.

Pure presentation codec, not recognition or proof. This stdlib-only file has
an exact standalone companion copy. A literal's spelling is retained; no
numeric evaluation, whitespace concatenation, TeX execution or guessed scripts.
"""
from __future__ import annotations
import re

_NUM = re.compile(r'(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)')
_WORD = re.compile(r'[A-Za-z]+')
_FUNC = frozenset(('sin','cos','tan','asin','acos','atan','log','ln','exp','abs','sqrt','floor','ceil'))
_OPS = {'cdot':'*','times':'*','div':'/','le':'<=','leq':'<=','ge':'>=','geq':'>='}
_SUPER = re.compile(r'[⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+')
_TRANS = str.maketrans('⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹','+-0123456789')


def _reject():
    raise ValueError('Unsupported or ambiguous visual mathematical notation.')


class _Reading:
    def __init__(self, raw, latex):
        if type(raw) is not str or not 0<len(raw)<=1000 or any(c in raw for c in '\n\r\x00'):
            _reject()
        self.raw=raw.strip().translate(str.maketrans({'−':'-','×':'*','÷':'/','≤':'<=','≥':'>='}))
        if latex:
            self.raw=_SUPER.sub(lambda m:'^{'+m[0].translate(_TRANS)+'}',self.raw)
        self.latex=latex;self.i=0;self.nodes=0

    def space(self):
        while self.i<len(self.raw) and self.raw[self.i] in ' \t':self.i+=1

    def peek(self):
        self.space();return self.raw[self.i:self.i+1]

    def command(self):
        if not self.latex:_reject()
        m=re.match(r'\\([A-Za-z]+)',self.raw[self.i:])
        if m is None:_reject()
        self.i+=len(m[0]);return m[1]

    def group(self,depth,start='{',end='}'):
        if self.peek()!=start:_reject()
        self.i+=1
        return self.sequence(depth+1,end)

    def script(self,depth, index=False):
        c=self.peek()
        if index:
            if self.latex and c=='{':
                self.i+=1;self.space();m=re.match(r'[A-Za-z0-9]{1,8}',self.raw[self.i:])
                if not m:_reject()
                value=m[0];self.i+=len(value)
                if self.peek()!='}':_reject()
                self.i+=1
                return value,True
            m=re.match(r'[A-Za-z0-9]{1,8}',self.raw[self.i:])
            if not m:_reject()
            value=m[0];self.i+=len(value)
            if self.latex and len(value)!=1 or self.i<len(self.raw) and re.match(r'[A-Za-z0-9_.]',self.raw[self.i]):_reject()
            if not self.latex and any(c.isdigit() for c in value) and any(c.isalpha() for c in value):_reject()
            return value,False
        if c=='{':
            if not self.latex:_reject()
            return self.group(depth),True
        if c=='(' and not self.latex:
            return self.group(depth,'(',')'),True
        sign=''
        if not self.latex and c in ('+','-'):
            sign=c;self.i+=1;self.space()
        m=_NUM.match(self.raw,self.i) or _WORD.match(self.raw,self.i)
        if not m:_reject()
        value=m[0];self.i=m.end()
        if self.latex and len(value)!=1 or value.isalpha() and len(value)!=1:_reject()
        return sign+value,False

    def primary(self,depth):
        self.nodes+=1
        if depth>12 or self.nodes>512:_reject()
        c=self.peek();kind='symbol';boundary=False
        if c=='\\':
            cmd=self.command();boundary=True
            if cmd=='frac':
                a=self.group(depth);b=self.group(depth);value='(('+a+')/('+b+'))';kind='fraction'
            elif cmd=='sqrt':value='sqrt('+self.group(depth)+')';kind='function'
            elif cmd=='pi':value='pi';kind='constant'
            elif cmd=='left':
                if self.peek()!='(':_reject()
                self.i+=1;value='('+self.sequence(depth+1,'right')+')';kind='group'
            elif cmd in _FUNC:
                c=self.peek()
                if c not in ('{','('):_reject()
                v=self.group(depth,c,'}' if c=='{' else ')');value=cmd+'('+v+')';kind='function'
            else:_reject()
        elif c=='(':
            value='('+self.group(depth,'(',')')+')';kind='group';boundary=True
        elif c=='{' and self.latex:
            value='('+self.group(depth)+')';kind='invisible_group';boundary=False
        else:
            m=_NUM.match(self.raw,self.i)
            if m:
                self.i=m.end();value=m[0];kind='number'
            else:
                m=_WORD.match(self.raw,self.i)
                if not m:_reject()
                self.i=m.end();value=m[0]
                if value in _FUNC:
                    if self.peek()!='(':_reject()
                    value+='('+self.group(depth,'(',')')+')';kind='function';boundary=True
                elif value in ('pi','e'):kind='constant'
                elif len(value)!=1:_reject()
        if self.peek()=='_':
            if kind!='symbol' or len(value)!=1:_reject()
            self.i+=1;v,braced=self.script(depth,True);value+='_'+v;kind='indexed';boundary=braced
        if self.peek()=='^':
            self.i+=1;v,braced=self.script(depth);value+='^('+v+')';kind='power';boundary=braced
        if self.peek() in ('^','_'):_reject()
        return value,kind,boundary

    def sequence(self,depth=0,end=''):
        if depth>12:_reject()
        out=[];previous=None;expect=True;relation=False;sign=False
        while self.peek():
            self.nodes+=1
            if self.nodes>512:_reject()
            c=self.peek()
            if end and (c==end or end=='right' and self.raw.startswith('\\right',self.i)):
                if expect:_reject()
                if end=='right':
                    if self.command()!='right' or self.peek()!=')':_reject()
                self.i+=1;return ''.join(out)
            # A command operator must not be mistaken for an operand. Consume
            # only the exact known command, never a prefix of arbitrary TeX.
            cmd=re.match(r'\\([A-Za-z]+)',self.raw[self.i:]) if c=='\\' and self.latex else None
            op=_OPS.get(cmd[1]) if cmd else None
            if op:self.i+=len(cmd[0])
            elif c in '+-*/=<>':
                op=c;self.i+=1
                if c in '<>' and self.raw[self.i:self.i+1]=='=':op+='=';self.i+=1
            if op:
                if expect:
                    if op not in ('+','-') or sign:_reject()
                    sign=True;out.append(op);continue
                if op in ('=','<','>','<=','>='):
                    if depth or relation:_reject()
                    relation=True
                out.append(op);expect=True;sign=False;previous=None;continue
            value,kind,boundary=self.primary(depth)
            if not expect:
                prev,prev_boundary=previous
                # Bare numerals after a symbol, script, radical, or parenthesis
                # are never multiplied by inference; neither is a mixed number.
                if kind in ('number','invisible_group') or prev=='invisible_group' or prev=='number' and kind=='fraction' or prev=='power' and not prev_boundary:_reject()
                if prev=='number' and kind=='symbol' and value in ('m','s','g','h','l','L','K','A'):_reject()
                # Two names in a row (xy, pi x in plain literal text) need an
                # explicit product. TeX command/index/group boundaries establish
                # those separate atoms; a number coefficient is also explicit.
                if prev in ('symbol','indexed','constant') and kind in ('symbol','indexed','constant') and not (prev_boundary or boundary):_reject()
                out.append('*')
            out.append(value);expect=False;sign=False;previous=(kind,boundary)
        if end or expect or not out:_reject()
        return ''.join(out)


def normalize_visual_notation(raw, *, latex=False):
    """Return an explicit equivalent presentation, or reject without guessing."""
    parser=_Reading(raw,latex);value=parser.sequence()
    if len(value)>512:_reject()
    return value


def valid_plain_visual_notation(raw):
    """A generic reader may retain its literal text, never certify meaning."""
    try:normalize_visual_notation(raw);return True
    except (ValueError,TypeError,RecursionError):return False
