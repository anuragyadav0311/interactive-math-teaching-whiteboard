"""Server-local optional route. No actual Ollama start, inference or cloud."""
import json
from unittest.mock import patch
import pytest
from app.assistance import same_host_visual as s
from app.assistance.hosted_visual import HostedVisualError
from test_assistance_s1 import classroom
from test_assistance_s9 import enable
from test_hosted_visual import png
from api_helpers import auth_headers

PROFILE={"id":"local_reader","label":"Synthetic server-local model","model_name":"fixture:1b","manifest_digest":"a"*64,"sources":["image","ink"]}
CONFIG={"endpoint":"http://127.0.0.1:11434","same_network_namespace_confirmed":True,"local_only_runtime_confirmed":True,"profiles":[PROFILE]}

def config():return s.parse_same_host_config(json.dumps(CONFIG))
def test_config_only_explicit_same_host_endpoint_and_local_model():
    good=config();assert good.endpoint=="http://127.0.0.1:11434"
    for bad in [{"endpoint":"http://localhost:11434"},{"endpoint":"http://127.0.0.1:11435"},{"endpoint":"https://remote.example"},
                {"endpoint":"http://169.254.169.254:11434"},{"same_network_namespace_confirmed":False},{"local_only_runtime_confirmed":1},
                {"profiles":[{**PROFILE,"model_name":"foo:cloud"}]},{"profiles":[{**PROFILE,"manifest_digest":"latest"}]}]:
        with pytest.raises(HostedVisualError):s.parse_same_host_config(json.dumps({**CONFIG,**bad}))
    with patch.object(s.http.client,"HTTPConnection",side_effect=AssertionError("no connect at startup")):
        rt=s.operator_same_host_runtime(json.dumps(CONFIG));assert rt is not None;rt.close()
    with pytest.raises(HostedVisualError):s.SameHostOllamaTransport().call("/api/pull")


def test_discovery_offline_wrong_digest_remote_and_vision():
    t=s.SameHostOllamaTransport();p=config().profiles[0]
    with patch.object(t,"call",side_effect=HostedVisualError("offline")):
        assert t.discover([p],3_000_000_000)==[(p,"offline",0)]
    with patch.object(t,"call",return_value={"models":[]}):
        assert t.inspect(p,3_000_000_000)==("not_installed",0)
    for row in [{"name":p.model_name,"digest":"b"*64,"size":100},{"name":p.model_name,"digest":p.manifest_digest,"size":100,"remote_host":"x"},
                {"name":p.model_name,"digest":p.manifest_digest,"size":4_000_000_000}]:
        with patch.object(t,"call",return_value={"models":[row]}):
            assert t.inspect(p,3_000_000_000)==("ineligible",0)
    row={"name":p.model_name,"digest":p.manifest_digest,"size":100}
    with patch.object(t,"call",side_effect=[{"models":[row]},{"capabilities":["completion"]}]):
        assert t.inspect(p,3_000_000_000)==("ineligible",0)
    with patch.object(t,"call",side_effect=[{"models":[row]},{"capabilities":["completion","vision"]}]):
        assert t.inspect(p,3_000_000_000)==("ready",100)


