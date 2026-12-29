"""Only synthetic inputs/transports. No provider credentials or real DNS."""
import base64
import binascii
import json
import struct
import zlib
from unittest.mock import patch
import pytest

from app.assistance import hosted_visual as h
from app.assistance.flags import load_assistance_flags
from test_assistance_s1 import classroom
from test_assistance_s9 import enable
from api_helpers import auth_headers

SECRET="fixture-not-a-real-key"
PROFILE={"id":"math_reader","label":"Synthetic hosted reader","protocol":"inkplot-visual-v1",
         "declaration":{"mode":"hosted","identity":{"transport_id":"fixture","model_id":"fixture-vision","revision":"fixed-v1"},
         "endpoint":"https://api.reader-fixture.com/v1/read","pinned_addresses":["8.8.8.8"],"secret_ref":"INKPLOT_FIXTURE_KEY","operator_approved":True},
         "sources":["image","ink"]}
CONFIG={"allowed_origins":["https://api.reader-fixture.com"],"profiles":[PROFILE]}


def enabled(monkeypatch):
    enable(monkeypatch)
    monkeypatch.setenv("ASSISTANCE_HOSTED","1")
    monkeypatch.setenv("ASSISTANCE_HOSTED_VISUAL","1")


def chunk(kind,data):
    return struct.pack(">I",len(data))+kind+data+struct.pack(">I",binascii.crc32(kind+data)&0xffffffff)


def png(extra=b"",width=1):
    raw=b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",width,1,8,2,0,0,0))+extra+chunk(b"IDAT",zlib.compress(b"\0\xff\xff\xff"))+chunk(b"IEND",b"")
    return base64.b64encode(raw).decode()


class Fake:
    def __init__(self,response=None):
        self.calls=[];self.response=response
    def post(self,profile,payload,credential,current,cancelled):
        assert current() and not cancelled()
        self.calls.append((profile.id,payload,credential))
        return self.response or {"schema_version":1,"model_id":"fixture-vision","revision":"fixed-v1","disposition":"review_required","notation":"2*x+3=7"}
    def close(self):pass


def runtime(fake=None,secret_resolver=lambda _:SECRET):
    return h.HostedVisualRuntime(h.parse_config(json.dumps(CONFIG)),fake or Fake(),secret_resolver,fixture_only=True)


def req(rt,** changes):
    return {"schema_version":1,"request_id":"1"*32,"profile_id":"math_reader","profile_revision":rt.revisions["math_reader"],
            "source":"image","image_base64":png(),"consent":True,**changes}


def test_exact_config_policy_no_unapproved_origin_or_model():
    good=h.parse_config(json.dumps(CONFIG))
    assert good.profiles[0].declaration.identity.revision=="fixed-v1"
    for change in [
        {"allowed_origins":["https://other.example"]},
        {"allowed_origins":["https://api.reader-fixture.com/path"]},
        {"profiles":[{**PROFILE,"declaration":{**PROFILE["declaration"],"endpoint":"http://api.reader-fixture.com/v1/read"}}]},
        {"profiles":[{**PROFILE,"declaration":{**PROFILE["declaration"],"pinned_addresses":["127.0.0.1"]}}]},
        {"profiles":[{**PROFILE,"declaration":{**PROFILE["declaration"],"endpoint":"https://169.254.169.254/x"}}]},
        {"profiles":[{**PROFILE,"declaration":{**PROFILE["declaration"],"operator_approved":False}}]},
        {"profiles":[{**PROFILE,"declaration":{**PROFILE["declaration"],"secret_ref":None}}]},
        {"profiles":[PROFILE,PROFILE]},
        {"profiles":[{**PROFILE,"protocol":"arbitrary-vendor"}]},
    ]:
        with pytest.raises(h.HostedVisualError):h.parse_config(json.dumps({**CONFIG,**change}))
    with patch.object(h.socket,"getaddrinfo",side_effect=AssertionError("no DNS at startup")),patch.object(h.os,"getenv",side_effect=AssertionError("no secret at startup")):
        rt=h.operator_hosted_visual_runtime(json.dumps(CONFIG))
        assert rt is not None;rt.close()


