"""Bounded educational formulas, checked by two independent finite truth representations."""
from dataclasses import dataclass
from itertools import product
import re

KINDS=('evaluate','classify','equivalence')
TIERS=('Easy','Standard','Challenge')
VERSION='inkplot-propositional-logic-v1'
VARS=('p','q','r')
OPS=('iff','implies','or','and')


class LogicError(ValueError):
    def __init__(self):
        super().__init__('Invalid or unsupported bounded propositional formula.')


def _need(ok):
    if not ok:raise LogicError()


def _parse(raw):
    _need(type(raw) is str and 1<=len(raw)<=160 and re.fullmatch(r'[a-z() \t]+',raw) is not None)
    tokens=re.findall(r'[a-z]+|[()]',raw);at=0;nodes=0
    _need(0<len(tokens)<=64)
    def peek():return tokens[at] if at<len(tokens) else None
    def consume():
        nonlocal at
        token=peek();_need(token is not None);at+=1;return token
    def node(tree):
        nonlocal nodes
        nodes+=1;_need(nodes<=25);return tree
    def unit(depth):
        _need(depth<=10)
        token=consume()
        if token in VARS:return node(token)
        if token=='not':return node(('not',unit(depth+1)))
        if token=='(':
            subtree=combine(0,depth+1)
            _need(consume()==')')
            return subtree
        raise LogicError()
    def combine(level,depth):
        if level==len(OPS):return unit(depth)
        left=combine(level+1,depth);op=OPS[level]
        while peek()==op:
            consume()
            left=node((op,left,combine(level+1,depth)))
            if op in ('implies','iff'):_need(peek()!=op)
        return left
    tree=combine(0,0)
    _need(at==len(tokens))
    def height(v):return 0 if isinstance(v,str) else 1+max(map(height,v[1:]))
    _need(height(tree)<=10)
    return tree


def _format(tree):
    if isinstance(tree,str):return tree
    if tree[0]=='not':return 'not '+_format(tree[1])
    return '('+_format(tree[1])+' '+tree[0]+' '+_format(tree[2])+')'


def _variables(tree):
    if isinstance(tree,str):return {tree}
    return set().union(*(_variables(v) for v in tree[1:]))


@dataclass(frozen=True)
class LogicTask:
    kind:str
    left_tree:object
    right_tree:object|None
    assigned:tuple[bool,...]|None

    def wire(self):
        return {'kind':self.kind,'left':_format(self.left_tree),
                'right':None if self.right_tree is None else _format(self.right_tree),
                'assigned':None if self.assigned is None else list(self.assigned)}


def parse_logic(raw):
    _need(type(raw) is dict and set(raw)=={'kind','left','right','assigned'}
          and type(raw['kind']) is str and raw['kind'] in KINDS)
    kind=raw['kind'];left=_parse(raw['left']);used=_variables(left);right=None
    values=raw['assigned']
    if kind=='equivalence':
        right=_parse(raw['right']);used|=_variables(right)
    else:_need(raw['right'] is None)
    if kind=='evaluate':
        _need(type(values) is list and len(values)==2 and all(type(v) is bool for v in values) and used=={'p','q'})
    else:_need(values is None and used==set(VARS))
    t=LogicTask(kind,left,right,None if values is None else tuple(values))
    w=t.wire()
    _need(len(w['left'])<=160 and (w['right'] is None or len(w['right'])<=160))
    return t


def _canonical(task):
    _need(isinstance(task,LogicTask) and parse_logic(task.wire())==task)


def logic_tier_suitable(task,tier):
    _canonical(task)
    return tier in TIERS and task.kind==KINDS[TIERS.index(tier)]


def logic_signature(task):
    _canonical(task)
    def canon(v):
        if isinstance(v,str):return v
        op=v[0]
        if op=='not':return 'not '+canon(v[1])
        l,r=map(canon,v[1:])
        if op in ('and','or','iff'):l,r=sorted((l,r))
        return '('+l+' '+op+' '+r+')'
    pair=(canon(task.left_tree),) if task.right_tree is None else tuple(sorted((canon(task.left_tree),canon(task.right_tree))))
    return pair,task.assigned


def _evaluate(node,assumptions):
    if isinstance(node,str):return assumptions[node]
    op=node[0];l=_evaluate(node[1],assumptions)
    if op=='not':return not l
    r=_evaluate(node[2],assumptions)
    if op=='and':return l and r
    if op=='or':return l or r
    if op=='implies':return not l or r
    return l==r


def solve_logic(task):
    """Worker evaluates each row separately using truth-functional rules."""
    _canonical(task)
    bindings=VARS[:2] if task.assigned is not None else VARS
    rows=[task.assigned] if task.assigned is not None else list(product((False,True),repeat=3))
    evaluate=lambda tree:tuple(_evaluate(tree,dict(zip(bindings,row,strict=True))) for row in rows)
    left=evaluate(task.left_tree);right=None;counter=None
    if task.kind=='evaluate':result='true' if left[0] else 'false'
    elif task.kind=='classify':result='tautology' if all(left) else 'contingent' if any(left) else 'contradiction'
    else:
        right=evaluate(task.right_tree)
        counter=next((list(row) for i,row in enumerate(rows) if left[i]!=right[i]),None)
        result='equivalent' if counter is None else 'not_equivalent'
    text=lambda seq:''.join('1' if v else '0' for v in seq)
    return {'schema_version':1,'kind':'propositional_logic_checked','engine_version':VERSION,
            'task':task.wire(),'left_rows':text(left),'right_rows':None if right is None else text(right),
            'result':result,'counterexample':counter}


def verify_logic_result(task,proof):
    """Independent bitset semantics across the finite universe of valuations."""
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={'schema_version','kind','engine_version','task','left_rows','right_rows','result','counterexample'}
          and type(proof['schema_version']) is int and proof['schema_version']==1 and proof['kind']=='propositional_logic_checked'
          and proof['engine_version']==VERSION and proof['task']==task.wire())
    if task.assigned is not None:
        width=1;universe=1
        allowed=dict(zip(VARS[:2],map(int,task.assigned),strict=True))
    else:
        width=8;universe=255
        # Bit i indexes row i in the order FFF, FFT, ..., TTT.
        allowed={'p':240,'q':204,'r':170}
    def mask(tree):
        if isinstance(tree,str):return allowed[tree]
        op=tree[0];l=mask(tree[1])
        if op=='not':return universe^l
        r=mask(tree[2])
        if op=='and':return l&r
        if op=='or':return l|r
        if op=='iff':return universe^(l^r)
        return (universe^l)|r
    letters=lambda v:''.join(str((v>>i)&1) for i in range(width))
    a=mask(task.left_tree);counter=None;right=None
    if task.kind=='evaluate':result='true' if a==1 else 'false'
    elif task.kind=='classify':result='tautology' if a==universe else 'contradiction' if a==0 else 'contingent'
    else:
        b=mask(task.right_tree);right=letters(b);disagreement=a^b
        result='not_equivalent' if disagreement else 'equivalent'
        if disagreement:
            index=(disagreement&-disagreement).bit_length()-1
            counter=[bool(index&4),bool(index&2),bool(index&1)]
    got=proof['counterexample']
    _need(proof['left_rows']==letters(a) and proof['right_rows']==right and proof['result']==result
          and (got is None if counter is None else type(got) is list and all(type(v) is bool for v in got) and got==counter))
    return proof
