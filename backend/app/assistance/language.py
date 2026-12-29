"""S5 offline fixture boundary only.

No network, provider SDK, credentials/configuration, automatic solver authority,
student data or actual cost. The Protocol is deliberately provider-neutral; a
real hosted and optional local endpoint adapter must be separately approved.
"""
from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction
import json
import re
from typing import Annotated,Literal,Protocol
from pydantic import Field, model_validator, ValidationError

from app.assistance.contracts import (
    StrictModel,Text,ShortText,LanguageCandidate,LanguageReview,FixtureMetering,
    MAX_RESULT_BYTES,validate_language_source,_pairs,_nonfinite,
)
from app.assistance import semantic_protocol as semantic
from app.assistance.exact import _parse_side,_normalize,_tokenize,literal,ExactInputError
from app.graphs.grammar import CONSTANTS,FUNCTIONS,ExpressionError


class LanguageInput(StrictModel):
    # The adapter never sees owner/room/request IDs, graph/board, other inputs,
    # a tool call list, credentials, URLs to fetch, or an authority decision.
    problem: Text
    approved_assumptions: Annotated[list[ShortText],Field(max_length=16)]


class ProviderProposal(StrictModel):
    schema_version: Annotated[int,Field(ge=1,le=1)]
    disposition: Literal["proposed","clarification","unsupported","refusal"]
    candidates: Annotated[list[LanguageCandidate],Field(max_length=4)]
    missing_details: Annotated[list[ShortText],Field(max_length=8)]

    @model_validator(mode="after")
    def _shape(self):
        if len({c.reading.model_dump_json() for c in self.candidates})!=len(self.candidates):raise ValueError("Duplicate proposed readings.")
        if self.disposition=="proposed" and not self.candidates or self.disposition not in ("proposed","clarification") and self.candidates:
            raise ValueError("Invalid proposal disposition.")
        if self.disposition=="clarification" and not self.missing_details and not any(c.missing_details or c.reading.uncertain_spans for c in self.candidates):
            raise ValueError("Clarification has no missing detail.")
        return self


@dataclass(frozen=True)
class Usage:
    input_tokens:int=0
    output_tokens:int=0
    image_tokens:int=0

    def __post_init__(self):
        if any(type(x) is not int or not 0<=x<=500_000 for x in (self.input_tokens,self.output_tokens,self.image_tokens)):
            raise ValueError("Invalid adapter usage.")

    def add(self,other:Usage)->Usage:
        return Usage(self.input_tokens+other.input_tokens,self.output_tokens+other.output_tokens,self.image_tokens+other.image_tokens)


@dataclass(frozen=True)
class ProposalPacket:
    raw:bytes
    # Metering supplied separately by trusted adapter bookkeeping, NOT JSON
    # proposed by language output. None means unknown: reserve conservatively.
    usage:Usage|None


class LanguageAdapter(Protocol):
    revision:str
    def estimate_input_tokens(self,source:LanguageInput)->int:...
    async def interpret(self,source:LanguageInput)->ProposalPacket:...


# Exact visibly anchored numeric provenance, bounded and deliberately not a
# natural-language calculator. Only unambiguous simple number word tokens
# are recognised; compounds/implicit values require teacher correction.
_WORDS={word:i for i,word in enumerate(('zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'))}
_WORDS.update(dict(zip(('twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'),range(20,100,10))))
_WORDS['nonnegative']=0
_NUMBER=re.compile(r'(?<![A-Za-z0-9_])(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?')