def test_actual_route_owner_consent_rate_and_no_private_metadata(client,classroom,monkeypatch):
    enabled(monkeypatch)
    owner,room,writer,viewer,outsider,*_=classroom
    fake=Fake();resolved=[]
    rt=runtime(fake,lambda ref:resolved.append(ref) or SECRET)
    previous=client.app.state.assistance_hosted_visual_runtime
    client.app.state.assistance_hosted_visual_runtime=rt
    path=f"/rooms/{room['room_code']}/assistance/v1"
    try:
        caps=client.get(path+"/capabilities",headers=auth_headers(owner["access_token"])).json()
        assert caps["hosted_readers"]==[{"id":"math_reader","label":"Synthetic hosted reader","revision":rt.revisions["math_reader"],"sources":["image","ink"],"state":"configured"}]
        assert SECRET not in json.dumps(caps) and "https://" not in json.dumps(caps) and "fixture-vision" not in json.dumps(caps)
        assert resolved==[]
        for actor,status in [(writer,403),(viewer,403),(outsider,404), (None,401)]:
            r=client.post(path+"/hosted_visual",headers=auth_headers(actor["access_token"]) if actor else {},json=req(rt))
            assert r.status_code==status
        headers=auth_headers(owner["access_token"])
        for bad in [req(rt,consent=False),req(rt,consent=1),req(rt,profile_id="unknown"),req(rt,room_id=room["id"]),req(rt,image_base64=png(chunk(b"tEXt",b"private"))),req(rt,image_base64=png(width=1025)),req(rt,url="https://evil.test"),req(rt,schema_version=True)]:
            r=client.post(path+"/hosted_visual",headers=headers,json=bad)
            assert r.status_code==422,r.text
        expired=client.post(path+"/hosted_visual",headers=headers,json=req(rt,profile_revision="0"*32))
        assert expired.status_code==409 and expired.json()["detail"]["code"]=="ASSISTANCE_PROFILE_EXPIRED"
        assert fake.calls==[] and resolved==[]
        r=client.post(path+"/hosted_visual",headers=headers,json=req(rt))
        assert r.status_code==200,r.text
        v=r.json();assert v["proposal"]["notation"]=="2*x+3=7" and v["proposal"]["disposition"]=="review_required"
        assert r.headers["cache-control"]=="private, no-store"
        assert set(fake.calls[0][1])=={"schema_version","model_id","revision","source","image_base64","task"} and fake.calls[0][1]["image_base64"]==png()
        assert owner["access_token"] not in json.dumps(fake.calls[0][1]) and room["room_code"] not in json.dumps(fake.calls[0][1]) and fake.calls[0][2]==SECRET
        assert resolved==["INKPLOT_FIXTURE_KEY"]
        assert client.post(path+"/hosted_visual",headers=headers,json=req(rt)).status_code==429
        assert client.post(path+"/hosted_visual",headers=headers,json=req(rt,request_id="2"*32,source="ink")).status_code==200
        assert client.post(path+"/hosted_visual",headers=headers,json=req(rt,request_id="3"*32)).status_code==429
        monkeypatch.setenv("ASSISTANCE_HOSTED_VISUAL","0")
        assert "hosted_readers" not in client.get(path+"/capabilities",headers=headers).json()
        assert client.post(path+"/hosted_visual",headers=headers,json=req(rt)).status_code==503
        assert len(fake.calls)==2
    finally:client.app.state.assistance_hosted_visual_runtime=previous;rt.close()


