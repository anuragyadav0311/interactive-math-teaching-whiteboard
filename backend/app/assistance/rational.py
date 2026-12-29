"""Independent bounded rational-polynomial and quadratic-field oracle.

No SymPy import, numerical sampling, or string parsing. All coefficients
originate in the lossless S2 tree. Failure is explicit, never an approximate
zero or a silently reduced domain.
"""
from __future__ import annotations
from dataclasses import dataclass
from fractions import Fraction as F
from math import isqrt

from app.assistance.exact import MAX_POWER, MAX_RATIONAL_BITS

MAX_DEGREE=32
MAX_WORK=100_000
ZERO=(F(0),)
ONE=(F(1),)
X=(F(0),F(1))


class FamilyError(ValueError):
    def __init__(self, reason="unsupported_family"):
        super().__init__(reason)
        self.reason=reason


def bounded(n):
    if max(n.numerator.bit_length(),n.denominator.bit_length())>MAX_RATIONAL_BITS:
        raise FamilyError("resource_limit")
    return n


class Oracle:
    def __init__(self):self.work=0

    def charge(self,n):
        self.work+=n
        if self.work>MAX_WORK:raise FamilyError("resource_limit")

    @staticmethod
    def poly(values):
        out=[bounded(F(v)) for v in values]
        while len(out)>1 and not out[-1]:out.pop()
        if len(out)>MAX_DEGREE+1:raise FamilyError("resource_limit")
        return tuple(out) or ZERO

    def add(self,a,b):
        self.charge(max(len(a),len(b)))
        return self.poly((a[i] if i<len(a) else F(0))+(b[i] if i<len(b) else F(0)) for i in range(max(len(a),len(b))))

    def neg(self,a):
        self.charge(len(a));return self.poly(-v for v in a)

    def sub(self,a,b):return self.add(a,self.neg(b))

    def mul(self,a,b):
        if a==ZERO or b==ZERO:return ZERO
        if len(a)+len(b)-2>MAX_DEGREE:raise FamilyError("resource_limit")
        self.charge(len(a)*len(b))
        out=[F(0)]*(len(a)+len(b)-1)
        for i,u in enumerate(a):
            for j,v in enumerate(b):out[i+j]=bounded(out[i+j]+bounded(u*v))
        return self.poly(out)

    def scale(self,a,k):
        self.charge(len(a));return self.poly(v*k for v in a)

    def power(self,a,n):
        if n<0 or n>MAX_POWER:raise FamilyError("resource_limit")
        if a==ZERO:return ZERO if n else ONE
        if (len(a)-1)*n>MAX_DEGREE:raise FamilyError("resource_limit")
        out=ONE
        for _ in range(n):out=self.mul(out,a)
        return out

    def divmod(self,a,b):
        if b==ZERO:raise FamilyError("undefined")
        rem=a;quot=[F(0)]*max(1,len(a)-len(b)+1)
        while rem!=ZERO and len(rem)>=len(b):
            difference=len(rem)-len(b)
            factor=bounded(rem[-1]/b[-1])
            quot[difference]=factor
            new=self.sub(rem,(F(0),)*difference+self.scale(b,factor))
            if new!=ZERO and len(new)>=len(rem):raise FamilyError("conflicting_checks")
            rem=new
        return self.poly(quot),rem

    def divide_exact(self,a,b):
        out,r=self.divmod(a,b)
        if r!=ZERO:raise FamilyError("conflicting_checks")
        return out

    def monic(self,a):
        return self.scale(a,F(1)/a[-1]) if a!=ZERO else ZERO

    def gcd(self,a,b):
        while b!=ZERO:
            _,r=self.divmod(a,b)
            a,b=b,r
        return self.monic(a)

    def derivative(self,a):
        self.charge(len(a));return self.poly(i*c for i,c in enumerate(a) if i)

    def evaluate(self,a,root):
        self.charge(len(a));out=Surd(F(0))
        for coefficient in reversed(a):out=out*root+Surd(coefficient)
        return out

    def normalize_guards(self,guards):
        result=[]
        for guard in guards:
            if guard==ZERO:raise FamilyError("undefined")
            if len(guard)==1:continue
            normal=self.monic(guard)
            if normal not in result:result.append(normal)
        if len(result)>16:raise FamilyError("resource_limit")
        return tuple(result)

    def reduced(self,n,d,guards):
        if d==ZERO:raise FamilyError("undefined")
        g=self.gcd(n,d)
        a,b=self.divide_exact(n,g),self.divide_exact(d,g)
        scale=F(1)/b[-1];a,b=self.scale(a,scale),self.scale(b,scale)
        if self.mul(n,b)!=self.mul(a,d):raise FamilyError("conflicting_checks")
        return Form(a,b,self.normalize_guards(guards))

    def form(self,node,variable):
        kind=node[0]
        if kind=="num":return Form((node[1],),ONE,())
        if kind=="var":
            if node[1]!=variable:raise FamilyError("unsupported_family")
            return Form(X,ONE,())
        if kind=="neg":
            a=self.form(node[1],variable);return Form(self.neg(a.n),a.d,a.guards)
        if kind!="bin":raise FamilyError("unsupported_family")
        op,left,right=node[1:4];a,b=self.form(left,variable),self.form(right,variable)
        guards=(*a.guards,*b.guards)
        if op in ("+","-"):
            rhs=self.mul(b.n,a.d); num=self.add(self.mul(a.n,b.d),rhs if op=="+" else self.neg(rhs))
            den=self.mul(a.d,b.d)
        elif op=="*":num,den=self.mul(a.n,b.n),self.mul(a.d,b.d)
        elif op=="/":
            guards=(*guards,b.n)
            num,den=self.mul(a.n,b.d),self.mul(a.d,b.n)
        elif op=="^":
            if b.d!=ONE or len(b.n)!=1 or b.n[0].denominator!=1:raise FamilyError("unsupported_family")
            power=int(b.n[0])
            if abs(power)>MAX_POWER:raise FamilyError("resource_limit")
            if power<=0:guards=(*guards,a.n) # 0^0 is not a certified math convention.
            num,den=self.power(a.n,abs(power)),self.power(a.d,abs(power))
            if power<0:num,den=den,num
        else:raise FamilyError()
        return self.reduced(num,den,guards)

    def original_at(self,node,variable,root):
        """Independent exact substitution into unsimplified syntax."""
        self.charge(1)
        kind=node[0]
        if kind=="num":return Surd(node[1])
        if kind=="var":
            if node[1]!=variable:raise FamilyError()
            return root
        if kind=="neg":return -self.original_at(node[1],variable,root)
        if kind=="call" and node[1]=="sqrt":
            # A rational square root is exact only when BOTH numerator and
            # denominator are perfect squares. Never approximate an irrational
            # radical or infer a sign/complex convention.
            a=self.original_at(node[2],variable,root)
            if a.b:raise FamilyError("unsupported_family")
            if a.a<0:raise FamilyError("undefined")
            p,q=isqrt(a.a.numerator),isqrt(a.a.denominator)
            if p*p!=a.a.numerator or q*q!=a.a.denominator:raise FamilyError("unsupported_family")
            return Surd(bounded(F(p,q)))
        if kind!="bin":raise FamilyError()
        op,left,right=node[1:4]
        a=self.original_at(left,variable,root);b=self.original_at(right,variable,root)
        if op=="+":return a+b
        if op=="-":return a-b
        if op=="*":return a*b
        if op=="/":return a/b
        if op=="^":
            if b.b or b.a.denominator!=1 or abs(b.a)>MAX_POWER:raise FamilyError()
            return a.power(int(b.a))
        raise FamilyError()


