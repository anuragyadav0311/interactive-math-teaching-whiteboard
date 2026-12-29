"""Exact public bibliography/rights compiler; never a corpus ingester."""
from collections import Counter
import importlib.util
import json
import shutil
import pytest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location("compile_public_source_metadata",ROOT/"docs/question-bank/compile_public_sources.py")
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def test_pinned_source_identity_metadata_compiler_byte_exact_and_rights_complete():
    revision,rows=module.source_index()
    assert revision=='871c404a403d768635a330baf6950c6a2499aaa734e0e01bccdca1d14dbfd922'
    assert len(rows)==len({r['id'] for r in rows})==19
    assert module.compile_bytes()==module.OUTPUT.read_bytes()
    assert Counter(r['attribution']['license'] for r in rows)=={'public-domain-us':7,'public-domain-dedication':1,'CC-BY-3.0-HK':4,'CC-BY-SA-4.0':5,'CC-BY-1.0':1,'CC-BY-4.0':1}
    assert {r['id'] for r in rows if r['attribution']['translation']=='translated'}=={'schultz-rostock-signals-2025-v06'}
    for row in rows:
        assert set(row)=={'id','source','attribution'}
        assert set(row['source'])=={'title','author','edition','rights','url'}
        assert set(row['attribution'])=={'license','licenseUrl','version','translation'}
        assert row['attribution']['version']==row['source']['edition']
        assert row['source']['rights'] in module.RIGHTS


def test_unrecognized_license_refused_even_when_fixture_pack_and_manifest_rehashed(tmp_path,monkeypatch):
    old=module.B; new=tmp_path/'synthetic-pins';new.mkdir()
    for name in ('question_bank.py','question_bank_indexed.py','question_bank_catalogue.json','question_bank_index_manifest.json'):
        shutil.copyfile(old/name,new/name)
    shutil.copytree(old/'question_bank_packs',new/'question_bank_packs')
    manifest_file=new/'question_bank_index_manifest.json'
    doc=json.loads(manifest_file.read_text());ref=doc['packs'][-1]
    pack=new/'question_bank_packs'/ref['file']
    row=json.loads(pack.read_text());row['sources'][0]['rights']='Unreviewed synthetic license'
    raw=json.dumps(row,separators=(',',':')).encode();pack.write_bytes(raw)
    ref.update(bytes=len(raw),sha256=module.digest(raw))
    new_raw=json.dumps(doc,separators=(',',':')).encode();previous=module.digest(manifest_file.read_bytes());manifest_file.write_bytes(new_raw)
    runtime=new/'question_bank_indexed.py';runtime.write_text(runtime.read_text().replace(previous,module.digest(new_raw)))
    monkeypatch.setattr(module,'B',new)
    with pytest.raises(ValueError,match='Unknown public source license'):module.compile_bytes()