def test_provider_mismatches_and_missing_credential_no_raw_leak(client,classroom,monkeypatch):
    enabled(monkeypatch)
    owner,room,*_=classroom
    headers=auth_headers(owner["access_token"]);path=f"/rooms/{room['room_code']}/assistance/v1/hosted_visual"
    prev=client.app.state.assistance_hosted_visual_runtime
    for response,resolver,expected_calls in [({"schema_version":1,"model_id":"wrong-secret-model","revision":"fixed-v1","disposition":"review_required","notation":"x=2"},lambda _:SECRET,1),
     ({"schema_version":1,"model_id":"fixture-vision","revision":"fixed-v1","disposition":"review_required","notation":"x=2","tool_calls":[{"name":"bad"}]},lambda _:SECRET,1),
     (None,lambda _:None,0)]:
        fake=Fake(response);rt=runtime(fake,resolver);client.app.state.assistance_hosted_visual_runtime=rt
        try:
            r=client.post(path,headers=headers,json=req(rt))
            assert r.status_code==503 and "wrong-secret-model" not in r.text and SECRET not in r.text and "tool_calls" not in r.text
            assert len(fake.calls)==expected_calls
        finally:rt.close();client.app.state.assistance_hosted_visual_runtime=prev


def test_transport_preconnect_pins_tls_host_never_redirects_or_reconnects():
    profile=h.parse_config(json.dumps(CONFIG)).profiles[0]
    transport=h.PinnedHTTPSVisualTransport()
    recorded=[]
    class Sock:
        def settimeout(self,_):pass
        def connect(self,address):recorded.append(("connect",address))
        def getpeername(self):return ("8.8.8.8",443)
        def close(self):pass
    sock=Sock();tls=Sock()
    class SSL:
        def wrap_socket(self,raw,server_hostname):assert raw is sock;recorded.append(("sni",server_hostname));return tls
    class Response:
        status=200
        def __init__(self):self.sent=False
        def getheader(self,key,default=None):return {"Content-Type":"application/json","Location":"https://irrelevant.invalid/x"}.get(key,default)
        def read1(self,_):
            if self.sent:return b""
            self.sent=True
            return b'{"schema_version":1,"model_id":"fixture-vision","revision":"fixed-v1","disposition":"review_required","notation":"2*x+3=7"}'
    class Conn:
        sock=None
        def __init__(self,host,port,timeout):recorded.append(("http",host,port))
        def request(self,method,path,body,headers):
            assert self.sock is tls
            recorded.append(("request",method,path,headers,body))
        def getresponse(self):return Response()
        def close(self):pass
    try:
        with patch.object(transport,"resolve",return_value=("8.8.8.8","127.0.0.1")),patch.object(h.socket,"socket",side_effect=AssertionError("unapproved DNS must not connect")):
            with pytest.raises(h.HostedVisualError):transport.post(profile,{"synthetic":True},SECRET,lambda:True,lambda:False)
        assert recorded==[]
        with patch.object(transport,"resolve",return_value=("8.8.8.8",)),patch.object(h.socket,"socket",return_value=sock),patch.object(h.ssl,"create_default_context",return_value=SSL()),patch.object(h.http.client,"HTTPConnection",Conn):
            result=transport.post(profile,{"synthetic":True},SECRET,lambda:True,lambda:False)
            assert h.decode_proposal(result,profile.declaration.identity)["notation"]=="2*x+3=7"
            assert recorded[0]==("connect",("8.8.8.8",443)) and recorded[1]==("sni","api.reader-fixture.com")
            request=recorded[-1];assert request[1:3]==("POST","/v1/read") and request[3]["Authorization"]=="Bearer "+SECRET and request[3]["Host"]=="api.reader-fixture.com"
            assert SECRET.encode() not in request[4]
            for status in (302,429,503):
                Response.status=status;before=len(recorded)
                with pytest.raises(h.HostedVisualError):transport.post(profile,{"synthetic":True},SECRET,lambda:True,lambda:False)
                assert len([v for v in recorded[before:] if v[0]=="request"])==1
            states=iter([True,True,False]);before=len(recorded)
            with pytest.raises(h.HostedVisualError):transport.post(profile,{"synthetic":True},SECRET,lambda:next(states),lambda:False)
            assert not [v for v in recorded[before:] if v[0]=="request"]
    finally:transport.close()
