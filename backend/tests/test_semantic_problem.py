"""Exact semantic proposal admission; all service adapters below synthetic."""
import json
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch
import pytest
from app.assistance import semantic_protocol as sem, hosted_visual as h, same_host_visual as s
from app.assistance.flags import load_assistance_flags
from app.assistance.exact import prepare_exact
from app.assistance.checker import check
from test_assistance_s1 import classroom
from test_hosted_visual import enabled,CONFIG,PROFILE,SECRET
from test_same_host_visual import CONFIG as LOCAL,PROFILE as LOCAL_PROFILE
from api_helpers import auth_headers

def proposed(text,goal,formula,variable="x",domain="reals",lower="",upper="",include_lower=False,include_upper=False,point="",evidence=None):
    return {"disposition":"proposed","goal":goal,"formula":formula,"variable":variable,"domain":domain,
        "lower":lower,"upper":upper,"include_lower":include_lower,"include_upper":include_upper,"point":point,
        "evidence":evidence or [text],"reason":"none"}

SOURCE="Solve and graph 2*x+3=7 over the real numbers."
PROPOSAL=proposed(SOURCE,"solve_and_graph","2*x+3=7")
CASES=[
    (SOURCE,PROPOSAL,"2"),
    ("Find the real roots of x^2-5*x+6=0.",proposed("Find the real roots of x^2-5*x+6=0.","solve","x^2-5*x+6=0"),"3"),
    ("Differentiate x^3-3*x over the real numbers.",proposed("Differentiate x^3-3*x over the real numbers.","differentiate","x^3-3*x"),"3*x^2 - 3"),
    ("Evaluate x^2+1 at x=3 over the real numbers.",proposed("Evaluate x^2+1 at x=3 over the real numbers.","evaluate","x^2+1",point="3"),"10"),
    ("Find extrema of x^2 on [1,3].",proposed("Find extrema of x^2 on [1,3].","critical_points","x^2",domain="interval",lower="1",upper="3",include_lower=True,include_upper=True),"maximum"),
    ("Simplify (x^2-1)/(x-1) over the real numbers.",proposed("Simplify (x^2-1)/(x-1) over the real numbers.","simplify","(x^2-1)/(x-1)"),"x + 1"),
    ("Three notebooks at p each cost ninety in total; find the real p.",proposed("Three notebooks at p each cost ninety in total; find the real p.","solve","3*p=90",variable="p"),"30")
]
@pytest.mark.parametrize("text,proposal,expected",CASES)
def test_semantic_to_independent_checked_math(text,proposal,expected):
    result=h.reviewed_semantic(text,proposal)
    assert result==proposal
    # Simulate an explicit reviewed copy, never a provider's result. The
    # actual existing exact checker is independently responsible for claims.
    domain={"kind":"reals"} if result["domain"]=="reals" else {"kind":"interval","variable":"x","lower":"1","upper":"3","lower_closed":True,"upper_closed":True}
    point={"variable":result["variable"],"value":result["point"]} if result["point"] else None
    operation="solve" if result["goal"]=="solve_and_graph" else result["goal"]
    checked=check(prepare_exact(result["formula"],operation=operation,variables=(result["variable"],),domain=domain,evaluation_point=point))
    assert checked["status"]=="checked",checked
    assert expected in json.dumps(checked["claims"])


def test_graph_only_never_an_answer():
    text="Graph y=2*x+3 over the real numbers."
    assert h.reviewed_semantic(text,proposed(text,"create_graph","y=2*x+3"))["goal"]=="create_graph"
    assert h.reviewed_semantic(text,proposed(text,"create_graph","z=2*x+3"))["disposition"]=="clarification"


