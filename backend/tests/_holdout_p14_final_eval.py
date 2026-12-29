"""Fresh P14 developer challenge; explicit opt-in pytest path, no external model.
Frozen inputs/references predate execution; never pass reference into requests.
This does not qualify real prose, printed/handwritten images, teachers or hardware.
"""
import hashlib
import json
import os
import time
from pathlib import Path

import pytest

from conftest import client  # noqa: F401
from test_assistance_s1 import call, classroom, payload
from test_assistance_s7 import recheck
from _holdout_s13_eval import ask, checked, checked_graph, verify_request, DECLINES

ROOT = Path(__file__).resolve().parents[2] / "docs/audits/m9-final-developer-holdout"
FREEZE = json.loads((ROOT / "freeze.json").read_text())
for path, digest in FREEZE["sha256"].items():
    assert hashlib.sha256((ROOT / path).read_bytes()).hexdigest() == digest
CASES = json.loads((ROOT / "inputs.json").read_text())
ANSWERS = {item["id"]: item["expected"] for item in json.loads((ROOT / "sealed-reference.json").read_text())}
assert len(CASES) == len(ANSWERS) == 100
assert set(ANSWERS) == {case["id"] for case in CASES}

def ordinary_state(room):
    from app.websocket.manager import room_manager
    rid = room["id"]
    return (room_manager.get_snapshot(rid), room_manager.get_graphs(rid),
            room_manager.get_graph_revision(rid), room_manager.get_equations(rid))

def no_claim(outcome):
    assert outcome["status"] in DECLINES | {"input_rejected"}, outcome
    assert not outcome.get("claims") and not outcome.get("plot"), outcome

def record(item):
    if name := os.getenv("INKPLOT_P14_RECEIPTS"):
        with Path(name).open("a") as f:
            f.write(json.dumps(item, sort_keys=True) + "\n")

@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_fresh_final_private_developer_holdout(case, client, classroom, monkeypatch):
    owner, room, writer, viewer, outsider, *_ = classroom
    before = ordinary_state(room)
    assert not before[0][0] and not before[1] and not before[3]
    for flag in ("CORE", "EXACT", "CHECKED", "PLOT", "RECHECK"):
        monkeypatch.setenv("ASSISTANCE_" + flag, "1")
    for flag in ("HOSTED", "IMAGE", "INK", "PRACTICE", "QUESTION_BANK", "WORD_PROBLEM",
                 "PLACE", "TIDY", "LOCAL_COMPANION", "SERVER_READER"):
        monkeypatch.setenv("ASSISTANCE_" + flag, "0")
    data = payload(text=case["text"])
    data.update(operation=case["operation"], variables=case["variables"], domain=case["domain"], units=case["units"])
    if case["point"] is not None:
        data["evaluation_point"] = case["point"]
    expected = ANSWERS[case["id"]]
    expected_decline = expected["kind"] == "decline" or expected.get("mode") == "decline"
    item = {"id": case["id"], "group": case["group"], "operation": case["operation"],
            "expected_decline": expected_decline, "expected_recheck": case["recheck"],
            "reading_verified": False, "variable_verified": False, "domain_verified": False,
            "answer_verified": False, "plot_verified": False, "independent_recheck": False,
            "private_unchanged": False, "role_refusal": False, "supported_status": None,
            "result": "fail", "observed": "not_run"}
    start = time.monotonic()
    try:
        for actor, code in ((writer, 403), (viewer, 403), (outsider, 404)):
            response = call(client, room, actor, "interpret", data)
            assert response.status_code == code and response.headers["cache-control"] == "private, no-store"
        item["role_refusal"] = True
        ready = ask(client, room, owner, "interpret", data)
        outcome = ready["outcome"]
        item["observed"] = outcome["status"]
        if outcome["status"] == "reading_ready":
            reading = outcome["reading"]
            item["reading_verified"] = (reading["expressions"] == [case["text"]]
                and reading["operation"] == case["operation"] and not reading["uncertain_spans"])
            item["variable_verified"] = reading["variables"] == case["variables"]
            item["domain_verified"] = (reading["domain"] == case["domain"]
                and reading.get("evaluation_point") == case["point"] and reading["units"] == case["units"])
            if not expected_decline:
                assert item["reading_verified"] and item["variable_verified"] and item["domain_verified"], reading
            if case["operation"] in ("create_graph", "solve_and_graph") and not expected_decline:
                if case["operation"] == "solve_and_graph":
                    ready = ask(client, room, owner, "verify", verify_request(data, ready))
                    item["observed"] = ready["outcome"]["status"]
                    checked(ready["outcome"], expected["verified_parent"]); item["answer_verified"] = True
                preview = ask(client, room, owner, "preview",
                              verify_request(data, ready, "preview", choice=expected["choice"]))
                outcome = preview["outcome"]
            elif case["operation"] == "create_graph":
                outcome = ask(client, room, owner, "preview",
                              verify_request(data, ready, "preview", choice="residual"))["outcome"]
            else:
                answer = ask(client, room, owner, "verify", verify_request(data, ready))
                outcome = answer["outcome"]
        item["observed"] = outcome["status"]
        item["supported_status"] = outcome["status"] in {"exact_checked", "plot_only"}
        if expected_decline:
            no_claim(outcome)
        elif expected["kind"] == "graph":
            checked_graph(outcome, expected)
            item["plot_verified"] = True
        else:
            checked(outcome, expected)
            item["answer_verified"] = True
        if case["recheck"]:
            again = ask(client, room, owner, "recheck", recheck(data, answer, "calculation"))
            item["recheck_observed"] = again["outcome"]["status"]
            item["recheck_detail"] = again["revision"]["detail"]
            item["recheck_method"] = again["revision"]["method"]
            assert again["revision"]["provider_attempts"] == again["revision"]["actual_paid_cost"] == 0
            assert again["revision"]["disposition"] == "unchanged"
            checked(again["outcome"], expected)
            assert again["revision"]["method"] and any("independent-recheck-s7" in r["engine_version"]
                for r in again["outcome"]["receipts"])
            item["independent_recheck"] = True
        item["private_unchanged"] = ordinary_state(room) == before
        assert item["private_unchanged"]
        item["result"] = "pass"
    finally:
        item["private_unchanged"] = ordinary_state(room) == before
        item["elapsed_ms"] = round((time.monotonic() - start) * 1000, 1)
        record(item)
