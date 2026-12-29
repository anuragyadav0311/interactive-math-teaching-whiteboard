from pathlib import Path
from hashlib import sha256
import json
F=Path(__file__).with_name("source-excerpts.json")
SHA="b645cd85322e099dbf171e543ece9b63bb9474acb51ae34ffbec8238a70727a5"
def fixture():
    assert F.is_file() and not F.is_symlink()
    raw=F.read_bytes();assert sha256(raw).hexdigest()==SHA
    value=json.loads(raw);assert value["schema"]==1 and value["active"] is False
    assert [len(value[x]) for x in ("levin","active_multi","schultz")]==[24,9,5]
    return value
