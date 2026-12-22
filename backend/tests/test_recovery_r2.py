"""Fresh reads and unchanged legacy content in disposable lesson rooms."""
from api_helpers import auth_headers
from test_lesson_files import _room, _image_element, _upload

def test_fresh_get_rechecks_missing_committed_attachments(client):
    owner, room = _room(client)
    auth=auth_headers(owner["access_token"]); path=f"/rooms/{room['room_code']}/lesson"
    body={"elements":[_image_element("img"),_image_element("other","b")],"base_revision":0}
    write=client.put(path,json=body,headers=auth)
    assert write.status_code==200 and write.json()["missing_file_ids"]==["img","other"]
    assert client.get(path,headers=auth).json()["missing_file_ids"]==["img","other"]
    assert _upload(client,room["room_code"],owner["access_token"],"img").status_code==201
    assert client.get(path,headers=auth).json()["missing_file_ids"]==["other"]

def test_legacy_notes_change_only_on_explicit_edit(client):
    owner, room = _room(client)
    auth=auth_headers(owner["access_token"]); path=f"/rooms/{room['room_code']}/lesson"
    note="Previous teacher’s proof • ∫₀¹"
    first=client.put(path,json={"base_revision":0,"notes":note},headers=auth)
    assert first.status_code==200
    saved=client.put(path,json={"base_revision":1,"elements":[]},headers=auth)
    assert saved.status_code==200 and saved.json()["notes"]==note
    cleared=client.put(path,json={"base_revision":2,"notes":""},headers=auth)
    assert cleared.status_code==200 and cleared.json()["notes"]==""

def test_get_uses_one_file_id_query_and_does_not_confirm_staged_bytes(client, db_engine):
    from sqlalchemy import event, update
    from app.database.models import LessonFile

    owner,room=_room(client)
    code,token=room["room_code"],owner["access_token"]
    path=f"/rooms/{code}/lesson"; auth=auth_headers(token)
    ids=[f"file-{i}" for i in range(12)]
    write=client.put(path,json={"elements":[_image_element(i,i) for i in ids],"base_revision":0},headers=auth)
    assert write.status_code==200
    assert _upload(client,code,token,ids[0]).status_code==201
    assert _upload(client,code,token,ids[1]).status_code==201
    # Simulate an interrupted promotion in this disposable test database.
    with db_engine.begin() as db:
        db.execute(update(LessonFile).where(LessonFile.file_id==ids[0]).values(committed=False))
    queries=[]
    def observe(conn,cursor,statement,parameters,context,executemany):
        if "from lesson_files" in " ".join(statement.lower().split()):
            queries.append(statement.lower())
    event.listen(db_engine,"before_cursor_execute",observe)
    try:
        fresh=client.get(path,headers=auth)
    finally:
        event.remove(db_engine,"before_cursor_execute",observe)
    assert set(fresh.json()["missing_file_ids"])==set(ids)-{ids[1]}
    assert len(queries)==1 and "lesson_files.content" not in queries[0]
    repaired=client.put(path,json={"base_revision":1,"elements":[_image_element(i,i) for i in ids[:2]]},headers=auth)
    assert repaired.status_code==200 and not repaired.json()["missing_file_ids"]
    assert client.get(path,headers=auth).json()["missing_file_ids"]==[]

def test_mixed_snapshot_and_receipts_do_not_revive_a_removed_graph(client):
    from app.websocket.manager import room_manager
    from graph_helpers import graph_spec
    from test_graph_annotations import annotation
    from ws_helpers import room_socket, receive_until_type

    owner, room = _room(client)
    code, token, rid = room["room_code"], owner["access_token"], room["id"]
    graph = graph_spec()
    eq = {"id": "eq", "latex": "A", "type":"equation","x":3,"y":4,"scale":1,"rotation":0}
    body = {"schema_version":3,"base_revision":0,"elements":[],"graphs":[graph],
            "equations":[eq],"graph_annotations":[annotation(graphId=graph["id"])]}
    res = client.put(f"/rooms/{code}/lesson", headers=auth_headers(token),json=body)
    assert res.status_code == 200, res.text
    room_manager.add_equation(rid,{**eq,"latex":"B"})
    room_manager.update_snapshot(rid,[{"id":"n","type":"rectangle"}])
    with room_socket(client,code,token) as socket:
        shot = receive_until_type(socket,"BOARD_SNAPSHOT")["payload"]
        assert shot["elements"][0]["id"]=="n" and shot["equations"][0]["latex"]=="B"
        assert shot["graphs"][0]["id"]==graph["id"] and len(shot["graphAnnotations"])==1
        assert shot["recovery"]["observedRevision"]==1 and shot["recovery"]["epoch"]
        assert all(shot["recovery"]["revisions"].values())
    room_manager.delete_graph(rid,graph["id"],actor_id=owner["user"]["id"])
    room_manager.remove_annotations_for_graph(rid,graph["id"])
    with room_socket(client,code,token) as socket:
        shot=receive_until_type(socket,"BOARD_SNAPSHOT")["payload"]
        assert shot["graphs"]==[] and shot["graphAnnotations"]==[]
        assert graph["id"] in shot["recovery"]["deleted"]["graphs"]
    res=client.put(f"/rooms/{code}/lesson",headers=auth_headers(token),json={**body,"base_revision":1,"equations":[{**eq,"latex":"new-from-other-tab"}]})
    assert res.status_code==200,res.text
    assert "equations" in room_manager.lesson_recovery_evidence(rid)["uncertainLayers"]
    room_manager.clear_collaboration_state(rid,lesson_revision=2)
    with room_socket(client,code,token) as socket:
        shot=receive_until_type(socket,"BOARD_SNAPSHOT")["payload"]
        assert shot["recovery"]["lastClearRevision"]==2
        assert all(not shot[k] for k in ("elements","equations","graphs","graphAnnotations"))
