"""Reviewed, bounded historical section corpus for original deterministic exercises.

Fixed repository input only. No URLs fetched, book files, model calls, user
uploads or free-text execution. Section recipe is human-reviewed against the
exact short mathematical excerpt and independently checked by S11.
"""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
from random import Random
from types import MappingProxyType
from math import isqrt
from fractions import Fraction as F

from app.assistance.practice import Candidate, ATTEMPTS, FAMILIES, TIERS, _poly, critical_candidate, system_candidate, integral_candidate, finite_candidate, number_candidate, stats_candidate, sequence_candidate, limit_candidate, tangent_candidate, area_candidate, series_candidate, surface_candidate, unit_circle_candidate, inequality_candidate, geometry_candidate, matrix_candidate, partition_candidate, logic_candidate

# Pin the entire reviewed manifest, not just user-asserted license fields.
REVISION = "a0091e40b699e4cfd7d39bba86e46659ac65c3e25ac91393f917027d4ec1365e"
MAX_CORPUS_BYTES = 27 * 1024
MAX_SECTIONS = 26
FIELDS = frozenset(('id','title','author','edition','section','source_url','rights_url','rights','reviewed','excerpt','rule','concept','family','tiers','recipe','content_sha256'))
# One exact additional historical primary scan and independent open catalogue
# entry; no broad non-Gutenberg domain allowance or runtime fetching.
EXTERNAL_SOURCE = ('yule-1911-descriptive-statistics', 'https://books.google.com/books?id=hwwYAAAAMAAJ',
                   'https://ndl.iitkgp.ac.in/ch_document/internet_archive/ia_books/anintroductiont01yulegoog')
VECTOR_SOURCE = ('wilson-1901-vector-products', 'https://archive.org/download/cu31924001246341/cu31924001246341.pdf',
                 'https://commons.wikimedia.org/wiki/File:Vector_analysis;_a_text-book_for_the_use_of_students_of_mathematics_and_physics,_founded_upon_the_lectures_of_J._Willard_Gibbs_.._(IA_cu31924001246341).pdf')
