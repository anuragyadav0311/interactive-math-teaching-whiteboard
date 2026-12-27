"""S9 private acquisition: real synthetic live-room source approval, no writes."""
import base64
from uuid import uuid4

from test_assistance_s1 import classroom, call, SCOPE_A
from test_assistance_s8 import joined
from test_assistance_s3 import _enable_s3
from test_lesson_files import _upload, _image_element, PNG_1X1
from api_helpers import auth_headers, create_room
from ws_helpers import receive_until_type


def enable(monkeypatch):
    _enable_s3(monkeypatch)
    monkeypatch.setenv('ASSISTANCE_IMAGE','1')
    monkeypatch.setenv('ASSISTANCE_INK','1')


def ref(element):
    return {'schema_version':1,'tab_scope':SCOPE_A,
            'object_id':element['id'],'object_version':element['version'],
            'object_version_nonce':element['versionNonce'],'file_id':element['fileId']}


def add(host,peer,element,revision):
    host.send_json({'type':'BOARD_UPDATE','payload':{'elements':[element],'operationId':uuid4().hex,'baseRevision':revision,'mode':'merge','changedElementIds':[element['id']]}})
    receive_until_type(peer,'BOARD_UPDATE');receive_until_type(host,'BOARD_ACK')


def test_exact_live_image_only_host_flagged_read_without_mutation(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom;enable(monkeypatch)
    token=owner['access_token'];code=room['room_code']
    image={**_image_element('stored-one','image-approved'),'version':1,'versionNonce':17,'isDeleted':False}
    request=ref(image)
    with joined(client,room,owner,viewer) as (host,peer):
        assert _upload(client,code,token,'stored-one').status_code==201
        assert _upload(client,code,token,'not-approved').status_code==201
        # Staged bytes not referenced by any current live object are unavailable.
        assert call(client,room,owner,'image_source',request).status_code==404
        add(host,peer,image,0)
        before=client.get(f'/rooms/{code}/lesson',headers=auth_headers(token)).json()
        response=call(client,room,owner,'image_source',request)
        assert response.status_code==200,response.text
        assert response.content==PNG_1X1 and response.headers['content-type']=='image/png'
        assert response.headers['cache-control']=='private, no-store'
        assert response.headers['x-content-type-options']=='nosniff'
        for actor,expected in ((writer,403),(viewer,403),(outsider,404),(None,401)):
            denied=call(client,room,actor,'image_source',request)
            assert denied.status_code==expected and denied.content!=PNG_1X1
        for patch in ({'file_id':'not-approved'},{'object_version':2},{'object_version_nonce':18},{'object_id':'absent'}):
            denied=call(client,room,owner,'image_source',{**request,**patch})
            assert denied.status_code==404
        for other in ({'url':'https://invalid.invalid/secret'},{'image_bytes':'do_not_read'},{'schema_version':2},{'tab_scope':'bad'}):
            denied=call(client,room,owner,'image_source',{**request,**other})
            assert denied.status_code==422 and 'do_not_read' not in denied.text
        other_room=create_room(client,token)
        assert call(client,other_room,owner,'image_source',request).status_code==404
        assert client.get(f'/rooms/{code}/lesson',headers=auth_headers(token)).json()==before
        peer.send_json({'type':'BOARD_REQUEST','roomId':code,'payload':{}})
        # Only existing normal board state follows a read; no private frame.
        snap=receive_until_type(peer,'BOARD_SNAPSHOT')
        assert snap['payload']['elements']==[image]
        changed={**image,'x':20,'version':2,'versionNonce':18}
        add(host,peer,changed,1)
        assert call(client,room,owner,'image_source',request).status_code==404
        assert call(client,room,owner,'image_source',ref(changed)).content==PNG_1X1
        deleted={**changed,'isDeleted':True,'version':3,'versionNonce':19}
        add(host,peer,deleted,2)
        assert call(client,room,owner,'image_source',ref(deleted)).status_code==404
        monkeypatch.setenv('ASSISTANCE_IMAGE','0')
        assert call(client,room,owner,'image_source',request).status_code==503


def test_real_room_file_format_limits_and_capabilities(client,classroom,monkeypatch):
    owner,room,_,viewer,*_=classroom;enable(monkeypatch)
    code,token=room['room_code'],owner['access_token']
    caps=client.get(f'/rooms/{code}/assistance/v1/capabilities',headers=auth_headers(token))
    assert caps.json()['image'] is True and caps.json()['ink'] is True and caps.json()['language'] is False
    assert 'local_companion' not in caps.json()
    monkeypatch.setenv('ASSISTANCE_LOCAL_COMPANION','1')
    assert client.get(f'/rooms/{code}/assistance/v1/capabilities',headers=auth_headers(token)).json()['local_companion'] is True
    assert client.get(f'/rooms/{code}/assistance/v1/capabilities',headers=auth_headers(viewer['access_token'])).status_code==403
    # GIF is a supported ordinary board attachment but not private S9 input.
    gif=base64.b64decode('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7')
    assert _upload(client,code,token,'gif-one','data:image/gif;base64,'+base64.b64encode(gif).decode()).status_code==201
    with joined(client,room,owner,viewer) as (host,peer):
        image={**_image_element('gif-one','gif-object'),'version':1,'versionNonce':5,'isDeleted':False}
        add(host,peer,image,0)
        denied=call(client,room,owner,'image_source',ref(image))
        assert denied.status_code==422 and denied.content!=gif
        missing={**_image_element('pending-not-stored','pending-object'),'version':1,'versionNonce':6,'isDeleted':False}
        add(host,peer,missing,1)
        assert call(client,room,owner,'image_source',ref(missing)).status_code==404
        monkeypatch.setenv('ASSISTANCE_INK','0')
        monkeypatch.setenv('ASSISTANCE_IMAGE','0')
        caps=client.get(f'/rooms/{code}/assistance/v1/capabilities',headers=auth_headers(token)).json()
        assert 'image' not in caps and 'ink' not in caps and 'local_companion' not in caps


def test_source_changes_during_actual_binary_read_are_rejected(client,classroom,monkeypatch):
    """Holding the already approved read must not revive a deleted/changed source."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    from app.assistance import image_source
    owner,room,_,viewer,*_=classroom;enable(monkeypatch)
    code,token=room['room_code'],owner['access_token']
    assert _upload(client,code,token,'held-file').status_code==201
    image={**_image_element('held-file','held-object'),'version':1,'versionNonce':41,'isDeleted':False}
    with joined(client,room,owner,viewer) as (host,peer):
        add(host,peer,image,0)
        ready,release=Event(),Event()
        original=image_source.read_approved_file
        def held(*args):
            content=original(*args);ready.set()
            assert release.wait(8)
            return content
        monkeypatch.setattr(image_source,'read_approved_file',held)
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(call,client,room,owner,'image_source',ref(image))
            try:
                assert ready.wait(8)
                moved={**image,'x':100,'version':2,'versionNonce':42}
                add(host,peer,moved,1)
            finally:release.set()
            response=future.result(8)
        assert response.status_code==404 and response.content!=PNG_1X1


def test_existing_room_file_limit_is_stricter_than_private_upload_and_large_headers_fail(client,classroom,monkeypatch):
    owner,room,_,viewer,*_=classroom;enable(monkeypatch)
    code,token=room['room_code'],owner['access_token']
    # Ordinary M8 permits up to 16 Mi pixels and checks only the header.
    # These synthetic header bytes are rejected by S9 *before* browser decode.
    big=bytearray(PNG_1X1);big[16:20]=(4096).to_bytes(4,'big');big[20:24]=(3000).to_bytes(4,'big')
    data_url='data:image/png;base64,'+base64.b64encode(big).decode()
    assert _upload(client,code,token,'large-approved-file',data_url).status_code==201
    with joined(client,room,owner,viewer) as (host,peer):
        image={**_image_element('large-approved-file','large-image'),'version':1,'versionNonce':51,'isDeleted':False}
        add(host,peer,image,0)
        denied=call(client,room,owner,'image_source',ref(image))
        assert denied.status_code==422 and denied.content!=bytes(big)
        # The normal existing 2MiB limit remains enforced, not raised to local
        # private upload's 5MiB.
        large=PNG_1X1+b'\0'*(2*1024*1024)
        result=_upload(client,code,token,'too-large-file','data:image/png;base64,'+base64.b64encode(large).decode())
        assert result.status_code in (413,422)


def test_local_companion_flag_is_explicit_and_csp_only_exact_loopback(monkeypatch):
    from app.assistance.flags import load_assistance_flags
    from app.core.http_hardening import frontend_csp
    for name in ("CORE","EXACT","IMAGE","INK","LOCAL_COMPANION"):
        monkeypatch.delenv("ASSISTANCE_"+name,raising=False)
    base=frontend_csp("https://inkplot.example")
    monkeypatch.setenv("ASSISTANCE_LOCAL_COMPANION","1")
    assert not load_assistance_flags().local_companion
    assert frontend_csp("https://inkplot.example")==base
    monkeypatch.setenv("ASSISTANCE_CORE","1")
    monkeypatch.setenv("ASSISTANCE_EXACT","1")
    assert not load_assistance_flags().local_companion
    monkeypatch.setenv("ASSISTANCE_IMAGE","1")
    assert load_assistance_flags().local_companion
    assert frontend_csp("https://inkplot.example")==base.replace("wss://inkplot.example;","wss://inkplot.example http://127.0.0.1:17643;")
    monkeypatch.setenv("ASSISTANCE_LOCAL_COMPANION","0")
    assert not load_assistance_flags().local_companion
    assert frontend_csp("https://inkplot.example")==base