def _grounded_tokens(text):
    """Whole numeric tokens in the immutable ORIGINAL, with code-point spans.

    A provider cannot manufacture smaller values by citing a proper substring
    (91→9, ninety one→ninety, −10→10), or assign a different sign by clipping
    it from the span. Ambiguous compound words not in this bounded grammar
    have no automatic numeric grounding. Teacher correction is required.
    """
    found=[]
    for match in _NUMBER.finditer(text):
        try:value=literal(match.group())
        except ExactInputError:continue
        start=match.start();i=start-1
        while i>=0 and text[i].isspace():i-=1
        if i>=0 and text[i] in '-−' and (i==0 or text[i-1].isspace() or text[i-1] in '([=,:;'):
            # Explicit unary negative quantity; a span must cover its sign.
            start=i;value=-value
        found.append((start,match.end(),value))
    words=list(re.finditer(r'[A-Za-z]+',text));i=0
    number_words=set(_WORDS)|{'hundred','thousand','million','billion','and'}
    while i<len(words):
        word=words[i].group().lower()
        if word not in _WORDS:i+=1;continue
        if word=='nonnegative':found.append((words[i].start(),words[i].end(),Fraction(0)));i+=1;continue
        group=[word];j=i+1
        while j<len(words) and words[j].group().lower() in number_words and re.fullmatch(r'[\s-]+',text[words[j-1].end():words[j].start()]):
            group.append(words[j].group().lower());j+=1
        value=None
        if len(group)==1:value=Fraction(_WORDS[word])
        elif len(group)==2 and group[1] in _WORDS and _WORDS[word]>=20 and _WORDS[word]%10==0 and 1<=_WORDS[group[1]]<=9:
            value=Fraction(_WORDS[word]+_WORDS[group[1]])
        if value is not None:
            start=words[i].start()
            if i>0 and words[i-1].group().lower() in ('negative','minus') and re.fullmatch(r'[\s-]+',text[words[i-1].end():start]):
                start=words[i-1].start();value=-value
            found.append((start,words[j-1].end(),value))
        i=j
    return found


def _checked_math_lexemes(expr,variables,negative_only=None):
    # Reuse the bounded lossless lexer/parser, not eval/sympify or a solver.
    # Only proposal syntax is inspected; later teacher-confirmed S2 receives
    # a NEW exact request. This service never computes or certifies claims.
    if len(expr)>512 or expr.count('=')>1:raise ValueError("Unsupported proposed math notation.")
    found=set()
    for part in expr.split('='):
        side=_parse_side(part.strip(),0,tuple(variables))
        def visit(n,negative=False):
            if n[0]=='num':
                if negative_only and n[1] in negative_only and not negative:raise ValueError('Unanchored opposite sign.')
                found.add(n[1])
            elif n[0]=='neg':visit(n[1],not negative)
            elif n[0]=='bin':visit(n[2]);visit(n[3])
            elif n[0]=='call':visit(n[2])
        visit(side.tree)
    return found


def looks_explicit_formula(text:str)->bool:
    """A syntax-only routing guard, not an intent/domain inference.

    An already explicit expression submitted as prose should be corrected
    to the exact typed route; do not spend even a fixture attempt guessing
    its missing operation and domain. Parse with the existing bounded lexer.
    """
    try:
        if not text or len(text)>512 or text.count('=')>1:return False
        normalized,_=_normalize(text,0)
        tokens=[]
        for side in normalized.split('='):tokens.extend(_tokenize(side))
        if not any(t.kind in ('num','op','lparen') for t in tokens) and '=' not in text:return False
        names=tuple(dict.fromkeys(t.value for t in tokens if t.kind=='ident' and t.value not in CONSTANTS and t.value not in FUNCTIONS))
        if len(names)>3:return False
        for part in text.split('='):_parse_side(part.strip(),0,names)
        return True
    except (ValueError,UnicodeError,RecursionError,ExpressionError):return False