def test_exact_runtime_no_chat_when_memory_or_other_model_active_and_no_unload_existing():
    t=s.SameHostOllamaTransport();p=config().profiles[0];paths=[]
    def call(path,body=None,**opts):
        paths.append((path,body))
        if path=="/api/tags":return {"models":[{"name":p.model_name,"digest":p.manifest_digest,"size":100}]}
        if path=="/api/show":return {"capabilities":["vision"]}
        if path=="/api/ps":return {"models":loaded}
        if path=="/api/chat":return {"model":p.model_name,"done":True,"message":{"role":"assistant","content":'{"disposition":"review_required","notation":"2*x+3=7"}'}}
        raise AssertionError()
    with patch.object(t,"call",side_effect=call),patch.object(s,"available_memory",return_value=100):
        with pytest.raises(HostedVisualError):t.recognize(p,3_000_000_000,"image",png(),lambda:True,lambda:False)
    assert all(path!="/api/chat" for path,_ in paths);paths.clear()
    with patch.object(t,"call",side_effect=call),patch.object(s,"available_memory",return_value=2_000_000_000):
        loaded=[{"name":"different:2b","digest":"c"*64}]
        with pytest.raises(HostedVisualError):t.recognize(p,3_000_000_000,"image",png(),lambda:True,lambda:False)
        assert all(path!="/api/chat" for path,_ in paths);paths.clear()
        loaded=[{"name":p.model_name,"digest":p.manifest_digest}]
        assert t.recognize(p,3_000_000_000,"image",png(),lambda:True,lambda:False)["notation"]=="2*x+3=7"
        chat=next(body for path,body in paths if path=="/api/chat");assert "keep_alive" not in chat and chat["model"]==p.model_name and chat["messages"][0]["images"]==[png()]
        loaded=[];paths.clear()
        assert t.recognize(p,3_000_000_000,"ink",png(),lambda:True,lambda:False)["notation"]=="2*x+3=7"
        assert next(body for path,body in paths if path=="/api/chat")["keep_alive"]==0


class FixtureSameHost:
    def __init__(self):self.discoveries=0;self.reads=[]
    def discover(self,profiles,max_bytes):self.discoveries+=1;return [(p,"ready",123) for p in profiles]
    def recognize(self,p,max_bytes,source,image,current,cancelled):
        assert current() and not cancelled();self.reads.append((p.model_name,source,image))
        return {"schemaVersion":1,"disposition":"review_required","notation":"x=2","uncertain":[],"clarification":[]}
    def close(self):pass


def test_owner_only_explicit_discovery_and_consent_same_host_route(client,classroom,monkeypatch):
    enable(monkeypatch);monkeypatch.setenv("ASSISTANCE_SAME_HOST_OLLAMA","1")
    owner,room,writer,viewer,outsider,*_=classroom
    fixture=FixtureSameHost();runtime=s.SameHostRuntime(config(),fixture,fixture_only=True)
    old=client.app.state.assistance_same_host_runtime;client.app.state.assistance_same_host_runtime=runtime
    base=f"/rooms/{room['room_code']}/assistance/v1";headers=auth_headers(owner["access_token"])
    try:
        r=client.get(base+"/capabilities",headers=headers);assert r.status_code==200
        row=r.json()["same_host_readers"][0];assert row["state"]=="configured" and row["size_bytes"]==0 and fixture.discoveries==0
        for actor,status in [(writer,403),(viewer,403),(outsider,404)]:
            assert client.get(base+"/same_host_readers",headers=auth_headers(actor["access_token"])).status_code==status
        r=client.get(base+"/same_host_readers",headers=headers);assert r.status_code==200
        found=r.json()["readers"][0];assert found["state"]=="ready" and found["size_bytes"]==123 and fixture.discoveries==1
        body={"schema_version":1,"request_id":"1"*32,"profile_id":"local_reader","profile_revision":found["revision"],"source":"ink","image_base64":png(),"consent":True}
        assert client.post(base+"/same_host_visual",headers=headers,json={**body,"consent":False}).status_code==422
        assert client.post(base+"/same_host_visual",headers=headers,json={**body,"endpoint":"http://evil"}).status_code==422
        assert fixture.reads==[]
        r=client.post(base+"/same_host_visual",headers=headers,json=body);assert r.status_code==200,r.text
        assert r.json()["proposal"]["notation"]=="x=2" and fixture.reads==[("fixture:1b","ink",png())]
        monkeypatch.setenv("ASSISTANCE_SAME_HOST_OLLAMA","0")
        assert "same_host_readers" not in client.get(base+"/capabilities",headers=headers).json()
        assert client.post(base+"/same_host_visual",headers=headers,json=body).status_code==503
    finally:client.app.state.assistance_same_host_runtime=old;runtime.close()
