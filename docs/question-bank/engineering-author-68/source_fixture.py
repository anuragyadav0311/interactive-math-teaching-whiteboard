"""Read the exact bounded source excerpts only; no network, model, or execution of source data."""
from pathlib import Path
from hashlib import sha256
import json
FIXTURE_SHA='7459d1bf666092bd2a2d3948d2ad6e349138665e6974310d4cbf45700cfc4cc1'

def load():
    path=Path(__file__).with_name('source-excerpts.json')
    if not path.is_file() or path.is_symlink():raise ValueError('Regular checked source fixture required')
    raw=path.read_bytes()
    if sha256(raw).hexdigest()!=FIXTURE_SHA:raise ValueError('Exact source fixture differs')
    doc=json.loads(raw)
    if sum(map(len,doc['source_rows'].values()))!=49:raise ValueError('Exact source unit inventory differs')
    return doc
