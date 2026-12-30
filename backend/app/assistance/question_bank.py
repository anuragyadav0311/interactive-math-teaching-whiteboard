"""Immutable, directly retrieved exercise index; no math model or worker.

Only the exact offline review artifact can be loaded. The indexed static bank
is intentionally separate from user data and the deterministic generator.
"""
from __future__ import annotations

from collections import defaultdict
from functools import lru_cache
from hashlib import sha256
import json
import os
from pathlib import Path
from secrets import SystemRandom
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, field_validator, model_validator
from app.assistance.contracts import StrictModel, Digest, _pairs, _nonfinite
from app.assistance.flags import load_assistance_flags
from app.assistance.state import AssistanceError

REVISION = "c3688f8a50482491ab3b71133ef3a6e19eed4acd696f3cead165d4d72a6886ac"
FILE = Path(__file__).with_name("question_bank_catalogue.json")
MAX_FILE_BYTES=2_000_000
MAX_EXCLUSIONS=256
BRANCHES={"calculus":"Calculus","algebra":"Algebra & functions","linear-algebra":"Linear algebra & geometry","statistics":"Probability & statistics","proofs":"Proofs & discrete maths","engineering":"Engineering mathematics"}
TIERS=("Easy","Standard","Challenge")
Slug=Annotated[str,StringConstraints(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$",max_length=80)]


def enabled():
    f=load_assistance_flags()
    return f.core and f.exact and f.checked and f.practice and os.getenv("ASSISTANCE_QUESTION_BANK","").strip().lower() in {"1","on","true","yes"}


class Query(StrictModel):
    schema_version:Literal[1]
    revision:Digest
    topic:Slug
    tier:Literal["Easy","Standard","Challenge"]
    count:Annotated[int,Field(ge=1,le=10)]
    exclude_ids:Annotated[list[Slug],Field(max_length=MAX_EXCLUSIONS)]
    @field_validator('schema_version',mode='before')
    @classmethod
    def version(cls,value):
        if type(value) is not int or value!=1:raise ValueError('Invalid bank request version.')
        return value
    @model_validator(mode="after")
    def unique(self):
        if len(set(self.exclude_ids))!=len(self.exclude_ids):
            raise ValueError("Duplicate exclusion.")
        return self


def parse(raw):
    return Query.model_validate(json.loads(raw.decode("utf-8"),object_pairs_hook=_pairs,parse_constant=_nonfinite))


def _unavailable():
    return AssistanceError(503,"QUESTION_BANK_UNAVAILABLE","The reviewed question bank is unavailable.")


def _read_pinned():
    try:
        if FILE.is_symlink() or not FILE.is_file(): raise ValueError()
        with FILE.open("rb") as handle: raw=handle.read(MAX_FILE_BYTES+1)
        if not raw or len(raw)>MAX_FILE_BYTES or sha256(raw).hexdigest()!=REVISION:
            raise ValueError()
        doc=json.loads(raw.decode("utf-8"),object_pairs_hook=_pairs,parse_constant=_nonfinite)
        if doc["schema"]!=1 or len(doc["questions"])>3000 or len(doc["topics"])>120: raise ValueError()
        topics={r["id"]:r for r in doc["topics"]}
        sources={r["id"]:r for r in doc["sources"]}
        questions={r["id"]:r for r in doc["questions"]}
        if len(topics)!=len(doc["topics"]) or len(sources)!=len(doc["sources"]) or len(questions)!=len(doc["questions"]):raise ValueError()
        if not questions or len({r["fingerprint"] for r in questions.values()})!=len(questions):raise ValueError()
        pools=defaultdict(list)
        for q in questions.values():
            t=topics[q["topic"]]
            if q["source_id"] not in sources or q["branch"]!=t["branch"] or q["branch"] not in BRANCHES or q["tier"] not in TIERS:
                raise ValueError()
            pools[(q["topic"],q["tier"])].append(q["id"])
        return topics,sources,questions,{k:tuple(v) for k,v in pools.items()}
    except (OSError,ValueError,TypeError,KeyError,UnicodeError) as e:
        raise _unavailable() from e


# Static content is immutable and pinned to this exact code revision. A
# cached index cannot certify a changed backing file at a later export check.
def _source_identity():
    try:
        if FILE.is_symlink() or not FILE.is_file():raise ValueError()
        st=FILE.stat()
        return (str(FILE),st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns,st.st_ctime_ns)
    except (OSError,ValueError) as error:raise _unavailable() from error


@lru_cache(maxsize=1)
def _index_at(identity):
    index=_read_pinned()
    if _source_identity()!=identity:raise _unavailable()
    return index


def _index():
    identity=_source_identity()
    index=_index_at(identity)
    if _source_identity()!=identity:raise _unavailable()
    return index


def catalogue():
    topics,sources,questions,pools=_index()
    # Content-only source summary for the teacher's separate library. No answer
    # data or instructor material appears in source metadata.
    source_summary=[]
    for key,source in sources.items():
        rows=[q for q in questions.values() if q["source_id"]==key]
        if not rows:raise _unavailable()
        source_summary.append({"id":key,"count":len(rows),"branches":{b:sum(q["branch"]==b for q in rows) for b in BRANCHES},
            "source":{"title":source["title"],"author":source["author"],"edition":source["edition"],"rights":source["rights"],"url":source["source_url"]}})
    return {"schema_version":1,"revision":REVISION,
        "count":len(questions),"sources":len(sources),"source_summary":source_summary,
        "branches":[{"id":branch,"title":title,"count":sum(q["branch"]==branch for q in questions.values())}
                    for branch,title in BRANCHES.items()],
        "topics":[{**row,"counts":{tier:len(pools.get((row["id"],tier),())) for tier in TIERS}}
                  for row in topics.values()],
        # Local-only matching index intentionally excludes every answer/solution.
        "matching":[{"id":q["id"],"topic":q["topic"],"expressions":list(q["match_expressions"])} for q in questions.values()]}


def examples_page(query):
    """Explicitly requested, answer-free complete premises for local review.
    The original catalogue/legacy matching shape remains unchanged."""
    topics,sources,questions,_=_index()
    if query.revision!=REVISION:raise AssistanceError(409,"QUESTION_BANK_CHANGED","The question bank changed. Reopen the library.")
    ids=sorted(i for i,q in questions.items() if query.topic is None or q["topic"]==query.topic)
    if (query.topic is not None and query.topic not in topics) or (query.after and query.after not in ids):
        raise AssistanceError(422,"QUESTION_BANK_INVALID_FILTER","Choose a known topic and page.")
    ids=[i for i in ids if i>query.after];rows=[]
    for i in ids[:query.limit]:
        q=questions[i];source=sources[q["source_id"]];rows.append({"id":i,"topic":q["topic"],"tier":q["tier"],"expressions":q["match_expressions"],"question":q["question"],"source":{"title":source["title"],"author":source["author"],"edition":source["edition"],"locator":q["locator"]}})
    return {"schema_version":1,"revision":REVISION,"examples":rows,"next":rows[-1]["id"] if len(ids)>query.limit else None}


def _eligible(query:Query):
    topics,sources,questions,pools=_index()
    if query.revision!=REVISION:
        raise AssistanceError(409,"QUESTION_BANK_CHANGED","The question bank changed. Reopen the library.")
    if query.topic not in topics or any(k not in questions for k in query.exclude_ids):
        raise AssistanceError(422,"QUESTION_BANK_INVALID_FILTER","Choose a known topic and difficulty.")
    excluded=set(query.exclude_ids)
    ids=[k for k in pools.get((query.topic,query.tier),()) if k not in excluded]
    return ids,sources,questions


def availability(query:Query):
    ids,_,_=_eligible(query)
    return {"schema_version":1,"revision":REVISION,"topic":query.topic,"tier":query.tier,"available":len(ids)}


def select(query:Query):
    ids,sources,questions=_eligible(query)
    chosen=SystemRandom().sample(ids,min(query.count,len(ids)))
    records=[]
    for k in chosen:
        q=questions[k];source=sources[q["source_id"]]
        records.append({"id":k,"question":list(q["question"]),"answer":list(q["answer"]),
          "verification":q["verification"],"review_note":q["review_note"],"locator":q["locator"],
          "source":{"title":source["title"],"author":source["author"],"edition":source["edition"],
                    "rights":source["rights"],"url":source["source_url"]}})
    return {"schema_version":1,"revision":REVISION,"topic":query.topic,"tier":query.tier,
        "requested":query.count,"available":len(ids),"questions":records}