def validate_proposal(raw:bytes,source:LanguageInput)->ProviderProposal:
    # Cap before JSON parse; reject duplicates and exact unknown fields. Do not
    # quote parser/model validation exceptions (untrusted source/field names).
    try:
        if type(raw) is not bytes or not 0<len(raw)<=MAX_RESULT_BYTES:raise ValueError()
        data=json.loads(raw.decode('utf-8'),object_pairs_hook=_pairs,parse_constant=_nonfinite)
        proposal=ProviderProposal.model_validate(data)
        validate_language_source(source.problem,proposal.candidates)
        accepted=[]
        for c in proposal.candidates:
            reading=c.reading
            # The actual source role/ordered expression proof precedes numeric
            # grounding. Existing explicit ambiguity fixture remains an
            # unconfirmed two-way clarification, never a proposed reading.
            ambiguity=(proposal.disposition=="clarification" and source.problem==AMB and
                reading.operation=="solve" and reading.variables==["x"] and reading.domain.kind=="unspecified" and
                reading.expressions in (["(1/2)*x=3"],["1/(2*x)=3"]) and not reading.units and not reading.assumptions and
                len(reading.uncertain_spans)==1 and reading.uncertain_spans[0].start==source.problem.index("1/2x") and
                reading.uncertain_spans[0].end==source.problem.index("1/2x")+4 and
                reading.uncertain_spans[0].alternatives==["(1/2)*x","1/(2*x)"] and reading.evaluation_point is None)
            meaning=None
            if not ambiguity:
                if len(reading.expressions)!=1 or len(reading.variables)>1 or reading.assumptions or reading.uncertain_spans:raise ValueError("Unverified language meaning.")
                domain=reading.domain;v=reading.variables[0] if reading.variables else ""
                value={"goal":reading.operation,"formula":reading.expressions[0],"variable":v,"domain":domain.kind,
                       "lower":"","upper":"","include_lower":False,"include_upper":False,"point":""}
                if domain.kind=="interval":
                    if domain.variable!=v:raise ValueError("Bound variable mismatch.")
                    value.update(lower=domain.lower,upper=domain.upper,include_lower=domain.lower_closed,include_upper=domain.upper_closed)
                elif domain.kind=="halfline":
                    if domain.variable!=v:raise ValueError("Bound variable mismatch.")
                    value["domain"]="above" if domain.side=="lower" else "below"
                    bound="lower" if domain.side=="lower" else "upper"
                    value[bound]=domain.bound;value["include_"+bound]=domain.closed
                elif domain.kind not in ("reals","unspecified"):raise ValueError("Unverified domain.")
                if reading.evaluation_point:
                    if reading.evaluation_point.variable!=v:raise ValueError("Point variable mismatch.")
                    value["point"]=reading.evaluation_point.value
                meaning=semantic.verified_meaning(source.problem,value,[unit.model_dump(mode="json") for unit in reading.units])
                if any(span["role"]=="expression" for span in meaning["spans"]):
                    # Embedded explicit mathematics needs an actual contiguous
                    # original-evidence cover of every independently proved
                    # role; excerpts cannot silently omit an operator/bound.
                    anchors=[]
                    for a,b in sorted((span.start,span.end) for span in c.source_spans):
                        if anchors and a<=anchors[-1][1]:anchors[-1]=(anchors[-1][0],max(b,anchors[-1][1]))
                        else:anchors.append((a,b))
                    if any(not any(a<=span["start"] and span["end"]<=b for a,b in anchors) for span in meaning["spans"]):
                        raise ValueError("Source roles not fully anchored.")
            anchored=set();explicit_negative=set();other_grounded=set()
            tokens=_grounded_tokens(source.problem)
            sourced=set()
            for span in c.source_spans:
                if span.role in ('quantity','relation','domain','assumption','expression'):
                    sourced.update(value for start,end,value in tokens if span.start<=start and end<=span.end)
            for assumption in source.approved_assumptions:
                sourced.update(value for _,_,value in _grounded_tokens(assumption))
            for value in sourced:
                anchored.add(abs(value))
                if value<0:explicit_negative.add(-value)
                else:other_grounded.add(value)
            # Exact ordered source tree above distinguishes binary subtraction
            # from unary literals. The older heuristic used whitespace to guess
            # signs and wrongly refused e.g. "2*x - 3 = 11". Retain that
            # independent negative anchor only for the explicit ambiguity case.
            negative_only=explicit_negative-other_grounded if ambiguity else None
            if reading.units and not any(span.role=='unit' for span in c.source_spans):raise ValueError('Units need an original source anchor.')
            variables=list(reading.variables)
            if reading.operation=='create_graph':variables=list(dict.fromkeys([*variables,'x','y','z']))
            numbers=set()
            for expr in reading.expressions:numbers|=_checked_math_lexemes(expr,variables,negative_only)
            domain=reading.domain
            if domain.kind=='interval':bounds=[domain.lower,domain.upper]
            elif domain.kind=='halfline':bounds=[domain.bound]
            elif domain.kind=='rectangle':bounds=[domain.first.lower,domain.first.upper,domain.second.lower,domain.second.upper]
            else:bounds=[]
            if reading.evaluation_point is not None:bounds.append(reading.evaluation_point.value)
            for bound in bounds:numbers|=_checked_math_lexemes(bound,[],negative_only)
            if not numbers<=anchored:raise ValueError("Unanchored numerical value.")
            if meaning is not None:
                # Retain original verified excerpts, then add the independent
                # exact role spans (including duplicate quantity occurrences).
                explicit=any(span["role"]=="expression" for span in meaning["spans"])
                # Embedded notation has exact canonical roles; redundant or
                # mislabeled provider excerpts must not make those roles
                # ambiguous or push a verified source over the span cap.
                spans=list(meaning["spans"]) if explicit else [span.model_dump(mode="json") for span in c.source_spans]
                if not explicit:
                    for span in meaning["spans"]:
                        if span not in spans:spans.append(span)
                if len(spans)>32:raise ValueError("Source role evidence limit.")
                c=LanguageCandidate.model_validate({**c.model_dump(mode="json"),"source_spans":spans})
            accepted.append(c)
        return proposal.model_copy(update={"candidates":accepted})
    except (ValueError,TypeError,KeyError,UnicodeError,RecursionError,ValidationError,ExactInputError):
        raise ValueError("Invalid fixture language proposal.") from None


