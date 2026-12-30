"""Default-off, revisioned read-only reviewed question bank v2.

The index is built only from code-pinned, independently reviewed artifacts, in
a private temporary directory. No question data from the account DB, request,
pending curation DB or uploaded teacher material is an input to this builder.
"""
from __future__ import annotations

from dataclasses import dataclass
from copy import deepcopy
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory
from threading import Lock

from app.assistance import question_bank as legacy
from app.assistance.contracts import _pairs, _nonfinite
from app.assistance.reviewed_pack_store import (
    HEX, MAX_MATCH_PAGE, MAX_PACK_BYTES, PackError, SealedIndex, build,
    decode, pinned, slug,
)
from app.assistance.state import AssistanceError

REVISION = '871c404a403d768635a330baf6950c6a2499aaa734e0e01bccdca1d14dbfd922'
MANIFEST = Path(__file__).with_name('question_bank_index_manifest.json')
PACKS = Path(__file__).with_name('question_bank_packs')
BASE = 'base-544.json'
_LOGGER = logging.getLogger(__name__)
_LOCK = Lock()
_runtime = None


def enabled():
    return legacy.enabled() and os.getenv('ASSISTANCE_QUESTION_BANK_INDEXED', '').strip().lower() in {'1', 'on', 'true', 'yes'}


def _unavailable(stage):
    # Do not emit the exception, pack contents or filesystem path. The fixed
    # revision and phase identify the operator action without leaking data.
    _LOGGER.error("indexed_question_bank_unavailable revision=%s stage=%s", REVISION, stage)
    return AssistanceError(503, 'QUESTION_BANK_UNAVAILABLE', 'The reviewed indexed question bank is unavailable.')


def _changed():
    return AssistanceError(409, 'QUESTION_BANK_CHANGED', 'The question bank changed. Reopen the library.')


def _invalid():
    return AssistanceError(422, 'QUESTION_BANK_INVALID_FILTER', 'Choose a known topic, difficulty or page.')


@dataclass(frozen=True)
class Page:
    revision: str
    after: str
    limit: int
    branch: str | None = None
    topic: str | None = None


def parse_page(items, kind):
    """Use the raw multimap to reject duplicate and unknown query parameters."""
    filters = {'topics': {'branch'}, 'sources': set(), 'matching': {'topic'},'examples': {'topic'}}
    if kind not in filters:
        raise ValueError()
    values = {}
    for key, value in items:
        if key in values or key not in {'revision', 'after', 'limit'} | filters[kind]:
            raise ValueError()
        values[key] = value
    revision = values.get('revision', '')
    after = values.get('after', '')
    raw_limit = values.get('limit', '100')
    branch = values.get('branch')
    topic = values.get('topic')
    max_limit = MAX_MATCH_PAGE if kind in ('matching','examples') else 100
    if (not HEX.fullmatch(revision) or ('after' in values and not slug(after))
        or not re.fullmatch(r'[1-9][0-9]{0,2}', raw_limit)
        or not 1 <= int(raw_limit) <= max_limit
        or (branch is not None and branch not in legacy.BRANCHES)
        or (topic is not None and not slug(topic))):
        raise ValueError()
    return Page(revision, after, int(raw_limit), branch, topic)


def parse_select(raw):
    # Same exact bounded filters as v1; the explicitly different version is
    # required. No teacher excerpt, prompt, answer or arbitrary SQL accepted.
    doc = json.loads(raw.decode('utf-8'), object_pairs_hook=_pairs, parse_constant=_nonfinite)
    if type(doc) is not dict or type(doc.get('schema_version')) is not int or doc['schema_version'] != 2:
        raise ValueError()
    doc['schema_version'] = 1
    return legacy.Query.model_validate(doc)


@dataclass
class Runtime:
    directory: TemporaryDirectory
    index: SealedIndex
    meta: dict


