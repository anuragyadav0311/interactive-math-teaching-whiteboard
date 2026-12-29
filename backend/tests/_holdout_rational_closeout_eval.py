"""Opt-in fresh post-fix exact challenge; not previously used for tuning.
Explicit run: pytest tests/_holdout_rational_closeout_eval.py --db-engine=sqlite"""
from uuid import uuid4

import pytest
from conftest import client  # noqa: F401
from _holdout_s13_eval import ask,checked,verify_request,DECLINES
from test_assistance_s1 import classroom,payload

# Expectations fixed as exact independent hand/Fraction/quotient-rule
# certificates prior to running; no expected answer is sent to product.
CASES=[
    ("sqrt((16/81)^2)","evaluate",{"kind":"value","value":"16/81"}),
    ("sqrt(1/121)+sqrt(169/196)","evaluate",{"kind":"value","value":"157/154"}),
    ("sqrt(81/49)*sqrt(16/9)","evaluate",{"kind":"value","value":"12/7"}),
    ("sqrt(sqrt(256))","evaluate",{"kind":"value","value":"4"}),
    ("(x^3+2*x+1)/(x^2-1)","differentiate",{"kind":"relation","value":"(x^4-5*x^2-2*x-2)/(x^2-1)^2","exclusions":["x != -1","x != 1"]}),
    ("(x^2-4)/(x^2-4)","differentiate",{"kind":"relation","value":"0","exclusions":["x != -2","x != 2"]}),
    ("1/(x^2-2)","differentiate",{"kind":"relation","value":"-2*x/(x^2-2)^2","exclusions":["x != -sqrt(2)","x != sqrt(2)"]}),
    ("(x^2+3)/(x+2)^2","differentiate",{"kind":"relation","value":"(4*x-6)/(x+2)^3","exclusions":["x != -2"]}),
    ("sqrt(4/3)","evaluate",{"kind":"decline"}),
    ("sqrt(0)/sqrt(0)","evaluate",{"kind":"decline"}),
    ("sqrt(-1)^2","evaluate",{"kind":"decline"}),
    ("(x+2)/(x-x)","differentiate",{"kind":"decline"})
]

@pytest.mark.parametrize("text,operation,expected",CASES,ids=[str(i+1) for i in range(len(CASES))])
def test_fresh_postfix_private_math_api(client,classroom,monkeypatch,text,operation,expected):
    owner,room,writer,viewer,outsider,*_=classroom
    from app.websocket.manager import room_manager
    def snapshot():
        return (room_manager.get_snapshot(room["id"]),room_manager.get_graphs(room["id"]),
                room_manager.get_graph_revision(room["id"]),room_manager.get_equations(room["id"]))
    prior=snapshot()
    for flag in ("CORE","EXACT","CHECKED"):monkeypatch.setenv("ASSISTANCE_"+flag,"1")
    for flag in ("HOSTED","IMAGE","INK","PRACTICE","QUESTION_BANK","WORD_PROBLEM"):monkeypatch.setenv("ASSISTANCE_"+flag,"0")
    data=payload(text=text);data.update(operation=operation,variables=[] if operation=="evaluate" else ["x"])
    prepared=ask(client,room,owner,"interpret",data)
    outcome=prepared["outcome"]
    if outcome["status"]=="reading_ready":
        outcome=ask(client,room,owner,"verify",verify_request(data,prepared))["outcome"]
    if expected["kind"]=="decline":
        assert outcome["status"] in DECLINES|{"input_rejected"} and not outcome.get("claims")
    else:
        checked(outcome,expected)
    assert snapshot()==prior