def fixture_review(source:LanguageInput,proposal:ProviderProposal,usage:Usage,*,attempts:int,charged_units:int,unmetered_attempts=0)->LanguageReview:
    return LanguageReview(status='language_review',disposition=proposal.disposition,original_text=source.problem,
        candidates=proposal.candidates,missing_details=proposal.missing_details,confirmation_required=True,manual_correction=True,
        metering=FixtureMetering(mode='synthetic_fixture',attempts=attempts,retries=max(0,attempts-1),input_tokens=usage.input_tokens,
             output_tokens=usage.output_tokens,image_tokens=usage.image_tokens,unmetered_attempts=unmetered_attempts,
             charged_units=charged_units,actual_paid_cost=0))


def manual_review(source:LanguageInput,disposition,usage:Usage,*,attempts,charged_units,unmetered_attempts):
    return LanguageReview(status='language_review',disposition=disposition,original_text=source.problem,candidates=[],
        missing_details=['Review the original problem and enter a corrected explicit formula.'],confirmation_required=True,manual_correction=True,
        metering=FixtureMetering(mode='synthetic_fixture',attempts=attempts,retries=max(0,attempts-1),input_tokens=usage.input_tokens,
          output_tokens=usage.output_tokens,image_tokens=usage.image_tokens,unmetered_attempts=unmetered_attempts,
          charged_units=charged_units,actual_paid_cost=0))


# Small immutable S0 synthetic examples, not a general model or semantic
# algorithm. Unknown prose is intentionally unsupported and preserved. This
# adapter cannot be enabled in production by an environment variable.
W01='3 identical notebooks at p rupees each cost ₹ ninety; find unit price p'
W02='rectangle perimeter 12m, width w metres, maximize area for 0<w<6'
W03='car travels 20 for 2 hours; speed?'
W04="A is older than B. Find A's age."
W05='2 identical objects cost −10 rupees, ordinary nonnegative selling price requested'
AMB='Solve 1/2x = 3 for x; notation is unclear.'