MATRIX_SOURCE = ('cayley-1858-matrix-determinants', 'https://upload.wikimedia.org/wikipedia/commons/1/1a/A_Memoir_on_the_Theory_of_Matrices_%28IA_jstor-108649%29.pdf', 'https://www.jstor.org/stable/108649')
RECIPES = {
    'finite_propositional_truth': ('propositional-logic', ('Easy','Standard','Challenge'), 'Evaluate propositional connectives on every valuation; equal truth tables prove equivalence, and a disagreeing valuation is a counterexample'),
    'conditional_partition_probability': ('partition-probability', ('Easy','Standard','Challenge'), 'For disjoint exhaustive groups use weights p(group)*p(marked given group); add for the total and normalize by a nonzero total for posterior probability'),
    'exact_two_by_two_matrices': ('matrix-basics', ('Easy','Standard','Challenge'), 'For A=[[a,b],[c,d]], det=A determinant ad-bc; invert only when nonzero; real eigenvalues solve t^2-(a+d)t+det=0 with multiplicity and rank checks'),
    'exact_vector_geometry': ('vector-geometry', ('Easy','Standard','Challenge'), 'Use exact scalar and oriented vector products; substitute the parametric line into the plane and prove its unique, absent or contained intersection'),
    'linear_real_inequalities': ('linear-inequalities', ('Easy','Standard','Challenge'), "Subtract matching terms, reverse the order when dividing by a negative, then intersect the solution intervals"),
    'exact_unit_circle': ('unit-circle', ('Easy','Standard','Challenge'), "Reduce real angles by full turns; exact sine, cosine and tangent use circular coordinates and quadrant signs"),
    'quadratic_surface_partials': ('quadratic-surfaces', ('Easy','Standard','Challenge'), "At (a,b), compute x and y partials holding the other variable fixed; tangent plane z=f(a,b)+fx(a,b)*(x-a)+fy(a,b)*(y-b)"),
    'infinite_geometric': ('infinite-series', ('Easy','Standard'), "For a!=0, sum of a*r^n for n>=0 is a/(1-r) if abs(r)<1 and otherwise diverges"),
    'infinite_p_series': ('infinite-series', ('Challenge',), "For sum of 1/n^p starting at n=1, convergence iff p>1 by the integral and term tests"),
    'polynomial_geometric_area': ('polynomial-area', ('Easy','Standard','Challenge'), "Split [a,b] at interior roots of f-g; total area = sum over strips of abs(integral of f-g)"),
    'polynomial_tangent_normal': ('tangent-lines', ('Easy','Standard','Challenge'), "m=f'(a); tangent y-f(a)=m*(x-a); normal y-f(a)=(-1/m)*(x-a) if m!=0 else x=a"),
    'finite_point_limits': ('finite-limits', ('Easy','Standard','Challenge'), 'lim polynomial=P(a); cancel a verified x-a factor away from a; continuity iff left=right=f(a)'),
    'finite_sequences': ('finite-sequences', ('Easy','Standard','Challenge'), 'AP: t_n=a+(n-1)d; S_n=n(a+t_n)/2; GP: t_1=a; t_n=a*q^(n-1) for n>1; S_n=a(1-q^n)/(1-q) for q!=1; S_n=n*a for q=1'),
    'descriptive_statistics': ('descriptive-statistics', ('Easy','Standard','Challenge'), 'mean=sum(x)/n; median=middle order statistic(s); range=max(x)-min(x); variance=sum((x-mean)^2)/n or /(n-1) for stated sample'),
    'number_theory': ('number-theory', ('Easy','Standard','Challenge'), 'gcd(a,b)=gcd(b,a mod b); gcd(a,b)*lcm(a,b)=a*b; x=q*m+r, 0<=r<m; r[k+1]=(r[k]*a) mod m'),
    'finite_probability': ('probability', ('Easy','Standard','Challenge'), 'P(event)=favourable labelled outcomes / total equally likely labelled outcomes'),
    'finite_counting': ('counting', ('Easy','Standard','Challenge'), 'P(n,k)=n!/(n-k)!; C(n,k)=P(n,k)/k!; multiset=n!/(g1!*...*gm!)'),
    'positive_integer_powers': ('derivative', ('Easy',), 'd(x^n)/dx = n*x^(n-1)'),
    'polynomial_sums': ('derivative', ('Standard',), 'd(u+v)/dx = du/dx + dv/dx'),
    'composite_chain': ('derivative', ('Challenge',), 'dy/dx = (dy/du)*(du/dx)'),
    'linear_transposition': ('linear', ('Easy','Standard'), 'ax+c = bx+d => (a-b)x = d-c'),
    'linear_fraction_clearing': ('linear', ('Challenge',), 'A = B => m*A = m*B, m != 0'),
    'polynomial_integral_theorem': ('integral', ('Easy','Standard','Challenge'), "P'(x)=p(x); integral_a^b p(x)dx=P(b)-P(a); indefinite P(x)+C"),
    'linear_elimination': ('system', ('Easy','Standard','Challenge'), 'A*x=b; combine equations to eliminate an unknown'),
    'polynomial_stationary': ('critical', ('Easy','Standard','Challenge'), "f'(x)=0; classify by exact adjacent derivative signs"),
    'quadratic_root_classes': ('quadratic', ('Easy','Standard','Challenge'), '(2ax+b)^2 = Δ; Δ = b^2-4ac'),
}


@dataclass(frozen=True)
class Section:
    id: str
    family: str
    tiers: tuple[str, ...]
    recipe: str
    content_sha256: str


def _pairs(values):
    out = {}
    for key, value in values:
        if key in out:
            raise ValueError('Duplicate corpus field.')
        out[key] = value
    return out


def validate_manifest(raw: bytes):
    if not 0 < len(raw) <= MAX_CORPUS_BYTES or sha256(raw).hexdigest() != REVISION:
        raise ValueError('Unreviewed practice corpus revision.')
    # Runtime callers always pass the immutable approved hash and cap above.
    return _validate_manifest_data(json.loads(raw, object_pairs_hook=_pairs), MAX_SECTIONS)


def _validate_manifest_data(data, max_sections):
    """Shared structural rule validation for offline review; not activation."""
    if not isinstance(data, dict) or set(data) != {'schema','sections'} or type(data['schema']) is not int or data['schema'] != 1:
        raise ValueError('Invalid practice corpus manifest.')
    rows = data['sections']
    if not isinstance(rows, list) or not 1 <= len(rows) <= max_sections:
        raise ValueError('Unbounded practice corpus.')
    sections = {}
    author_words = {}
    for row in rows:
        if not isinstance(row, dict) or set(row) != FIELDS:
            raise ValueError('Invalid practice corpus record.')
        if any(not isinstance(row[k], str) or not 1 <= len(row[k]) <= 240 for k in FIELDS-{'tiers'}):
            raise ValueError('Unbounded practice corpus field.')
        if row['id'] in sections or row['family'] not in FAMILIES or not isinstance(row['tiers'], list) or not row['tiers'] or any(t not in TIERS for t in row['tiers']):
            raise ValueError('Invalid practice corpus mapping.')
        source_ok=(row['id'],row['source_url'],row['rights_url'])in (EXTERNAL_SOURCE,VECTOR_SOURCE,MATRIX_SOURCE) or (row['source_url'].startswith('https://www.gutenberg.org/files/') and row['rights_url'].startswith('https://www.gutenberg.org/ebooks/'))
        if not source_ok or row['rights'] != 'Public domain in the USA; original historical edition':
            raise ValueError('Unreviewed practice corpus rights.')
        author_words[row['author']] = author_words.get(row['author'], 0) + len(row['excerpt'].split())
        if author_words[row['author']] > 25:
            raise ValueError('Excerpt limit exceeded.')
        if RECIPES.get(row['recipe']) != (row['family'], tuple(row['tiers']), row['rule']):
            raise ValueError('Unreviewed mathematical rule.')
        if sha256((row['excerpt']+'\n'+row['rule']).encode()).hexdigest() != row['content_sha256']:
            raise ValueError('Corpus content changed.')
        sections[row['id']] = Section(row['id'], row['family'], tuple(row['tiers']), row['recipe'], row['content_sha256'])
    return MappingProxyType(sections)


