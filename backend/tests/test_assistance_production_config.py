"""S13 production practice opt-in must reach the existing private capability.

Render the canonical Compose with synthetic values and an explicitly empty
environment file, never start a service or use any real deployment settings.
A static assertion remains in every backend test run even if Compose is not
installed; the rendered gate records an explicit skip in that environment.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest
import yaml

from app.assistance.practice_jobs import enabled
from app.assistance import question_bank as legacy, question_bank_indexed as indexed
from api_helpers import auth_headers
from test_assistance_s1 import classroom


ROOT = Path(__file__).resolve().parents[2]
COMPOSE = ROOT / "docker-compose.prod.yml"
FLAGS = (
    "CORE", "EXACT", "CHECKED", "PLOT", "RECHECK", "PLACE",
    "HOSTED", "IMAGE", "INK", "TIDY", "PRACTICE",
    "QUESTION_BANK", "QUESTION_BANK_INDEXED",
)


def test_production_practice_explicit_default_off():
    environment = yaml.safe_load(COMPOSE.read_text())["services"]["backend"]["environment"]
    assert environment["ASSISTANCE_PRACTICE"] == "${ASSISTANCE_PRACTICE:-0}"


def _compose_command(env):
    # Existing standalone V2/OrbStack binary works without a user Docker
    # configuration. A system-installed Docker CLI plugin is the other route.
    standalone = shutil.which("docker-compose")
    docker = shutil.which("docker")
    candidates = ([standalone] if standalone else [], [docker, "compose"] if docker else [])
    for cmd in candidates:
        if cmd and subprocess.run(
            [*cmd, "version"], env=env, cwd=ROOT, capture_output=True, timeout=10,
        ).returncode == 0:
            return cmd
    pytest.skip("Docker Compose CLI unavailable in the sterile test environment; static guard still runs.")


@pytest.mark.parametrize(
    "practice,core,exact,checked,expected",
    [
        (None, None, None, None, False),
        (None, "1", "1", "1", False),
        ("", "1", "1", "1", False),
        ("0", "1", "1", "1", False),
        ("1", "1", "1", "1", True),
        ("1", "0", "1", "1", False),
        ("1", "1", "0", "1", False),
        ("1", "1", "1", "0", False),
    ],
)
def test_rendered_private_practice_passthrough(tmp_path, monkeypatch, practice, core, exact, checked, expected):
    env = {
        "PATH": os.defpath,
        "HOME": str(tmp_path),
        "DOCKER_CONFIG": str(tmp_path),
        "POSTGRES_PASSWORD": "synthetic_config_only_not_a_real_password",
        "JWT_SECRET_KEY": "synthetic_config_only_not_a_real_signing_key_1234567890",
        "APP_PUBLIC_BASE_URL": "https://inkplot-test.invalid",
        "CORS_ORIGINS": "https://inkplot-test.invalid",
    }
    selected = {"PRACTICE": practice, "CORE": core, "EXACT": exact, "CHECKED": checked}
    env.update({"ASSISTANCE_" + name: value for name, value in selected.items() if value is not None})
    cmd = _compose_command(env)
    result = subprocess.run(
        [*cmd, "--env-file", os.devnull, "-f", str(COMPOSE), "config", "--format", "json"],
        env=env, cwd=ROOT, capture_output=True, text=True, check=True, timeout=20,
    )
    rendered = json.loads(result.stdout)["services"]["backend"]["environment"]
    assert rendered["ASSISTANCE_PRACTICE"] == (practice or "0")
    for name in ("CORE", "EXACT", "CHECKED"):
        assert rendered["ASSISTANCE_" + name] == (selected[name] or "0")
    # Apply only the exact rendered feature flags to the actual existing
    # private-practice runtime predicate. Never carry real service variables.
    for name in FLAGS:
        key = "ASSISTANCE_" + name
        monkeypatch.delenv(key, raising=False)
        if key in rendered:
            monkeypatch.setenv(key, rendered[key])
    assert enabled() is expected


def test_production_question_bank_indexed_explicit_default_off():
    compose = yaml.safe_load(COMPOSE.read_text())["services"]["backend"]
    assert compose["environment"]["ASSISTANCE_QUESTION_BANK"] == "${ASSISTANCE_QUESTION_BANK:-0}"
    assert compose["environment"]["ASSISTANCE_QUESTION_BANK_INDEXED"] == "${ASSISTANCE_QUESTION_BANK_INDEXED:-0}"
    assert compose["build"]["args"]["VITE_INKPLOT_ASSISTANCE_UI"] == "${VITE_INKPLOT_ASSISTANCE_UI:-0}"
    sample = (ROOT / ".env.example").read_text().splitlines()
    assert sample.count("ASSISTANCE_QUESTION_BANK_INDEXED=0") == 1


@pytest.mark.parametrize("case,enabled_flags,ui,bank_version", [
    ("all-off", (), "0", 0),
    ("indexed-alone", ("QUESTION_BANK_INDEXED",), "0", 0),
    ("practice-only", ("CORE", "EXACT", "CHECKED", "PRACTICE"), "1", 0),
    ("legacy", ("CORE", "EXACT", "CHECKED", "PRACTICE", "QUESTION_BANK"), "1", 1),
    ("indexed", ("CORE", "EXACT", "CHECKED", "PRACTICE", "QUESTION_BANK", "QUESTION_BANK_INDEXED"), "1", 2),
])
def test_rendered_production_bank_capabilities(
    tmp_path, monkeypatch, client, classroom, case, enabled_flags, ui, bank_version,
):
    env = {"PATH": os.defpath, "HOME": str(tmp_path), "DOCKER_CONFIG": str(tmp_path),
        "POSTGRES_PASSWORD": "synthetic_config_only_not_a_real_password",
        "JWT_SECRET_KEY": "synthetic_config_only_not_a_real_signing_key_1234567890",
        "APP_PUBLIC_BASE_URL": "https://inkplot-test.invalid", "CORS_ORIGINS": "https://inkplot-test.invalid",
        "VITE_INKPLOT_ASSISTANCE_UI": ui}
    env.update({"ASSISTANCE_" + name: "1" for name in enabled_flags})
    cmd = _compose_command(env)
    out = subprocess.run([*cmd, "--env-file", os.devnull, "-f", str(COMPOSE), "config", "--format", "json"],
                         env=env, cwd=ROOT, capture_output=True, text=True, check=True, timeout=20)
    backend = json.loads(out.stdout)["services"]["backend"]
    assert backend["build"]["args"]["VITE_INKPLOT_ASSISTANCE_UI"] == ui
    assert "VITE_INKPLOT_ASSISTANCE_UI" not in backend["environment"]
    for name in FLAGS:
        key = "ASSISTANCE_" + name
        monkeypatch.delenv(key, raising=False)
        assert backend["environment"][key] == ("1" if name in enabled_flags else "0"), case
        monkeypatch.setenv(key, backend["environment"][key])
    monkeypatch.setattr(indexed, "_runtime", None)
    owner, room, writer, viewer, outsider, *_ = classroom
    base = f"/rooms/{room['room_code']}/assistance/v1/"
    headers = auth_headers(owner["access_token"])
    v1 = base + "question-bank"
    v2 = v1 + "/v2"
    try:
        cap = client.get(base + "practice", headers=headers)
        if case in {"all-off", "indexed-alone"}:
            assert cap.status_code == 503
        else:
            expected = {"schema_version": 1, "practice": True}
            if bank_version: expected["question_bank"] = True
            if bank_version == 2: expected["question_bank_indexed"] = True
            assert cap.status_code == 200 and cap.json() == expected
        for actor, status in [(writer, 403), (viewer, 403), (outsider, 404)]:
            h = auth_headers(actor["access_token"])
            assert client.get(v1, headers=h).status_code == status
            assert client.get(v2, headers=h).status_code == status
        expected_legacy = len(json.loads(legacy.FILE.read_bytes())["questions"])
        result = client.get(v1, headers=headers)
        if bank_version:
            assert result.status_code == 200 and result.json()["count"] == expected_legacy
        else:
            assert result.status_code == 503
        result = client.get(v2, headers=headers)
        if bank_version == 2:
            assert result.status_code == 200
            counts = json.loads(indexed.MANIFEST.read_bytes())["packs"]
            assert result.json()["revision"] == indexed.REVISION
            assert result.json()["count"] == sum(r["count"] for r in counts)
            documents = [json.loads((legacy.FILE if r["file"] == indexed.BASE else indexed.PACKS / r["file"]).read_bytes()) for r in counts]
            assert result.json()["topics"] == len({row["id"] for doc in documents for row in doc["topics"]})
            assert result.json()["sources"] == len({row["id"] for doc in documents for row in doc["sources"]})
            # A v2 page and selection obtained before a rollback do not stay usable.
            page = client.get(v2+"/topics", headers=headers, params={"revision": indexed.REVISION, "limit": 1})
            assert page.status_code == 200
            query={"schema_version":2,"revision":indexed.REVISION,"topic":"powers","tier":"Challenge","count":5,"exclude_ids":[]}
            assert client.post(v2,headers=headers,json=query).status_code == 200
            monkeypatch.setenv("ASSISTANCE_QUESTION_BANK_INDEXED", "0")
            assert client.get(base+"practice",headers=headers).json() == {"schema_version":1,"practice":True,"question_bank":True}
            assert client.get(v2+"/topics",headers=headers,params={"revision":indexed.REVISION}).status_code == 503
            assert client.post(v2,headers=headers,json=query).status_code == 503
            assert client.get(v1,headers=headers).json()["count"] == expected_legacy
        else:
            assert result.status_code == 503 and indexed._runtime is None
    finally:
        if indexed._runtime is not None: indexed._runtime.directory.cleanup()


def test_bundled_database_transport_stays_private_and_explicit():
    doc = yaml.safe_load(COMPOSE.read_text())
    database = doc['networks']['database']
    postgres = doc['services']['postgres']
    backend = doc['services']['backend']['environment']
    assert database['internal'] is True
    assert database['ipam']['config'][0]['subnet'] == '${INKPLOT_DATABASE_SUBNET:-172.30.92.0/29}'
    assert postgres['networks']['database']['ipv4_address'] == '${INKPLOT_DATABASE_IP:-172.30.92.2}'
    assert 'ports' not in postgres and 'ports' not in doc['services']['backend']
    assert backend['DB_ALLOW_LOCAL_PLAINTEXT'] == '${DB_ALLOW_LOCAL_PLAINTEXT:-0}'
    assert (ROOT/'.env.example').read_text().splitlines().count('DB_ALLOW_LOCAL_PLAINTEXT=0') == 1


@pytest.mark.parametrize('override,local_opt_in,expected', [
    (None, '0', False),  # actual stock Compose default is intentionally fail-closed
    (None, '1', True),   # explicit same-host internal literal only
    ('postgresql+psycopg://fixture:synthetic@db.example.invalid/db', '1', False),
    ('postgresql+psycopg://fixture:synthetic@203.0.113.7/db', '1', False),
    ('postgresql+psycopg://fixture:synthetic@172.29.200.2/db?sslmode=disable', '1', False),
    ('postgresql+psycopg://fixture:synthetic@db.example.invalid/db?sslmode=require', '0', True),
    ('postgresql+psycopg://fixture:synthetic@db.example.invalid/db?sslmode=verify-full&sslrootcert=/fixture/ca.crt', '0', True),
])
def test_rendered_production_database_transport_preserves_tls_guard(tmp_path,monkeypatch,override,local_opt_in,expected):
    from sqlalchemy.engine import make_url
    from app.core.config import ConfigurationError
    from app.database.session import _validate_postgres_url
    env={'PATH':os.defpath,'HOME':str(tmp_path),'DOCKER_CONFIG':str(tmp_path),
         'POSTGRES_PASSWORD':'synthetic_only_not_real','JWT_SECRET_KEY':'synthetic_only_not_real_12345678901234567890',
         'APP_PUBLIC_BASE_URL':'https://inkplot-test.invalid','INKPLOT_DATABASE_SUBNET':'172.29.200.0/29','INKPLOT_DATABASE_IP':'172.29.200.2'}
    if local_opt_in=='1':env['DB_ALLOW_LOCAL_PLAINTEXT']='1'
    if override:env['INKPLOT_DATABASE_URL']=override
    out=subprocess.run([*_compose_command(env),'--env-file',os.devnull,'-f',str(COMPOSE),'config','--format','json'],env=env,cwd=ROOT,capture_output=True,text=True,check=True,timeout=20)
    actual=json.loads(out.stdout)
    backend=actual['services']['backend']['environment']
    assert backend['DB_ALLOW_LOCAL_PLAINTEXT']==local_opt_in
    assert actual['networks']['database']['internal'] is True
    assert actual['services']['postgres']['networks']['database']['ipv4_address']=='172.29.200.2'
    if override:assert backend['DATABASE_URL']==override
    else:assert make_url(backend['DATABASE_URL']).host=='172.29.200.2' and not make_url(backend['DATABASE_URL']).query
    monkeypatch.setenv('DB_ALLOW_LOCAL_PLAINTEXT',backend['DB_ALLOW_LOCAL_PLAINTEXT'])
    if expected:_validate_postgres_url(make_url(backend['DATABASE_URL']),'production')
    else:
        with pytest.raises(ConfigurationError):_validate_postgres_url(make_url(backend['DATABASE_URL']),'production')


def test_existing_secure_proxy_ci_override_still_requires_verified_tls(tmp_path,monkeypatch):
    from sqlalchemy.engine import make_url
    from app.database.session import _validate_postgres_url
    env={'PATH':os.defpath,'HOME':str(tmp_path),'DOCKER_CONFIG':str(tmp_path),
         'POSTGRES_PASSWORD':'synthetic_only_not_real','JWT_SECRET_KEY':'synthetic_only_not_real_12345678901234567890',
         'APP_PUBLIC_BASE_URL':'https://inkplot-test.invalid','INKPLOT_PROXY_TLS_DIR':str(tmp_path)}
    fixture=ROOT/'e2e/docker-compose.production-ci.yml'
    out=subprocess.run([*_compose_command(env),'--env-file',os.devnull,'-f',str(COMPOSE),'-f',str(fixture),'config','--format','json'],env=env,cwd=ROOT,capture_output=True,text=True,check=True,timeout=20)
    document=json.loads(out.stdout)
    runtime=document['services']['backend']['environment']
    url=make_url(runtime['DATABASE_URL'])
    assert url.host=='postgres' and url.query['sslmode']=='verify-full' and url.query['sslrootcert']=='/fixture-ca/ca.crt'
    assert runtime['DB_ALLOW_LOCAL_PLAINTEXT']=='0' and 'ports' not in document['services']['postgres']
    monkeypatch.setenv('DB_ALLOW_LOCAL_PLAINTEXT','0')
    _validate_postgres_url(url,'production')
