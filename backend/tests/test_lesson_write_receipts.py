"""A response belongs to its transaction, not to whichever write is newest when sent."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import asyncio
import socket
import threading
import time

import httpx
import pytest
import uvicorn
from sqlalchemy import select, text, update
from sqlalchemy.orm import Session

from api_helpers import auth_headers, create_room, register_account
from app.database.models import LessonFile, Room
from app.lessons import service
from app.main import app
from app.websocket.manager import room_manager
from test_lesson_files import PNG_DATA_URL
from graph_helpers import graph_spec


@contextmanager
def loopback_http():
    """Actual HTTP, with the existing app and the test's isolated DB engine."""
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen(16)
    port = sock.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port,
                            lifespan="off", log_level="error", access_log=False))
    thread = threading.Thread(target=lambda: server.run(sockets=[sock]), daemon=True)
    thread.start()
    try:
        start = time.monotonic()
        while not server.started:
            assert thread.is_alive() and time.monotonic()-start < 4
            time.sleep(.005)
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=10) as client:
            yield client
    finally:
        server.should_exit = True
        thread.join(5)
        sock.close()
        assert not thread.is_alive()


class HoldOneCommit:
    """Pause a particular request after DB commit but before ORM refresh or HTTP response."""
    def __init__(self, monkeypatch, title):
        self.committed = threading.Event()
        self.release = threading.Event()
        local = threading.local()
        original_validate, original_commit = service.validate_payload, Session.commit

        def validate(payload, **kw):
            if payload.title == title:
                local.hold = True
            return original_validate(payload, **kw)

        def commit(db):
            original_commit(db)
            if getattr(local, "hold", False):
                local.hold = False
                self.committed.set()
                assert self.release.wait(8), "test failed to release deferred HTTP response"
        monkeypatch.setattr(service, "validate_payload", validate)
        monkeypatch.setattr(Session, "commit", commit)


def setup_room(client):
    user=register_account(client,name="Receipt owner",email="receipt-owner@example.com")
    room=create_room(client,user["access_token"],name="Transaction receipts")
    return auth_headers(user["access_token"]),room,"/rooms/"+room["room_code"]


def payload(label, base, *, image=None, graph=None):
    scene=[{"id":label, "type":"rectangle", "x":1, "y":2}]
    if image: scene.append({"id":"image-"+label,"type":"image","fileId":image})
    return {"title":label,"notes":"notes "+label,"base_revision":base,"schema_version":3,
            "elements":scene,"equations":[{"id":"eq-"+label,"latex":"x=1"}],
            "graphs":[graph] if graph else [],"graph_annotations":[]}


@pytest.mark.parametrize("seed", [0,1], ids=["first-insert","existing-update"])
def test_real_http_deferred_receipt_and_next_base(client, db_engine, monkeypatch, seed):
    headers, room, path = setup_room(client)
    lesson=path+"/lesson"
    if seed:
        assert client.put(lesson,headers=headers,json=payload("seed",0)).status_code==200
    gate=HoldOneCommit(monkeypatch,"A")
    records=[]
    original=room_manager.record_durable_board
    def record(room_id, elements, **kwargs):
        if room_id==room["id"]:
            records.append((kwargs["revision"],elements,kwargs))
        return original(room_id,elements,**kwargs)
    monkeypatch.setattr(room_manager,"record_durable_board",record)
    with loopback_http() as http, ThreadPoolExecutor(1) as pool:
        first=pool.submit(http.put,lesson,headers=headers,json=payload("A",seed,image="file1",graph=graph_spec()))
        try:
            assert gate.committed.wait(5) and not first.done()
            # A third read while A has released the DB but NOT its HTTP response.
            observed_a=client.get(lesson,headers=headers).json()
            assert observed_a["revision"]==seed+1 and observed_a["notes"]=="notes A"
            assert observed_a["missing_file_ids"]==["file1"]
            assert client.post(lesson+"/files",headers=headers,json={"file_id":"file1","data_url":PNG_DATA_URL}).status_code==201
            b=client.put(lesson,headers=headers,json=payload("B",observed_a["revision"],image="file1",graph=graph_spec()))
            assert b.status_code==200
            observed_b=b.json()
            assert observed_b["revision"]==seed+2 and observed_b["missing_file_ids"]==[]
            assert observed_a["updated_at"] != observed_b["updated_at"]
            assert not first.done()
        finally:
            gate.release.set()
        response=first.result(timeout=7)
        assert response.status_code==200
        actual_a=response.json()
        assert actual_a==observed_a, "A must describe its own committed data, file state, version and timestamps"
        assert client.get(lesson,headers=headers).json()==observed_b
        # This writer saw only A. Its next save must not silently overwrite B.
        stale=http.put(lesson,headers=headers,json=payload("never silently saved",actual_a["revision"]))
        assert stale.status_code==409 and stale.json()["detail"]["current_revision"]==observed_b["revision"]
        assert client.get(lesson,headers=headers).json()==observed_b
    assert sorted(x[0] for x in records)==[seed+1,seed+2]
    for revision, elements, kw in records:
        receipt=observed_a if revision==seed+1 else observed_b
        assert (elements,kw["equations"],kw["graphs"],kw["annotations"]) == (
            receipt["elements"],receipt["equations"],receipt["graphs"],receipt["graph_annotations"])
        assert kw["complete"] == (not receipt["missing_file_ids"])
    assert room_manager.durable_board_signature(room["id"]) == room_manager._scene_fingerprint(
        observed_b["elements"],observed_b["equations"],observed_b["graphs"],observed_b["graph_annotations"])