@dataclass(frozen=True)
class Form:
    n: tuple[F,...]
    d: tuple[F,...]
    guards: tuple[tuple[F,...],...]


@dataclass(frozen=True)
class Surd:
    """a + b sqrt(d), rational d>=0; operations remain in one quadratic field."""
    a:F
    b:F=F(0)
    d:F=F(0)

    def __post_init__(self):
        for v in (self.a,self.b,self.d):bounded(v)
        if self.d<0:raise FamilyError("conflicting_checks")
        if not self.b or not self.d:
            object.__setattr__(self,"b",F(0));object.__setattr__(self,"d",F(0));return
        p,q=isqrt(self.d.numerator),isqrt(self.d.denominator)
        if p*p==self.d.numerator and q*q==self.d.denominator:
            object.__setattr__(self,"a",bounded(self.a+self.b*F(p,q)))
            object.__setattr__(self,"b",F(0));object.__setattr__(self,"d",F(0))

    @staticmethod
    def common(a,b):
        if a.b and b.b and a.d!=b.d:raise FamilyError("unsupported_set")
        return a.d if a.b else b.d

    def __add__(self,other):
        d=self.common(self,other)
        return Surd(self.a+other.a,self.b+other.b,d)

    def __neg__(self):return Surd(-self.a,-self.b,self.d)
    def __sub__(self,other):return self+-other

    def __mul__(self,other):
        d=self.common(self,other)
        return Surd(self.a*other.a+self.b*other.b*d,self.a*other.b+self.b*other.a,d)

    def __truediv__(self,other):
        if other.sign()==0:raise FamilyError("undefined")
        d=self.common(self,other)
        norm=bounded(other.a**2-other.b**2*d)
        return self*Surd(other.a/norm,-other.b/norm,d)

    def power(self,n):
        if abs(n)>MAX_POWER:raise FamilyError("resource_limit")
        if n<=0 and self.sign()==0:raise FamilyError("undefined")
        if n<0:return (Surd(F(1))/self).power(-n)
        out=Surd(F(1))
        for _ in range(n):out=out*self
        return out

    def sign(self):
        if not self.b:return (self.a>0)-(self.a<0)
        if not self.a:return (self.b>0)-(self.b<0)
        if (self.a>0)==(self.b>0):return 1 if self.a>0 else -1
        cmp=self.a*self.a-self.b*self.b*self.d
        return ((cmp>0)-(cmp<0))*(1 if self.a>0 else -1)

    def __lt__(self,other):return (self-other).sign()<0


@dataclass(frozen=True)
class Roots:
    kind:str
    members:tuple[tuple[Surd,int],...]
    degree:int
    discriminant:F|None


def real_roots(p):
    degree=len(p)-1
    if degree>2:raise FamilyError("unsupported_family")
    if degree==0:return Roots("all_allowed_reals" if not p[0] else "empty",(),0,None)
    if degree==1:return Roots("finite",((Surd(-p[0]/p[1]),1),),1,None)
    c,b,a=p
    d=bounded(b*b-4*a*c)
    if d<0:return Roots("empty",(),2,d)
    if not d:return Roots("finite",((Surd(-b/(2*a)),2),),2,d)
    roots=sorted((Surd(-b/(2*a),-F(1)/(2*a),d),Surd(-b/(2*a),F(1)/(2*a),d)))
    return Roots("finite",tuple((r,1) for r in roots),2,d)