def test_shared_contract_identical_and_fail_closed():
    root=Path(__file__).resolve().parents[2]
    assert (root/"local-companion/semantic_protocol.py").read_bytes()==Path(sem.__file__).read_bytes()
    cases=[
        {**PROPOSAL,"formula":"x=2"},{**PROPOSAL,"formula":"2*x+3=9"},{**PROPOSAL,"formula":"2*x+3=7","evidence":["3=7"]},
        {**PROPOSAL,"formula":"2*x=7"},{**PROPOSAL,"formula":"2*x+3=7; drop()"},
        {**PROPOSAL,"formula":"2*x+3=7","answer":"2"},{**PROPOSAL,"tool_calls":[]},
        {**PROPOSAL,"evidence":["not in source"]},{**PROPOSAL,"include_lower":1},
        {**PROPOSAL,"disposition":"unsupported"},{"disposition":"proposed"},
        {**PROPOSAL,"goal":"differentiate"},{**PROPOSAL,"formula":"2*x+3=7e99"},
        {**PROPOSAL,"domain":"interval","lower":"2","upper":"","include_lower":True},
    ]
    for bad in cases:assert h.reviewed_semantic(SOURCE,bad)["disposition"]=="clarification",bad
    assert h.reviewed_semantic("Solve 2*x+3=7.",{**PROPOSAL,"evidence":["Solve 2*x+3=7."]})["disposition"]=="clarification"
    assert h.reviewed_semantic("Solve 91*x=7 over the real numbers.",proposed("Solve 91*x=7 over the real numbers.","solve","9*x=7"))["disposition"]=="clarification"
    assert h.reviewed_semantic(SOURCE,sem.refusal("unsupported","multiple_problems"))==sem.refusal("unsupported","multiple_problems")
    for text in ("Solve 2*x+3=7 for positive real x.","Solve 2*x+3=7 for integer x over the real numbers."):
        assert h.reviewed_semantic(text,proposed(text,"solve","2*x+3=7"))["disposition"]=="clarification"
    assert not sem.valid_source("a"*2001) and not sem.valid_source("a\0b")


class Hosted:
    def __init__(self,response=PROPOSAL):self.calls=[];self.proposal=response
    def post(self,profile,body,credential,current,cancelled):
        assert current() and not cancelled()
        self.calls.append(body)
        return {"schema_version":1,"model_id":"fixture-vision","revision":"fixed-v1","proposal":self.proposal}
    def close(self):pass

class SameHost:
    def __init__(self):self.calls=[]
    def discover(self,profiles,max_bytes):return [(p,"ready",1234) for p in profiles]
    def recognize(self,p,max_bytes,source,text,current,cancelled):
        assert current() and not cancelled()
        self.calls.append((p.model_name,source,text));return PROPOSAL
    def close(self):pass

@pytest.mark.parametrize("mode",["hosted","same_host"])
def test_owner_only_semantic_route_consent_profile_gate_replay_and_no_draft(client,classroom,monkeypatch,mode):
    enabled(monkeypatch);monkeypatch.setenv("ASSISTANCE_WORD_PROBLEM","1");monkeypatch.setenv("ASSISTANCE_SAME_HOST_OLLAMA","1")
    owner,room,writer,viewer,outsider,*_=classroom
    path=f"/rooms/{room['room_code']}/assistance/v1";headers=auth_headers(owner["access_token"])
    selected=deepcopy(PROFILE if mode=="hosted" else LOCAL_PROFILE);selected["sources"]=["word_problem"]
    if mode=="hosted":
        selected["protocol"]="inkplot-reading-v1"
        with pytest.raises(h.HostedVisualError):h.parse_config(json.dumps({**CONFIG,"profiles":[{**selected,"protocol":"inkplot-visual-v1"}]}))
        fake=Hosted();resolved=[];runtime=h.HostedVisualRuntime(h.parse_config(json.dumps({**CONFIG,"profiles":[selected]})),fake,lambda r:(resolved.append(r) or SECRET))
        attr="assistance_hosted_visual_runtime"
    else:
        fake=SameHost();resolved=[];runtime=s.SameHostRuntime(s.parse_same_host_config(json.dumps({**LOCAL,"profiles":[selected]})),fake);attr="assistance_same_host_runtime"
    previous=getattr(client.app.state,attr);setattr(client.app.state,attr,runtime)
    try:
        caps=client.get(path+"/capabilities",headers=headers).json()
        assert caps["word_problem"] is True and caps["language"] is False
        assert caps["hosted_readers" if mode=="hosted" else "same_host_readers"][0]["sources"]==["word_problem"]
        assert not fake.calls
        route=path+"/"+mode+"_word_problem"
        body=dict(schema_version=1,request_id="1"*32,profile_id=selected["id"],profile_revision=runtime.revisions[selected["id"]],source="word_problem",text=SOURCE,consent=True)
        for actor,status in [(writer,403),(viewer,403),(outsider,404),(None,401)]:
            assert client.post(route,headers=auth_headers(actor["access_token"]) if actor else {},json=body).status_code==status
        for bad in [{**body,"consent":False},{**body,"consent":1},{**body,"profile_revision":"0"*32},{**body,"text":"x"*2001},
                    {**body,"source":"image"},{**body,"image_base64":"x"},{**body,"room_id":"private"},{**body,"url":"https://evil.test"}]:
            assert client.post(route,headers=headers,json=bad).status_code==422
        assert not fake.calls and not resolved
        prev=client.app.state.assistance_store.count
        r=client.post(route,headers=headers,json=body);assert r.status_code==200,r.text
        assert r.json()["proposal"]==PROPOSAL and r.headers["cache-control"]=="private, no-store"
        assert client.app.state.assistance_store.count==prev
        if mode=="hosted":assert set(fake.calls[0])=={"schema_version","model_id","revision","source","text","task"} and fake.calls[0]["text"]==SOURCE and resolved
        else:assert fake.calls==[(selected["model_name"],"word_problem",SOURCE)]
        assert client.post(route,headers=headers,json=body).status_code==429
        monkeypatch.setenv("ASSISTANCE_WORD_PROBLEM","0")
        assert client.post(route,headers=headers,json={**body,"request_id":"2"*32}).status_code==503
        assert len(fake.calls)==1 and "word_problem" not in client.get(path+"/capabilities",headers=headers).json()
    finally:setattr(client.app.state,attr,previous);runtime.close()