def _build_runtime():
    directory = TemporaryDirectory(prefix='inkplot-reviewed-bank-')
    root = Path(directory.name)
    try:
        manifest = pinned(MANIFEST, REVISION, 100_000)
        doc = decode(manifest)
        if not isinstance(doc, dict) or not isinstance(doc.get('packs'), list):
            raise PackError('Invalid reviewed manifest')
        for row in doc['packs']:
            name = row['file']
            if not isinstance(name, str) or not re.fullmatch(r'[a-z0-9-]+\.json', name):
                raise PackError('Invalid reviewed pack path')
            source = legacy.FILE if name == BASE else PACKS / name
            if name == BASE and row['sha256'] != legacy.REVISION:
                raise PackError('Base catalogue revision differs')
            if name != BASE and PACKS.is_symlink():
                raise PackError('Unexpected pack directory')
            data = pinned(source, row['sha256'], MAX_PACK_BYTES, row['bytes'])
            with (root / name).open('xb') as handle:
                handle.write(data)
        with (root / 'manifest.json').open('xb') as handle:
            handle.write(manifest)
        path = root / 'reviewed.sqlite3'
        receipt = build(root / 'manifest.json', REVISION, path)
        index = SealedIndex.verify(path, receipt['db_sha256'], REVISION)
        with index.open() as store:
            meta = store.metadata(REVISION)
        # The validated SQLite now holds exact reviewed rows; do not retain
        # redundant copies of every input pack in the private temporary root.
        for row in doc['packs']:
            (root / row['file']).unlink()
        (root / 'manifest.json').unlink()
        # Compact immutable metadata; no matching index, questions or solutions.
        return Runtime(directory, index, {
            'schema_version': 2, 'revision': REVISION, 'count': meta['count'],
            'sources': len(meta['source_counts']), 'topics': meta['topic_count'],
            'branches': [{'id': k, 'title': name, 'count': meta['branch_counts'].get(k, 0)}
                         for k, name in legacy.BRANCHES.items()],
            'page_limits': {'topics': 100, 'sources': 100, 'matching': MAX_MATCH_PAGE},
        })
    except BaseException:
        directory.cleanup()
        raise


def _current():
    global _runtime
    # Request execution happens in a worker thread. Only one verified immutable
    # index is built per process, even under simultaneous first requests.
    with _LOCK:
        if _runtime is None:
            try:
                _runtime = _build_runtime()
            except (OSError, ValueError, TypeError, KeyError, UnicodeError, sqlite3.Error) as error:
                raise _unavailable("initialize") from error
        return _runtime


def catalogue():
    # Also verify the actual sealed read-only store when metadata is used as
    # a fresh export/handoff authority receipt. A cached revision alone is
    # not evidence that the indexed database still exists unchanged.
    runtime=_current()
    try:
        with runtime.index.open():return deepcopy(runtime.meta)
    except (OSError,PackError,sqlite3.Error) as error:
        raise _unavailable('seal') from error


def _open(revision):
    if revision != REVISION:
        raise _changed()
    try:
        return _current().index.open()
    except (OSError, PackError, sqlite3.Error) as error:
        raise _unavailable("seal") from error


def page(kind, query):
    with _open(query.revision) as store:
        try:
            if kind == 'topics':
                result = store.topic_page(query.revision, query.after, query.limit, query.branch)
            elif kind == 'sources':
                result = store.source_page(query.revision, query.after, query.limit)
            elif kind == 'matching':
                result = store.matching_page(query.revision, query.after, query.limit, query.topic)
            elif kind == 'examples':
                result = store.examples_page(query.revision, query.after, query.limit, query.topic)
            else:
                raise ValueError()
            return {'schema_version': 2, **result}
        except PackError as error:
            raise _invalid() from error
        except sqlite3.Error as error:
            raise _unavailable("query") from error


def select(query):
    with _open(query.revision) as store:
        try:
            result = store.retrieve(query.revision, query.topic, query.tier, query.count, query.exclude_ids)
            # Explicit topic/tier membership on each record lets the paged
            # client validate this receipt without downloading every matching
            # ID before ordinary retrieval.
            return {'schema_version': 2, **result,
                    'questions': [dict(q, topic=query.topic, tier=query.tier) for q in result['questions']]}
        except PackError as error:
            raise _invalid() from error
        except sqlite3.Error as error:
            raise _unavailable("query") from error


def availability(query):
    with _open(query.revision) as store:
        try:
            return {'schema_version':2,**store.availability(query.revision,query.topic,query.tier,query.exclude_ids)}
        except PackError as error:
            raise _invalid() from error
        except sqlite3.Error as error:
            raise _unavailable("query") from error