@lru_cache(maxsize=1)
def load_sections():
    # Bounded read; never load entire arbitrary books or fetch from the web.
    try:
        with Path(__file__).with_name('practice_sections.json').open('rb') as f:
            return validate_manifest(f.read(MAX_CORPUS_BYTES+1))
    except (OSError, ValueError, TypeError, KeyError) as exc:
        raise ValueError('Reviewed practice corpus unavailable.') from exc


def select_section(section_id: str, families, tier: str):
    section = load_sections().get(section_id)
    if section is None or list(families) != [section.family] or tier not in section.tiers:
        raise ValueError('Choose a reviewed section and compatible difficulty.')
    return section


def corpus_candidate(section, tier, seed, index, revision, attempt):
    # The section controls actual construction and the input revision controls
    # reproducibility; no general textbook or untrusted natural-language parser.
    if section != select_section(section.id, [section.family], tier):
        raise ValueError('Unapproved source section.')
    return _candidate_for_recipe(section, tier, seed, index, revision, attempt)


def _candidate_for_recipe(section, tier, seed, index, revision, attempt):
    """Pure bounded recipe for the pinned runtime and offline curator proof sampling.

    No book text executes here. Only the reviewed recipe contract and bounded
    identifiers/seed control locally written generation code. Not an API or
    acceptance of an unpinned section by the live practice store.
    """
    if not isinstance(section, Section) or section.recipe not in RECIPES or RECIPES[section.recipe][:2] != (section.family, section.tiers) or tier not in section.tiers or not 0 <= index < 10 or not 0 <= revision <= 100 or not 0 <= attempt < ATTEMPTS or not 0 <= seed < 2**32:
        raise ValueError('Invalid source-guided generation bounds.')
    base = f'section-v1:{section.id}:{section.content_sha256}:{tier}:{seed}'
    r = Random(int.from_bytes(sha256(f'{base}:{index}:{revision}:{attempt}'.encode()).digest(),'big'))
    pick = lambda lo, hi, exclude=(): r.choice([n for n in range(lo,hi+1) if n not in exclude])
    if section.recipe == 'positive_integer_powers':
        # Distinct powers per initial slot, avoiding textual source examples.
        # Range and nonunit coefficients are our own bounded exercise design.
        powers = list(range(7,25)); powers.remove(13)
        Random(int.from_bytes(sha256(base.encode()).digest(),'big')).shuffle(powers)
        n = powers[(index+revision*10+attempt*7)%len(powers)]
        a = pick(-9,9,(0,1,-1))
        return Candidate('differentiate',(_poly((0,)*n+(a,)),))
    if section.recipe == 'polynomial_sums':
        # Apply the reviewed sum rule to independently chosen terms. Exactly
        # two nonconstant monomials with distinct positive integer powers.
        n, m = sorted(r.sample(range(1,9),2),reverse=True)
        values = [0]*(n+1); values[n]=pick(-9,9,(0,));values[m]=pick(-9,9,(0,))
        values[0]=pick(-12,12,(0,))
        return Candidate('differentiate',(_poly(values),))
    if section.recipe == 'composite_chain':
        # A varied outer-function rotation and genuinely composite inner
        # polynomial (two nonconstant terms), not the generic monomial recipe.
        n=pick(2,4);a=pick(-8,8,(0,1,-1));b=pick(-9,9,(0,1,-1));c=pick(-12,12,(0,))
        values=[0]*(n+1);values[n]=a;values[1]=b;values[0]=c
        outer=('sin','cos','exp')[index%3]
        return Candidate('differentiate',(outer+'('+_poly(values)+')',))
    if section.recipe == 'linear_transposition':
        # Positive roots preserve the historical beginner chapter's scope,
        # with original larger values than the quoted worked examples.
        roots=list(range(13,45))
        Random(int.from_bytes(sha256(base.encode()).digest(),'big')).shuffle(roots)
        root=roots[(index+revision*11+attempt*7)%len(roots)]
        if tier=='Easy':
            if index%2==0:
                c=pick(-20,20,(0,))
                return Candidate('solve',(_poly((c,1))+'='+str(root+c),))
            a=pick(2,9)
            return Candidate('solve',(_poly((0,a))+'='+str(a*root),))
        a=pick(2,12);b=pick(2,12,(a,));c=pick(-15,15,(0,));d=c+(a-b)*root
        return Candidate('solve',(_poly((c,a))+'='+_poly((d,b)),))
    if section.recipe == 'linear_fraction_clearing':
        # Constant (never variable) denominators. Exact noninteger roots and
        # distinct noninteger coefficients on both sides, making the actual
        # denominator-clearing skill compulsory before transposition.
        denominator=r.choice((5,7,11));root=F(pick(13,55,tuple(n for n in range(13,56) if n%denominator==0)),denominator)
        a=F(pick(2,9,(5,)),5);b=F(pick(-9,-2,(-7,)),7)
        c=F(pick(-11,11,(0,)),3);d=c+(a-b)*root
        return Candidate('solve',(_poly((c,a))+'='+_poly((d,b)),))
    if section.recipe in ('finite_counting','finite_probability'):
        return finite_candidate(r,tier,index,section.family,source=True)
    if section.recipe == 'finite_propositional_truth':
        return logic_candidate(r,tier,index,source=True)
    if section.recipe == 'conditional_partition_probability':
        return partition_candidate(r,tier,index,source=True)
    if section.recipe == 'exact_two_by_two_matrices':
        return matrix_candidate(r,tier,index,source=True)
    if section.recipe == 'exact_vector_geometry':
        return geometry_candidate(r,tier,index,source=True)
    if section.recipe == 'linear_real_inequalities':
        return inequality_candidate(r,tier,index,source=True)
    if section.recipe == 'exact_unit_circle':
        return unit_circle_candidate(r,tier,index,revision,attempt,base,source=True)
    if section.recipe == 'quadratic_surface_partials':
        return surface_candidate(r,tier,index,source=True)
    if section.recipe in ('infinite_geometric','infinite_p_series'):
        return series_candidate(r,tier,index,source=True)
    if section.recipe == 'polynomial_geometric_area':
        return area_candidate(r,tier,index,source=True)
    if section.recipe == 'polynomial_tangent_normal':
        return tangent_candidate(r,tier,index,source=True)
    if section.recipe == 'finite_point_limits':
        return limit_candidate(r,tier,index,source=True)
    if section.recipe == 'finite_sequences':
        return sequence_candidate(r,tier,index,source=True)
    if section.recipe == 'descriptive_statistics':
        return stats_candidate(r,tier,index,source=True)
    if section.recipe == 'number_theory':
        return number_candidate(r,tier,index,source=True)
    if section.recipe == 'polynomial_integral_theorem':
        return integral_candidate(r,tier,index,source=True)
    if section.recipe == 'linear_elimination':
        return system_candidate(r,tier,index,source=True)
    if section.recipe == 'polynomial_stationary':
        return critical_candidate(r,tier,index,source=True)
    # The original section proves factor form and all discriminant classes.
    # Design fresh expressions; exclude its worked x^2-2x+c example family.
    if tier == 'Easy':
        roots=[k for k in range(-12,13) if k not in (0,1,2)]
        u,v=r.choice([(u,v) for u in roots for v in roots if u<v and u+v!=2])
        return Candidate('solve',(_poly((u*v,-u-v,1))+'=0',))
    if tier == 'Standard':
        a=pick(2,8);u=pick(-12,12,(0,1,-1,a,2*a));v=pick(-12,12,(0,1,2,-1,u))
        if index%3==0:
            return Candidate('solve',(_poly((u*u,-2*a*u,a*a))+'=0',))
        return Candidate('solve',(_poly((u*v,-(a*v+u),a))+'=0',))
    # Target a balanced mix of two, repeated and no real roots. The
    # constrained original values are not copied source exercise numbers.
    a=pick(2,6);k=pick(-6,6,(0,1,-1));b=2*a*k
    if index%3==1:
        c=a*k*k
    elif index%3==2:
        c=a*k*k+pick(2,12)
    else:
        q=pick(2,12,tuple(q for q in range(2,13) if isqrt(a*q)**2==a*q))
        c=a*k*k-q
    return Candidate('solve',(_poly((c,b,a))+'=0',),'discriminant')