def test_same_host_text_completion_not_vision_and_no_inference_without_memory():
    selected={**LOCAL_PROFILE,"sources":["word_problem"]};p=s.parse_same_host_config(json.dumps({**LOCAL,"profiles":[selected]})).profiles[0]
    t=s.SameHostOllamaTransport();calls=[]
    def call(path,body=None,**kwargs):
        calls.append((path,body))
        if path=="/api/tags":return {"models":[{"name":p.model_name,"digest":p.manifest_digest,"size":100}]}
        if path=="/api/show":return {"capabilities":["completion"]}
        if path=="/api/ps":return {"models":[]}
        if path=="/api/chat":return {"model":p.model_name,"done":True,"message":{"role":"assistant","content":json.dumps(PROPOSAL)}}
        raise AssertionError()
    with patch.object(t,"call",side_effect=call),patch.object(s,"available_memory",return_value=0):
        with pytest.raises(h.HostedVisualError):t.recognize(p,3_000_000_000,"word_problem",SOURCE,lambda:True,lambda:False)
    assert all(path!="/api/chat" for path,_ in calls)
    with patch.object(t,"call",side_effect=call),patch.object(s,"available_memory",return_value=2_000_000_000):
        assert t.recognize(p,3_000_000_000,"word_problem",SOURCE,lambda:True,lambda:False)==PROPOSAL
    chat=next(body for path,body in calls if path=="/api/chat")
    assert chat["messages"][-1]=={"role":"user","content":SOURCE} and len(chat["messages"])==2 and chat["keep_alive"]==0

def test_hosted_semantic_identity_and_retired_access_no_late_proposal():
    from types import SimpleNamespace
    profile={**PROFILE,"protocol":"inkplot-reading-v1","sources":["word_problem"]}
    config=h.parse_config(json.dumps({**CONFIG,"profiles":[profile]}))
    class Changing(Hosted):
        def post(self,*args):
            response=super().post(*args)
            if wrong_identity:response["revision"]="unexpected"
            else:authority[0]=False
            return response
    for wrong_identity in (True,False):
        authority=[True];fake=Changing();rt=h.HostedVisualRuntime(config,fake,lambda _:SECRET)
        try:
            payload=h.parse_semantic_request(json.dumps({"schema_version":1,"request_id":"1"*32,"profile_id":profile["id"],"profile_revision":rt.revisions[profile["id"]],"source":"word_problem","text":SOURCE,"consent":True}).encode())
            with pytest.raises(h.HostedVisualError):rt.recognize(SimpleNamespace(user_id="synthetic",room_id="room"),payload,lambda:authority[0],lambda:False)
            assert len(fake.calls)==1 and not rt.admission.active
        finally:rt.close()