def test_competing_autosave_cannot_overtake_committed_final_lesson(client, db_engine, monkeypatch):
    headers,room,path=setup_room(client)
    assert client.put(path+"/lesson",headers=headers,json=payload("initial",0)).status_code==200
    assert client.post(path+"/end/prepare",headers=headers).status_code==200
    gate=HoldOneCommit(monkeypatch,"Final")
    with loopback_http() as http, ThreadPoolExecutor(1) as pool:
        ending=pool.submit(http.post,path+"/end/confirm",headers=headers,json={"final_lesson":payload("Final",1)})
        try:
            assert gate.committed.wait(5) and not ending.done()
            # End is deliberately still pending as an HTTP request. A different DB session
            # reads the committed lesson and attempts an ordinary save using its current base.
            seen=client.get(path+"/lesson",headers=headers).json()
            assert seen["revision"]==2 and seen["title"]=="Final"
            attempted=client.put(path+"/lesson",headers=headers,json=payload("late autosave",2))
            assert attempted.status_code==409 and attempted.json()["detail"]["code"]=="ROOM_ENDED"
            with Session(db_engine) as db:
                assert db.get(Room,room["id"]).status=="ENDED"
        finally:
            gate.release.set()
        assert ending.result(timeout=7).status_code==200
    assert client.get(path+"/lesson",headers=headers).json()==seen
    assert client.post(path+"/end/confirm",headers=headers,json={"final_lesson":payload("Final",1)}).status_code==200

