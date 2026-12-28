"""Pinned offline curriculum index; no teacher must select a book.

A small immutable lookup binds topic and difficulty to one exact reviewed
source section and verified generator family. No network/search at generation,
no arbitrary content loader or model call. Each question still passes the
independent bounded worker and normal deduplication before obtaining a key.
"""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
from types import MappingProxyType

from app.assistance.practice import FAMILIES,TIERS
from app.assistance.practice_corpus import Section,load_sections

REVISION='61c65522b472c43f5af4b2f8df1d4fde9eeb8120aa1860a3fe81e6da7a282c38'
MAX_BYTES=14*1024
BRANCHES=frozenset(('algebra','calculus','linear-algebra','proofs','statistics'))


@dataclass(frozen=True)
class CurriculumSelection:
    topic_id:str
    branch:str
    family:str
    tier:str
    section:Section


def _pairs(values):
    result={}
    for key,value in values:
        if key in result:raise ValueError('Duplicate curriculum field.')
        result[key]=value
    return result


def validate_index(raw):
    if not 0<len(raw)<=MAX_BYTES or sha256(raw).hexdigest()!=REVISION:raise ValueError('Unreviewed curriculum index revision.')
    return _validate_index_data(json.loads(raw,object_pairs_hook=_pairs),load_sections())


def _validate_index_data(data,sections):
    """Shared structural mapping check; runtime acceptance still needs its pin."""
    if type(data) is not dict or set(data)!={'schema','topics'} or type(data['schema']) is not int or data['schema']!=1:raise ValueError('Invalid curriculum index.')
    topics=data['topics'];index={};seen_topics=set();seen_families=set()
    if type(topics) is not list or len(topics)!=len(FAMILIES):raise ValueError('Unbounded curriculum index.')
    for row in topics:
        if type(row) is not dict or set(row)!={'id','branch','title','family','tiers'}:raise ValueError('Invalid curriculum entry.')
        topic_id,branch,family=row['id'],row['branch'],row['family']
        if any(type(row[key]) is not str or not 1<=len(row[key])<=80 for key in ('id','branch','title','family')) or topic_id in seen_topics or family in seen_families or branch not in BRANCHES or family not in FAMILIES:raise ValueError('Unreviewed curriculum mapping.')
        if type(row['tiers']) is not dict or set(row['tiers'])!=set(TIERS):raise ValueError('Incomplete difficulty index.')
        for tier in TIERS:
            mapping=row['tiers'][tier]
            if type(mapping) is not dict or set(mapping)!={'section_id','skill'} or any(type(v) is not str or not 1<=len(v)<=140 for v in mapping.values()):raise ValueError('Invalid curriculum recipe mapping.')
            section=sections.get(mapping['section_id'])
            if section is None or section.family!=family or tier not in section.tiers:raise ValueError('Unreviewed curriculum recipe.')
            index[(topic_id,tier)]=CurriculumSelection(topic_id,branch,family,tier,section)
        seen_topics.add(topic_id);seen_families.add(family)
    if seen_families!=set(FAMILIES):raise ValueError('Missing verified family.')
    return MappingProxyType(index)


@lru_cache(maxsize=1)
def load_index():
    try:
        with Path(__file__).with_name('practice_curriculum.json').open('rb') as f:return validate_index(f.read(MAX_BYTES+1))
    except (OSError,ValueError,TypeError,KeyError) as exc:raise ValueError('Reviewed curriculum unavailable.') from exc


def select_curriculum(topic_id,families,tier):
    selected=load_index().get((topic_id,tier))
    if selected is None or list(families)!=[selected.family]:raise ValueError('Choose a supported topic and difficulty.')
    return selected
