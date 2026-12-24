"""M9 S1 negative contract tests and actual disposable room isolation.

No provider, solver, image decoder, production data, or test seeding endpoint.
The in-process store is filled directly with a trusted synthetic reading only
to exercise the real status/cancel transport ahead of S2–S5.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from uuid import uuid4

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError
import pytest

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from ws_helpers import room_socket, receive_json_within

from app.assistance.access import AccessIdentity, authorize_live_owner
from app.assistance.contracts import InterpretRequest, ProposedReading, ReadingReady, RequestEnvelope, OutcomeAdapter
from app.assistance.flags import AssistanceFlags, load_assistance_flags
from app.assistance.state import AssistanceError, AssistanceStore, PrivateScope
from app.database import session

CANARY = "PRIVATE_ASSISTANCE_CANARY_SYNTHETIC_4b61c3"
SCOPE_A = "a" * 64
SCOPE_B = "b" * 64
FLAGS = AssistanceFlags(core=True)


def payload(scope=SCOPE_A, *, request_id=None, text=CANARY):
    return {
        "schema_version": 1, "kind": "interpret",
        "request_id": request_id or uuid4().hex, "tab_scope": scope,
        "input_revision": 1,
        "source": {"kind": "typed", "origin": "synthetic", "source_version": 1, "text": text},
        "operation": "solve", "variables": ["x"], "domain": {"kind": "reals"},
        "assumptions": [], "units": [],
    }


def lookup(snapshot, scope=SCOPE_A, kind="status"):
    return {"schema_version": 1, "kind": kind, "request_id": snapshot.request_id,
            "job_id": snapshot.job_id, "tab_scope": scope,
            "input_revision": snapshot.input_revision}


def reading():
    return ReadingReady(status="reading_ready", reading=ProposedReading(
        operation="solve", variables=["x"], domain={"kind": "reals"},
        assumptions=[], units=[], expressions=[CANARY], uncertain_spans=[],
    ))


def authorized_scope(owner, room, scope=SCOPE_A):
    with session.SessionLocal() as db:
        auth = authorize_live_owner(db, room["id"], HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=owner["access_token"]))
    return PrivateScope.from_access(auth, scope)


def call(client, room, actor, kind, body):
    headers = auth_headers(actor["access_token"]) if actor else {}
    return client.post(f"/rooms/{room['room_code']}/assistance/v1/{kind}", json=body, headers=headers)


def admit(client, room, owner, user, *, write=False):
    assert join_with_invite(client, room["room_code"], owner["access_token"], user["access_token"]).status_code == 200
    path = f"/rooms/{room['room_code']}/members/{user['user']['id']}"
    assert client.post(path + "/admit", headers=auth_headers(owner["access_token"])).status_code == 200
    if write:
        assert client.patch(path + "/permissions", headers=auth_headers(owner["access_token"]),
                            json={"can_write": True, "can_highlight": True}).status_code == 200
    return path


@pytest.fixture
def classroom(client):
    owner = register_account(client, name="Synthetic host", email="s1host@example.com")
    room = create_room(client, owner["access_token"])
    writer = register_account(client, name="Synthetic writer", email="s1writer@example.com")
    viewer = register_account(client, name="Synthetic viewer", email="s1viewer@example.com")
    outsider = register_account(client, name="Synthetic outsider", email="s1outsider@example.com")
    writer_path = admit(client, room, owner, writer, write=True)
    admit(client, room, owner, viewer)
    return owner, room, writer, viewer, outsider, writer_path


def enable(monkeypatch):
    monkeypatch.setenv("ASSISTANCE_CORE", "true")


def test_flags_default_off_and_subflags_cannot_enable_core(monkeypatch):
    for name in ("CORE", "HOSTED", "IMAGE", "INK", "PRACTICE", "EXACT", "CHECKED"):
        monkeypatch.delenv("ASSISTANCE_" + name, raising=False)
    assert load_assistance_flags() == AssistanceFlags()
    for name in ("HOSTED", "IMAGE", "INK", "PRACTICE"):
        monkeypatch.setenv("ASSISTANCE_" + name, "1")
    assert load_assistance_flags() == AssistanceFlags()
    enable(monkeypatch)
    assert load_assistance_flags() == AssistanceFlags(True, True, True, True, True)


def test_route_auth_before_body_and_disabled_never_admits(client, classroom, monkeypatch):
    owner, room, writer, viewer, outsider, path = classroom
    monkeypatch.delenv("ASSISTANCE_CORE", raising=False)
    data = payload()
    for actor, code in [(None, 401), (writer, 403), (viewer, 403), (outsider, 404), (owner, 503)]:
        res = call(client, room, actor, "interpret", data)
        assert res.status_code == code, res.text
        assert CANARY not in res.text and res.headers["cache-control"] == "private, no-store"
    assert client.app.state.assistance_store.count == 0
    # Removing a real admitted writer doesn't reveal the private route/room.
    assert client.delete(path, headers=auth_headers(owner["access_token"])).status_code == 204
    assert call(client, room, writer, "interpret", data).status_code == 404

    # Core flag is not a provider or solver. Oversized/invalid data isn't
    # consumed while off, and neither successful HTTP response nor job exists.
    url = f"/rooms/{room['id']}/assistance/v1/interpret"
    res = client.post(url, content=b"x" * 90000, headers=auth_headers(owner["access_token"]))
    assert res.status_code == 503
    assert client.app.state.assistance_store.count == 0


@pytest.mark.parametrize("alter", [
    lambda p: p.update(unknown=CANARY),
    lambda p: p.update(schema_version=2),
    lambda p: p.update(input_revision=True),
    lambda p: p.update(tab_scope="weak"),
    lambda p: p.update(variables=["x", "x"]),
    lambda p: p.update(domain={"kind": "reals", "room_id": "other"}),
    lambda p: p["source"].update(room_id="other"),
    lambda p: p["source"].update(text="x" * 2001),
    lambda p: p["source"].update(kind="unknown"),
    lambda p: p.update(verified=True),
    lambda p: p.update(room_id="owner-claimed"),
    lambda p: p.update(board_id="attacker"),
])
def test_strict_private_contract_does_not_echo_invalid_input(client, classroom, monkeypatch, alter, caplog):
    owner, room, *_ = classroom
    enable(monkeypatch)
    data = payload()
    alter(data)
    res = call(client, room, owner, "interpret", data)
    assert res.status_code == 422, res.text
    assert CANARY not in res.text and CANARY not in caplog.text
    assert res.headers["cache-control"] == "private, no-store"
    assert client.app.state.assistance_store.count == 0


def test_enabled_unconnected_actions_and_body_bounds(client, classroom, monkeypatch):
    owner, room, *_ = classroom
    enable(monkeypatch)
    base = payload()
    target = {"request_id": uuid4().hex, "job_id": uuid4().hex, "input_revision": 1}
    confirmed = reading().reading.model_dump(mode="json")
    actions = {
        "interpret": base,
        "verify": {**base, "kind": "verify", "target": target, "confirmed_reading": confirmed},
        "recheck": {**base, "kind": "recheck", "target": target, "reason": "calculation"},
        "place": {"schema_version": 1, "kind": "place", "request_id": uuid4().hex,
                  "tab_scope": SCOPE_A, "target": target, "projection": {"kind": "graph"}},
    }
    for kind, data in actions.items():
        res = call(client, room, owner, kind, data)
        assert res.status_code == 503, (kind, res.text)
        assert res.json()["detail"]["code"] == "ASSISTANCE_UNAVAILABLE"
    url = f"/rooms/{room['id']}/assistance/v1/interpret"
    headers = {**auth_headers(owner["access_token"]), "Content-Type": "application/json"}
    assert client.post(url, content=b'"'+b'x'*90000+b'"', headers=headers).status_code == 413
    assert client.post(url, content=b'{"broken":', headers=headers).status_code == 422
    assert client.post(url, content=b'{"x":1,"x":2}', headers=headers).status_code == 422
    assert client.post(url, content=b'{}', headers={**headers, "Content-Encoding": "gzip"}).status_code == 415
    assert client.app.state.assistance_store.count == 0


def test_private_real_http_status_cancel_cross_room_and_tab(client, classroom, monkeypatch):
    owner, room, writer, viewer, outsider, _ = classroom
    enable(monkeypatch)
    scope = authorized_scope(owner, room)
    store = client.app.state.assistance_store
    request = InterpretRequest.model_validate(payload())
    snapshot, created = store.begin(scope, request)
    assert created
    target = snapshot.target()
    assert store.finish(scope, target, reading(), lambda: scope).outcome.status == "reading_ready"
    real = call(client, room, owner, "status", lookup(snapshot))
    assert real.status_code == 200 and CANARY in real.text
    assert real.headers["cache-control"] == "private, no-store"
    assert call(client, room, owner, "status", lookup(snapshot, SCOPE_B)).status_code == 404
    room2 = create_room(client, owner["access_token"], name="Separate owner room")
    assert call(client, room2, owner, "status", lookup(snapshot)).status_code == 404
    for actor, code in [(writer, 403), (viewer, 403), (outsider, 404), (None, 401)]:
        assert call(client, room, actor, "status", lookup(snapshot)).status_code == code
    cancelled = call(client, room, owner, "cancel", lookup(snapshot, kind="cancel"))
    assert cancelled.status_code == 200 and cancelled.json()["outcome"]["status"] == "cancelled"
    assert CANARY not in cancelled.text
    assert call(client, room, owner, "cancel", lookup(snapshot, kind="cancel")).json() == cancelled.json()
    assert store.finish(scope, target, reading(), lambda: scope) is None
    assert CANARY not in call(client, room, owner, "status", lookup(snapshot)).text


def test_expiry_idempotency_bounded_cleanup_and_stale_completion():
    clock = [100.0]
    store = AssistanceStore(clock=lambda: clock[0], utcnow=lambda: datetime(2026,1,1,tzinfo=timezone.utc)+timedelta(seconds=clock[0]), capacity=2, flags=lambda: FLAGS)
    scope = PrivateScope.from_access(AccessIdentity("u1", "r1", 0), SCOPE_A)
    request = InterpretRequest.model_validate(payload())
    snap, created = store.begin(scope, request)
    assert created
    replay, created = store.begin(scope, request)
    assert replay == snap and not created
    altered = InterpretRequest.model_validate({**request.model_dump(), "source": {"kind":"typed","origin":"synthetic","source_version":1,"text":"different"}})
    with pytest.raises(AssistanceError) as conflict:
        store.begin(scope, altered)
    assert conflict.value.status == 409
    with pytest.raises(AssistanceError) as competing:
        store.begin(scope, InterpretRequest.model_validate(payload()))
    assert competing.value.status == 429
    two = PrivateScope.from_access(AccessIdentity("u1", "r2", 0), SCOPE_A)
    store.begin(two, InterpretRequest.model_validate(payload()))
    with pytest.raises(AssistanceError) as full:
        store.begin(PrivateScope.from_access(AccessIdentity("u2","r3",0),SCOPE_A), InterpretRequest.model_validate(payload()))
    assert full.value.status == 429 and store.count == 2
    clock[0] += 900
    with pytest.raises(AssistanceError) as expired:
        store.status(scope, snap.target())
    assert expired.value.status == 404
    assert store.count == 0
    # An old completion cannot revive its expired or re-used request ID.
    newer, _ = store.begin(scope, request)
    assert newer.job_id != snap.job_id
    assert store.finish(scope, snap.target(), reading(), lambda: scope) is None


@pytest.mark.parametrize("retire", ["end", "logout"])
def test_real_authority_rechecked_after_async_barrier(client, classroom, monkeypatch, retire):
    owner, room, *_ = classroom
    enable(monkeypatch)
    scope = authorized_scope(owner, room)
    store = client.app.state.assistance_store
    snap, _ = store.begin(scope, InterpretRequest.model_validate(payload()))
    if retire == "end":
        res = client.post(f"/rooms/{room['id']}/end/prepare", headers=auth_headers(owner["access_token"]))
        assert res.status_code == 200
    else:
        assert client.post("/auth/logout", headers=auth_headers(owner["access_token"])).status_code == 200
    # Same actual live-owner check a future asynchronous completion must call,
    # with a fresh DB session and original credentials; don't capture old Room.
    assert store.finish(scope, snap.target(), reading(), lambda: authorized_scope(owner, room)) is None
    assert store.count == 0
    res = call(client, room, owner, "status", lookup(snap))
    assert res.status_code in (401,409)
    assert CANARY not in res.text


def test_disable_kill_switch_discards_existing_pending_and_late_result(client, classroom, monkeypatch):
    owner, room, *_ = classroom
    enable(monkeypatch)
    scope = authorized_scope(owner, room)
    store = client.app.state.assistance_store
    snap, _ = store.begin(scope, InterpretRequest.model_validate(payload()))
    monkeypatch.setenv("ASSISTANCE_CORE", "0")
    assert call(client, room, owner, "status", lookup(snap)).status_code == 503
    assert store.count == 0
    assert store.finish(scope, snap.target(), reading(), lambda: scope) is None


def test_private_canary_stays_out_of_real_peer_frames_lesson_and_logs(client, classroom, monkeypatch, caplog):
    owner, room, writer, viewer, *_ = classroom
    enable(monkeypatch)
    h = auth_headers(owner["access_token"])
    url = f"/rooms/{room['room_code']}/lesson"
    initial = client.put(url, headers=h, json={"elements":[], "equations": [], "notes":"ordinary synthetic notes","base_revision":0})
    assert initial.status_code == 200
    before = client.get(url, headers=h).json()
    frames = []
    def until(ws, kind):
        for _ in range(30):
            msg = receive_json_within(ws)
            frames.append(msg)
            if msg.get("type") == kind:
                return msg
        pytest.fail(f"missing actual {kind} frame")
    with room_socket(client, room["room_code"], owner["access_token"]) as host_ws:
        until(host_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], viewer["access_token"]) as peer_ws:
            until(peer_ws, "BOARD_SNAPSHOT")
            scope = authorized_scope(owner, room)
            st = client.app.state.assistance_store
            snap, _ = st.begin(scope, InterpretRequest.model_validate(payload()))
            assert st.finish(scope, snap.target(), reading(), lambda: authorized_scope(owner, room)) is not None
            status = call(client, room, owner, "status", lookup(snap))
            assert CANARY in status.text
            assert call(client, room, viewer, "status", lookup(snap)).status_code == 403
            # Same-account separate tab knows the draft IDs but has its own
            # unpredictable in-memory scope; it must not see the private read.
            assert call(client, room, owner, "status", lookup(snap, SCOPE_B)).status_code == 404
            assert call(client, room, owner, "cancel", lookup(snap, kind="cancel")).status_code == 200
            host_ws.send_json({"type":"CURSOR_MOVE", "roomId":room["room_code"], "payload":{"x":12,"y":34}})
            assert until(peer_ws, "CURSOR_UPDATE")["payload"]["x"] == 12
    after = client.get(url, headers=h).json()
    assert before == after
    assert CANARY not in json.dumps(frames) and CANARY not in json.dumps(after)
    assert CANARY not in caplog.text and snap.job_id not in caplog.text and snap.request_id not in caplog.text
    assert CANARY not in str(status.request.url)


def test_model_proposal_cannot_assert_verification_or_board_authority():
    data = reading().reading.model_dump(mode="json")
    for key,value in [("verified",True),("room_id","r1"),("authorization","owner"),("board_id","y"),("place",True),("html","<svg/>")]:
        with pytest.raises(ValidationError):
            ProposedReading.model_validate({**data,key:value})


def test_tagged_envelope_cannot_parse_unknown_action():
    with pytest.raises(ValidationError):
        RequestEnvelope.validate_python({**payload(),"kind":"other"})


@pytest.mark.parametrize("retire", ["clear", "end_reopen", "delete", "delete_lesson"])
def test_actual_committed_room_lifecycle_retires_private_work(client, classroom, monkeypatch, retire):
    owner, room, *_ = classroom
    enable(monkeypatch)
    scope = authorized_scope(owner, room)
    st = client.app.state.assistance_store
    snap, _ = st.begin(scope, InterpretRequest.model_validate(payload()))
    h = auth_headers(owner["access_token"])
    if retire == "clear":
        from ws_helpers import receive_until_type
        with room_socket(client, room["room_code"], owner["access_token"]) as ws:
            receive_until_type(ws, "BOARD_SNAPSHOT")
            ws.send_json({"type":"BOARD_CLEAR", "payload":{"operationId":"private-draft-clear", "baseRevision":0}})
            assert receive_until_type(ws, "BOARD_ACK")["payload"]["applied"]
    elif retire == "end_reopen":
        assert client.post(f"/rooms/{room['id']}/end/prepare", headers=h).status_code == 200
        assert client.post(f"/rooms/{room['id']}/end/cancel", headers=h).status_code == 200
    elif retire == "delete_lesson":
        assert client.put(f"/rooms/{room['id']}/lesson",headers=h,json={"elements":[],"equations":[],"notes":"","base_revision":0}).status_code==200
        assert client.delete(f"/rooms/{room['id']}/lesson",headers=h).status_code==204
    else:
        # Existing live-room deletion protection remains unchanged.
        assert client.delete(f"/rooms/{room['id']}", headers=h).status_code == 409
        assert client.post(f"/rooms/{room['id']}/end",headers=h).status_code == 200
        assert client.delete(f"/rooms/{room['id']}", headers=h).status_code == 204
    assert st.count == 0
    assert st.finish(scope, snap.target(), reading(), lambda: authorized_scope(owner, room)) is None
    assert call(client, room, owner, "status", lookup(snap)).status_code == 404


def test_recheck_supersedes_immutable_previous_draft_and_bad_revision_conflicts():
    store = AssistanceStore(flags=lambda:FLAGS)
    scope = PrivateScope.from_access(AccessIdentity("u1","r1",0), SCOPE_A)
    data = payload()
    old, _ = store.begin(scope, InterpretRequest.model_validate(data))
    store.finish(scope, old.target(), reading(), lambda:scope)
    from app.assistance.contracts import RecheckRequest
    changed = {**payload(), "kind":"recheck", "target":old.target().model_dump(), "reason":"reading",
               "source": {"kind":"typed","origin":"synthetic","source_version":2,"text":"corrected"}}
    with pytest.raises(AssistanceError) as stale:
        store.begin(scope, RecheckRequest.model_validate(changed))
    assert stale.value.status == 409
    corrected, _ = store.begin(scope, RecheckRequest.model_validate({**changed,"input_revision":2}))
    assert store.status(scope,old.target()).outcome.status == "stale"
    assert store.finish(scope,old.target(),reading(),lambda:scope) is None
    assert store.finish(scope,corrected.target(),reading(),lambda:scope).outcome.status == "reading_ready"


def test_invalid_completion_does_not_occupy_active_slot():
    store = AssistanceStore(flags=lambda:FLAGS)
    scope = PrivateScope.from_access(AccessIdentity("u1","r1",0), SCOPE_A)
    snap,_=store.begin(scope, InterpretRequest.model_validate(payload()))
    invalid = reading()
    invalid.reading.expressions.append("x" * 2001)  # S2 permits exact questions up to 2000; plot text stays capped at 512
    out = store.finish(scope,snap.target(),invalid,lambda:scope)
    assert out.outcome.status == "error"
    assert CANARY not in out.model_dump_json()
    assert store.begin(scope, InterpretRequest.model_validate(payload()))[1]


def test_claim_checks_are_distinct_from_ocr_and_receipts_are_mandatory():
    common = {"claim_id":"claim_exact_123456", "check_type":"completeness", "exclusions":[], "units":[]}
    exact = {"status":"exact_checked", "reading":reading().reading.model_dump(mode="json"),
             "claims":[{**common,"kind":"exact_set","set_kind":"finite","roots":[{"value":"2","multiplicity":1}]}],
             "steps":[{"explanation":"Synthetic verified transform","before":"x-2=0","after":"x=2","claim_ids":[common["claim_id"]]}],
             "receipts":[{"check_id":"receipt_exact_123456", "claim_id":common["claim_id"],"check_type":"completeness","engine_version":"synthetic-v1"}],
             "plot":None}
    assert OutcomeAdapter.validate_python(exact).status == "exact_checked"
    for invalid in (
        {**exact,"receipts":[]},
        {**exact,"receipts":[{**exact["receipts"][0],"claim_id":"nonexistent_123456"}]},
        {**exact,"receipts":[{**exact["receipts"][0],"check_type":"plot_validation"}]},
        {**exact,"claims":[{**exact["claims"][0],"roots":[]}]},
        {**exact,"claims":[{**exact["claims"][0],"check_type":"numerical_bound"}]},
        {**exact,"steps":[{**exact["steps"][0],"claim_ids":["nonexistent_123456"]}]},
        {**exact,"verified":True},
        {"status":"plot_only","reading":exact["reading"],"plot":{"kind":"2d","orientation":"y=f(x)","expressions":["x"],"domain":{"min":1,"max":0},"exclusions":[]},"receipts":[]},
    ):
        with pytest.raises(ValidationError):
            OutcomeAdapter.validate_python(invalid)


def test_private_queries_and_correlation_header_never_carry_canary(client,classroom,monkeypatch,caplog):
    owner,room,*_=classroom
    enable(monkeypatch)
    from app.core.http_hardening import redact
    url = f"/rooms/{room['id']}/assistance/v1/interpret"
    headers={**auth_headers(owner["access_token"]),"X-Request-ID":CANARY}
    res=client.post(url+"?source="+CANARY,json=payload(),headers=headers)
    assert res.status_code==422 and CANARY not in res.text
    assert res.headers["x-request-id"]!=CANARY
    assert CANARY not in redact("POST "+url+"?source="+CANARY+" HTTP/1.1")
    # app's own request logger does not record query/header. The generic
    # TestClient httpx logger can contain the test URL, so inspect app logs.
    assert not any(CANARY in r.getMessage() for r in caplog.records if r.name.startswith("mathclass."))


def _wire_cases():
    from pathlib import Path
    return json.loads((Path(__file__).parent/"fixtures"/"assistance-v1-contract.json").read_text())


@pytest.mark.parametrize("case",_wire_cases()["valid_requests"],ids=lambda c:c["name"])
def test_shared_valid_request(case):
    from app.assistance.contracts import parse_request
    value=case["value"]
    assert parse_request(json.dumps(value).encode(),value["kind"]).model_dump(mode="json")==value


@pytest.mark.parametrize("case",_wire_cases()["invalid_requests"],ids=lambda c:c["name"])
def test_shared_invalid_request(case):
    from app.assistance.contracts import parse_request
    value=case["value"]
    with pytest.raises(ValueError):
        parse_request(json.dumps(value).encode(),value["kind"])


@pytest.mark.parametrize("case",_wire_cases()["valid_responses"],ids=lambda c:c["name"])
def test_shared_valid_response(case):
    from app.assistance.contracts import DraftSnapshot
    assert DraftSnapshot.model_validate_json(json.dumps(case["value"])).outcome.status==case["value"]["outcome"]["status"]


@pytest.mark.parametrize("case",_wire_cases()["invalid_responses"],ids=lambda c:c["name"])
def test_shared_invalid_response(case):
    from app.assistance.contracts import DraftSnapshot
    with pytest.raises(ValidationError):
        DraftSnapshot.model_validate_json(json.dumps(case["value"]))


def test_generated_frontend_contract_matches_exact_backend_schema():
    from app.assistance.export_contracts import DESTINATION, render
    assert DESTINATION.read_text()==render()


def test_private_query_redaction_preserves_real_uvicorn_access_formatter():
    import logging
    from app.core.http_hardening import RedactionFilter
    from uvicorn.logging import AccessFormatter
    record = logging.LogRecord("uvicorn.access",logging.INFO,"test",1,'%s - "%s %s HTTP/%s" %d',
        ("127.0.0.1","POST",f"/rooms/MATH-TEST/assistance/v1/status?source={CANARY}","1.1",422),None)
    assert RedactionFilter().filter(record)
    rendered=AccessFormatter('%(client_addr)s - "%(request_line)s" %(status_code)s',use_colors=False).format(record)
    assert CANARY not in rendered and "REDACTED_PRIVATE_QUERY" in rendered and "422" in rendered


def test_auth_and_core_gate_run_before_body_parser(client,classroom,monkeypatch):
    from app.assistance import router as private_router
    owner,room,writer,*_=classroom
    def should_not_parse(*_):
        pytest.fail("body parser ran before normal authority and enabled-core gates")
    monkeypatch.setattr(private_router,"parse_request",should_not_parse)
    monkeypatch.delenv("ASSISTANCE_CORE",raising=False)
    assert call(client,room,owner,"interpret",payload()).status_code==503
    enable(monkeypatch)
    assert call(client,room,writer,"interpret",payload()).status_code==403
    assert call(client,room,None,"interpret",payload()).status_code==401


def test_actual_room_freeze_while_request_body_is_held_rechecks_authority(client,classroom,monkeypatch):
    import asyncio
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    from app.assistance import router as private_router
    owner,room,*_=classroom
    enable(monkeypatch)
    entered, release=Event(),Event()
    original=private_router._read
    async def hold_real_body(request):
        raw=await original(request)
        entered.set()
        assert await asyncio.to_thread(release.wait,5)
        return raw
    monkeypatch.setattr(private_router,"_read",hold_real_body)
    with ThreadPoolExecutor(max_workers=1) as pool:
        request=pool.submit(call,client,room,owner,"interpret",payload())
        try:
            assert entered.wait(5),"real request did not reach body delivery barrier"
            assert client.post(f"/rooms/{room['id']}/end/prepare",headers=auth_headers(owner["access_token"])).status_code==200
        finally:
            release.set()
        result=request.result(timeout=5)
    assert result.status_code==409 and result.json()["detail"]["code"]=="ASSISTANCE_ROOM_CLOSED"
    assert client.app.state.assistance_store.count==0


def test_chunked_body_cap_and_idle_read_deadline(monkeypatch):
    import asyncio
    from starlette.requests import Request
    from app.assistance import router as private_router
    scope={"type":"http","method":"POST","path":"/rooms/MATH-TEST/assistance/v1/interpret",
           "query_string":b"","headers":[(b"content-type",b"application/json")],
           "scheme":"http","server":("127.0.0.1",80)}
    messages=iter([{"type":"http.request","body":b"x"*20000,"more_body":True},
                   {"type":"http.request","body":b"y"*20000,"more_body":False}])
    async def receive():
        return next(messages)
    with pytest.raises(AssistanceError) as too_large:
        asyncio.run(private_router._read(Request(scope,receive)))
    assert too_large.value.status==413
    monkeypatch.setattr(private_router,"BODY_TIMEOUT_SECONDS",0.01)
    async def held_forever():
        await asyncio.Event().wait()
    with pytest.raises(AssistanceError) as timed_out:
        asyncio.run(private_router._read(Request(scope,held_forever)))
    assert timed_out.value.status==408


def test_private_modality_and_hosted_provenance_flags_never_auto_enable():
    flags=[AssistanceFlags(core=True)]
    st=AssistanceStore(flags=lambda:flags[0])
    scope=PrivateScope.from_access(AccessIdentity("u1","r1",0),SCOPE_A)
    data=payload()
    ref={"object_id":"synthetic-image","object_version":1,"source_digest":"a"*64}
    image=InterpretRequest.model_validate({**data,"source":{"kind":"image_crop","origin":"synthetic","source_version":1,"reference":ref,"crop":{"x":0,"y":0,"width":1,"height":1}}})
    for request, hosted in [(image,False),(InterpretRequest.model_validate(data),True)]:
        with pytest.raises(AssistanceError) as disabled:
            st.begin(scope,request,uses_hosted=hosted)
        assert disabled.value.status==503
    flags[0]=AssistanceFlags(core=True,hosted=True,image=True)
    student=InterpretRequest.model_validate({**data,"source":{**data["source"],"origin":"student"}})
    with pytest.raises(AssistanceError) as disallowed:
        st.begin(scope,student,uses_hosted=True)
    assert disallowed.value.status==403
    snap,_=st.begin(scope,image,uses_hosted=True)
    flags[0]=AssistanceFlags(core=True,hosted=True,image=False)
    st.cleanup()
    assert st.count==0 and st.finish(scope,snap.target(),reading(),lambda:scope) is None


def test_oversized_valid_result_becomes_terminal_safe_error():
    store=AssistanceStore(flags=lambda:FLAGS)
    scope=PrivateScope.from_access(AccessIdentity("u1","r1",0),SCOPE_A)
    snap,_=store.begin(scope,InterpretRequest.model_validate(payload()))
    from app.assistance.contracts import OutcomeAdapter
    claims=[]; steps=[]; receipts=[]
    for i in range(24):
        claim_id=f"claim_fixture_{i:04d}"
        claims.append({"kind":"exact_value","claim_id":claim_id,"check_type":"identity",
                       "exclusions":["x"*512]*16,"units":[],"value":"2"})
        steps.append({"explanation":"synthetic","before":"x"*512,"after":"x"*512,"claim_ids":[claim_id]})
        receipts.append({"check_id":f"receipt_fixture_{i:04d}","claim_id":claim_id,"check_type":"identity","engine_version":"synthetic"})
    big=OutcomeAdapter.validate_python({"status":"exact_checked","reading":reading().reading.model_dump(),"claims":claims,"steps":steps,"receipts":receipts})
    result=store.finish(scope,snap.target(),big,lambda:scope)
    assert result.outcome.status=="error" and CANARY not in result.model_dump_json()
    assert store.begin(scope,InterpretRequest.model_validate(payload()))[1]


@pytest.mark.parametrize("upgrade", [False,True])
def test_programmatic_fresh_migration_preserves_application_redacting_handlers(db_engine,upgrade):
    import logging
    from app.core.http_hardening import RedactionFilter, RedactingFormatter
    from app.database.migrations import config_for, ensure_current
    from alembic import command
    import io
    if upgrade:
        command.upgrade(config_for(db_engine.url),"0001_pre_m6")
    root=logging.getLogger()
    previous_handlers=list(root.handlers)
    previous_level=root.level
    stream=io.StringIO()
    handler=logging.StreamHandler(stream)
    handler.addFilter(RedactionFilter())
    handler.setFormatter(RedactingFormatter("%(name)s %(message)s"))
    root.handlers=[handler]
    root.setLevel(logging.INFO)
    try:
        ensure_current(db_engine)
        assert handler in root.handlers and root.level==logging.INFO
        logging.getLogger("mathclass.request").info("path=/rooms/MATH-TEST/assistance/v1/status?source=%s",CANARY)
        assert "REDACTED_PRIVATE_QUERY" in stream.getvalue() and CANARY not in stream.getvalue()
    finally:
        root.handlers=previous_handlers
        root.setLevel(previous_level)


def test_server_only_measured_provenance_is_expiring_and_retired():
    store=AssistanceStore(flags=lambda:FLAGS)
    scope=PrivateScope.from_access(AccessIdentity("u1","r1",0),SCOPE_A)
    snap,_=store.begin(scope,InterpretRequest.model_validate(payload()))
    assert snap.provenance is None and snap.operation=="solve"
    assert (snap.expires_at-snap.created_at).total_seconds()==900
    from app.assistance.contracts import TrustedProvenance
    result=store.finish(scope,snap.target(),reading(),lambda:scope,
                        provenance=TrustedProvenance(grammar_version="fixture-v1",elapsed_ms=2))
    assert result.provenance.grammar_version=="fixture-v1" and result.provenance.model_revision is None
    assert store.cancel(scope,snap.target()).provenance is None
    with pytest.raises(ValidationError):
        InterpretRequest.model_validate({**payload(),"provenance":{"model_revision":"forged"}})


def test_every_private_action_denies_nonowner_even_with_flags_and_expired_bearer(client,classroom,monkeypatch):
    import jwt
    from app.core.config import settings
    owner,room,writer,viewer,outsider,_=classroom
    for name in ("CORE","HOSTED","IMAGE","INK","PRACTICE"):
        monkeypatch.setenv("ASSISTANCE_"+name,"1")
    now=datetime.now(timezone.utc)
    expired=jwt.encode({"sub":owner["user"]["id"],"ver":0,
                        "iat":int((now-timedelta(minutes=2)).timestamp()),
                        "exp":int((now-timedelta(minutes=1)).timestamp())},
                       settings.jwt_secret_key,algorithm=settings.jwt_algorithm)
    for action in ("interpret","verify","recheck","status","cancel","place"):
        for actor,code in [(writer,403),(viewer,403),(outsider,404),(None,401),({"access_token":expired},401)]:
            assert call(client,room,actor,action,{"fault":CANARY}).status_code==code
    # All flags on still does not silently activate a provider or placement.
    assert call(client,room,owner,"interpret",payload()).status_code==503
    assert client.app.state.assistance_store.count==0
    assert client.post(f"/rooms/{room['id']}/end/prepare",headers=auth_headers(owner["access_token"])).status_code==200
    assert call(client,room,owner,"place",{"schema_version":1,"kind":"place","request_id":uuid4().hex,"tab_scope":SCOPE_A,
                                        "target":{"request_id":uuid4().hex,"job_id":uuid4().hex,"input_revision":1},
                                        "projection":{"kind":"answer"}}).status_code==409