@pytest.mark.parametrize("mode", ["insert", "update", "end"])
def test_failed_commit_publishes_nothing_and_can_retry(client, db_engine, monkeypatch, mode):
    headers, room, path = setup_room(client)
    lesson = path + "/lesson"
    seed = int(mode != "insert")
    if seed:
        assert client.put(lesson, headers=headers, json=payload("Before", 0)).status_code == 200
        assert client.post(lesson+"/files", headers=headers, json={
            "file_id":"staged1", "data_url":PNG_DATA_URL}).status_code == 201
    if mode == "end":
        assert client.post(path+"/end/prepare", headers=headers).status_code == 200
    previous = client.get(lesson, headers=headers)
    durable = room_manager.durable_board_signature(room["id"])
    original_capture, original_commit = service._capture_write, Session.commit
    fail_next = True
    receipts = []

    def capture(db, *args):
        receipt = original_capture(db, *args)
        if receipt.title == "Candidate":
            db.info["simulate_commit_failure"] = True
            receipts.append(receipt)
        return receipt

    def commit(db):
        nonlocal fail_next
        if db.info.pop("simulate_commit_failure", False) and fail_next:
            fail_next = False
            raise RuntimeError("disposable transaction refused")
        original_commit(db)

    monkeypatch.setattr(service, "_capture_write", capture)
    monkeypatch.setattr(Session, "commit", commit)
    candidate = payload("Candidate", seed, image="staged1" if seed else None)

    def write():
        if mode == "end":
            return client.post(path+"/end/confirm", headers=headers, json={"final_lesson":candidate})
        return client.put(lesson, headers=headers, json=candidate)

    with pytest.raises(RuntimeError, match="disposable transaction refused"):
        write()
    assert len(receipts) == 1 and receipts[0].missing_file_ids == ()
    immutable = receipts[0].response()
    immutable["elements"].clear()
    assert receipts[0].response()["elements"]  # Fresh materialization, not shared with caller.
    after = client.get(lesson, headers=headers)
    assert (after.status_code, after.json()) == (previous.status_code, previous.json())
    assert room_manager.durable_board_signature(room["id"]) == durable
    with Session(db_engine) as db:
        assert db.get(Room,room["id"]).status == ("ENDING" if mode == "end" else "ACTIVE")
        if seed:
            row = db.scalar(select(LessonFile).where(LessonFile.file_id == "staged1"))
            assert row is not None and not row.committed
    assert write().status_code == 200
    live = client.get(lesson, headers=headers).json()
    assert live["title"] == "Candidate" and live["revision"] == seed+1
    if seed:
        with Session(db_engine) as db:
            assert db.scalar(select(LessonFile.committed).where(LessonFile.file_id == "staged1"))
    assert client.get(path, headers=headers).json()["status"] == ("ENDED" if mode == "end" else "ACTIVE")


@pytest.mark.parametrize("already_ended", [False, True], ids=["confirm", "idempotent-repeat"])
def test_socket_delivery_does_not_hold_room_write_lock(client, db_engine, monkeypatch, already_ended):
    headers, room, path = setup_room(client)
    final = {"final_lesson":payload("Final", 0)}
    if already_ended:
        assert client.post(path+"/end/confirm", headers=headers, json=final).status_code == 200
    reached, release = threading.Event(), threading.Event()
    close = room_manager.close_room

    async def slow_delivery(room_id, message):
        reached.set()
        assert await asyncio.to_thread(release.wait, 6)
        await close(room_id, message)

    monkeypatch.setattr(room_manager, "close_room", slow_delivery)
    with loopback_http() as http, ThreadPoolExecutor(1) as pool:
        response = pool.submit(http.post, path+"/end/confirm", headers=headers, json=final)
        try:
            assert reached.wait(4) and not response.done()
            with Session(db_engine) as db:
                if db.bind.dialect.name == "postgresql":
                    db.execute(text("SET LOCAL lock_timeout = '800ms'"))
                else:
                    db.execute(text("PRAGMA busy_timeout=800"))
                # Test the very same row, not an unrelated read or different room.
                assert db.scalar(update(Room).where(Room.id == room["id"]).values(
                    active=Room.active).returning(Room.status)) == "ENDED"
                db.rollback()
        finally:
            release.set()
        assert response.result(5).status_code == 200


def test_save_that_read_active_before_end_is_refused_after_closure(client, db_engine, monkeypatch):
    headers, room, path = setup_room(client)
    assert client.put(path+"/lesson", headers=headers, json=payload("Seed", 0)).status_code == 200
    reached, release = threading.Event(), threading.Event()
    original = service.validate_payload
    def hold_before_guard(data, **kw):
        value = original(data, **kw)
        if data.title == "Queued":
            reached.set()
            assert release.wait(6)
        return value
    monkeypatch.setattr(service, "validate_payload", hold_before_guard)
    with loopback_http() as http, ThreadPoolExecutor(1) as pool:
        pending = pool.submit(http.put,path+"/lesson",headers=headers,json=payload("Queued",1))
        try:
            assert reached.wait(4)
            final = client.post(path+"/end/confirm",headers=headers,json={"final_lesson":payload("Final",1)})
            assert final.status_code == 200 and final.json()["status"] == "ENDED"
        finally:
            release.set()
        refused = pending.result(5)
        assert refused.status_code == 409 and refused.json()["detail"]["code"] == "ROOM_ENDED"
    saved = client.get(path+"/lesson", headers=headers).json()
    assert (saved["revision"], saved["title"]) == (2, "Final")