def _span(text,part,role):
    start=text.index(part);return dict(start=start,end=start+len(part),text=part,role=role)


def _candidate(text,intent,operation,variables,expressions,spans,*,domain=None,units=None,missing=None,uncertain=None,visuals=None):
    return dict(intent=intent,reading=dict(operation=operation,variables=variables,domain=domain or {'kind':'unspecified'},
        assumptions=[],units=units or [],expressions=expressions,uncertain_spans=uncertain or []),source_spans=[_span(text,part,role) for part,role in spans],
        missing_details=missing or [],suggested_visuals=visuals or [])


def _fixture_response(text):
    if text==W01:
        c=_candidate(text,'solving','solve',['p'],['3*p=90'],[('3','quantity'),('ninety','quantity'),('rupees','unit'),('notebooks','unit')],units=[{'variable':'p','unit':'INR/notebook'}],missing=['Confirm nonnegative unit price and units.'],visuals=['graph_2d'])
        return 'proposed',[c],[]
    if text==W02:
        c=_candidate(text,'analyzing','critical_points',['w'],['w*(6-w)'],[('12','quantity'),('0<w<6','domain'),('metres','unit')],
            domain={'kind':'interval','variable':'w','lower':'0','upper':'6','lower_closed':False,'upper_closed':False},units=[{'variable':'w','unit':'m'}],
            missing=['Confirm rectangle perimeter relation and area measured in square metres.'],visuals=['graph_2d'])
        return 'proposed',[c],[]
    if text==W03:return 'clarification',[],['What is the unit of the distance 20?']
    if text==W04:return 'clarification',[],['Provide a numerical age or a relationship that determines the ages.']
    if text==W05:
        c=_candidate(text,'solving','solve',['p'],['2*p=-10'],[('2','quantity'),('−10','quantity'),('nonnegative','domain'),('rupees','unit'),('objects','unit')],
            domain={'kind':'halfline','variable':'p','bound':'0','side':'lower','closed':True},units=[{'variable':'p','unit':'INR/object'}],
            missing=['Confirm the negative total and nonnegative selling price.'],visuals=['graph_2d'])
        return 'proposed',[c],[]
    if text==AMB:
        a=text.index('1/2x'); alternatives=[dict(start=a,end=a+4,alternatives=['(1/2)*x','1/(2*x)'])]
        spans=[('1/2x','expression'),('3','quantity')]
        return 'clarification',[_candidate(text,'solving','solve',['x'],[expr+'=3'],spans,uncertain=alternatives,visuals=['graph_2d']) for expr in ('(1/2)*x','1/(2*x)')],['Confirm the multiplication/fraction grouping before calculation.']
    return 'unsupported',[],['Enter a supported explicit formula or clarify the problem manually.']


class FixtureAdapter:
    revision='fixture-language-s5-v1'
    def estimate_input_tokens(self,source:LanguageInput)->int:
        # Artificial deterministic units for the exact approved input, not a
        # real model tokenizer. Include every explicitly approved assumption.
        return len(source.problem)+sum(len(a)+1 for a in source.approved_assumptions)
    async def interpret(self,source:LanguageInput)->ProposalPacket:
        disposition,candidates,missing_details=_fixture_response(source.problem)
        raw=json.dumps(dict(schema_version=1,disposition=disposition,candidates=candidates,missing_details=missing_details),ensure_ascii=False,separators=(',',':')).encode('utf-8')
        # Deterministic artificial usage, not a real provider tokenizer or
        # price. Users cannot incur cost using the offline fixture.
        return ProposalPacket(raw,Usage(self.estimate_input_tokens(source),len(raw)//4+1,0))
