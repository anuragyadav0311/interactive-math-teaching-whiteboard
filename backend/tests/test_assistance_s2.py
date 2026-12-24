"""S2 red-first requirements; never use live classrooms or credentials."""

import pytest

from app.assistance.exact import ExactInputError, prepare_exact
from app.assistance.symbolic import construct


def prepare(text, *, operation="evaluate", variables=(), domain=None, **kw):
    return prepare_exact(text, operation=operation, variables=variables,
                         domain={"kind": "reals"} if domain is None else domain, **kw)


@pytest.mark.parametrize("text,expected", [
    ("0.100000000000000000000001+0.2", "300000000000000000000001/1000000000000000000000000"),
    ("-2^2", "-4"), ("2^-1", "1/2"), ("2^3^2", "512"), ("2/2/2", "1/2"),
    ("1e-25+2e-25", "3/10000000000000000000000000"),
    ("9007199254740993-9007199254740992", "1"),
])
def test_no_binary_float_or_precedence_drift(text, expected):
    out = construct(prepare(text))
    assert out["candidates"] == [expected]
    assert out["original"] == text


def test_original_spans_after_folded_unicode_and_leading_space():
    text = "  −πx + x² − 0.10000000000000000001 = 0"
    # Deliberately explicit multiplication: adjacent identifiers are ambiguous.
    with pytest.raises(ExactInputError):
        prepare(text, operation="solve", variables=("x",))
    text = text.replace("πx", "π*x")
    problem = prepare(text, operation="solve", variables=("x",))
    assert problem.original == text
    assert len(problem.sides) == 2
    tokens = [token for side in problem.sides for token in side.tokens]
    assert any(t.value == "pi" and text[t.start:t.end] == "π" for t in tokens)
    assert any(t.value == "2" and text[t.start:t.end] == "²" for t in tokens)
    assert any(t.value == "0.10000000000000000001" and text[t.start:t.end] == t.value for t in tokens)


@pytest.mark.parametrize("text,variables", [
    ("(x-1)/(x-1)", ("x",)), ("sqrt(x)", ("x",)), ("ln(x)", ("x",)),
    ("1/(1/x)", ("x",)), ("tan(x)", ("x",)), ("x^-2", ("x",)),
    ("asin(x)", ("x",)), ("x^(1/2)", ("x",)),
])
def test_domain_conditions_survive_candidate_construction(text, variables):
    out = construct(prepare(text, operation="simplify", variables=variables))
    assert out["conditions"]
    assert out["original"] == text
    if text == "(x-1)/(x-1)":
        assert out["candidates"] == ["1"]
        assert any(c["relation"] == "nonzero" and text[c["start"]:c["end"]] == "(x-1)" for c in out["conditions"])


@pytest.mark.parametrize("text", ["", "x==1", "x=", "(x=1)", "x=1=2", "x.foo",
    "__import__('os')", "sqrt(x,1)", "x y", "xy", "5.", "2**3", "x^10000",
    "2^2^200", "1e99999", "0."+"1"*33, "sin("*17+"x"+")"*17, "+".join(["x"]*20),
    "("+"+".join(["x"]*8)+")^32", "x"*2001])
def test_rejects_ambiguous_unsupported_and_unbounded(text):
    with pytest.raises(ExactInputError):
        prepare(text, operation="simplify" if "=" not in text else "solve", variables=("x",))


def test_plot_and_real_domain_compatibility():
    for text, names in [("y=x^2", ("x",)), ("x=y^2", ("y",)), ("z=x*y", ("x","y"))]:
        out = construct(prepare(text, operation="create_graph", variables=names))
        assert out["original"] == text
    with pytest.raises(ExactInputError):
        prepare("y=x^2", operation="create_graph", variables=("y",))
    with pytest.raises(ExactInputError):
        prepare("x+1", variables=("x",), domain={"kind":"interval","variable":"x","lower":"0.10000000000000000002","upper":"0.10000000000000000001","lower_closed":True,"upper_closed":True})
    with pytest.raises(ExactInputError):
        prepare("sin(x)", operation="create_graph", variables=("x",), plot_cap=5)


def test_shared_graph_corpus_shape_or_stricter_symbolic_refusal():
    from pathlib import Path
    import json
    from app.graphs.parser import parse_expression
    corpus=json.loads((Path(__file__).parent/"fixtures/expression-corpus.json").read_text())
    matched=refused=0
    def shape(n):
        if n[0]=="num":return ("num",float(n[1]))  # only test compares legacy float
        if n[0] in ("var","const","param"):return tuple(n[:2])
        if n[0]=="neg":return ("neg",shape(n[1]))
        if n[0]=="call":return ("call",n[1],shape(n[2]))
        return ("bin",n[1],shape(n[2]),shape(n[3]))
    def legacy_shape(n):
        if n[0]=="param":return ("var",n[1])
        if n[0] in ("num","var","const"):return n
        if n[0]=="neg":return ("neg",legacy_shape(n[1]))
        if n[0]=="call":return ("call",n[1],legacy_shape(n[2]))
        return ("bin",n[1],legacy_shape(n[2]),legacy_shape(n[3]))
    for case in corpus:
        vars=("x",*case["parameters"])
        try:
            exact=prepare(case["expr"],operation="simplify",variables=vars,domain={"kind":"reals"})
        except ExactInputError as exc:
            if case["expect"]=="accept":
                assert exc.code.startswith("LIMIT_") or exc.code in ("UNSUPPORTED_POWER","VARIABLES_REQUIRED"),case
            refused+=1
            continue
        if case["expect"]=="reject":
            # Exact nonplot supports larger bounded rational literals than graph
            # binary64's 1e12 cap. No syntax rejection may become accepted.
            assert case["code"]=="NUMBER_OUT_OF_RANGE",case
            continue
        assert shape(exact.sides[0].tree)==legacy_shape(parse_expression(case["expr"],case["parameters"]).ast),case
        matched+=1
    assert matched>=35 and refused>=29


def test_actual_tree_node_budget_and_2000_question_characters():
    def balanced(n):
        if n==1:return "x"
        return "("+balanced(n//2)+"+"+balanced(n-n//2)+")"
    assert prepare(balanced(64),operation="simplify",variables=("x",)).node_count==127
    with pytest.raises(ExactInputError,match="LIMIT_NODES"):
        prepare(balanced(65),operation="simplify",variables=("x",))
    assert prepare(" "*1997+"1+2").original.endswith("1+2")
    with pytest.raises(ExactInputError,match="LIMIT_CHARACTERS"):prepare(" "*1998+"1+2")


def test_real_worker_isolation_against_synthetic_file_and_sockets(tmp_path,monkeypatch):
    import json,os,subprocess,socket,sys
    from pathlib import Path
    from app.assistance.isolation import worker_command,clean_env
    # Never point at a real DB, credential or service.
    file=tmp_path/"synthetic-db"
    file.write_bytes(b"synthetic")
    monkeypatch.setenv("S2_TEST_SECRET","synthetic")
    probe=Path(__file__).parent/"fixtures/s2_isolation_probe.py"
    # macOS Unix socket paths have a small limit; use an owned short path
    # within the designated test scratch only if available.
    unix=str(tmp_path/"db.sock")
    if len(os.fsencode(unix))>=100:
        import tempfile
        # no existing path, disposable socket owned by this test only
        unix="/tmp/s2-"+next(tempfile._get_candidate_names())+".sock"
    with socket.socket() as tcp,socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as local:
        tcp.bind(("127.0.0.1",0));tcp.listen();tcp.settimeout(.15)
        local.bind(unix);local.listen();local.settimeout(.15)
        try:
            r=subprocess.run(worker_command(probe=probe)+["isolation",str(file),str(tcp.getsockname()[1]),unix],
                             env=clean_env(),cwd="/",capture_output=True,timeout=5,check=True)
            assert all(json.loads(r.stdout).values()),r.stdout
            for listener in (tcp,local):
                with pytest.raises(TimeoutError):listener.accept()
        finally:Path(unix).unlink(missing_ok=True)
    assert not file.with_name(file.name+".new").exists()


def test_real_worker_timeout_recovery_wall_cancel_and_output(monkeypatch):
    import asyncio,json,time
    from pathlib import Path
    from app.assistance.executor import run_subprocess
    from app.assistance.isolation import worker_command
    probe=Path(__file__).parent/"fixtures/s2_isolation_probe.py"
    async def check():
        launched=[]
        original=asyncio.create_subprocess_exec
        async def capture(*a,**kw):
            child=await original(*a,**kw);launched.append(child);return child
        monkeypatch.setattr(asyncio,"create_subprocess_exec",capture)
        loop=asyncio.get_running_loop()
        async def run(mode,seconds=4,active=lambda:True):
            result=await run_subprocess(worker_command(probe=probe)+[mode],b"{}",deadline=loop.time()+seconds,active=active)
            assert launched[-1].returncode is not None
            return result
        t=time.monotonic()
        assert (await run("cpu"))["status"]=="timeout"
        assert time.monotonic()-t<4.5
        assert (await run("sleep",.25))["status"]=="timeout"
        live=[True]
        task=asyncio.create_task(run("sleep",active=lambda:live[0]))
        await asyncio.sleep(.2);live[0]=False
        assert (await task)["status"]=="cancelled"
        assert (await run("output"))=={"status":"unsupported","reason":"LIMIT_OUTPUT"}
        body=json.dumps(dict(text="0.10000000000000000001+0.2",operation="evaluate",variables=[],domain={"kind":"reals"},plot_cap=512,plot_literal=10**12)).encode()
        result=await run_subprocess(worker_command(),body,deadline=loop.time()+4,active=lambda:True)
        assert result["prepared"]["candidates"]==["30000000000000000001/100000000000000000000"]
        assert launched[-1].returncode==0
    asyncio.run(check())


def test_bounded_queue_no_duplicate_children_and_cancel_waiter(monkeypatch):
    import asyncio
    from pathlib import Path
    from app.assistance import executor
    from app.assistance.isolation import worker_command
    probe=Path(__file__).parent/"fixtures/s2_isolation_probe.py"
    monkeypatch.setattr(executor,"worker_command",lambda:worker_command(probe=probe)+["sleep"])
    async def check():
        owner=executor.SymbolicExecutor();active=[True]*4
        submitted=[]
        original=asyncio.create_subprocess_exec
        async def capture(*a,**kw):
            child=await original(*a,**kw);submitted.append(child);return child
        monkeypatch.setattr(asyncio,"create_subprocess_exec",capture)
        async def complete(_):pass
        for n in range(4):owner.submit({},lambda n=n:active[n],complete)
        with pytest.raises(executor.QueueFull):owner.submit({},lambda:True,complete)
        await asyncio.sleep(.2);assert len(submitted)==1
        active[1]=False
        await asyncio.sleep(.2);assert owner.count==3 and len(submitted)==1
        await owner.close()
        assert owner.count==0 and all(child.returncode is not None for child in submitted)
    asyncio.run(check())


def test_linux_hard_memory_limit():
    import sys,subprocess
    from pathlib import Path
    from app.assistance.isolation import worker_command,clean_env
    if sys.platform!="linux":
        pytest.skip("Linux hard RLIMIT_AS; Darwin sampled RSS guard is tested separately.")
    probe=Path(__file__).parent/"fixtures/s2_isolation_probe.py"
    r=subprocess.run(worker_command(probe=probe)+["memory"],env=clean_env(),cwd="/",capture_output=True,timeout=5,check=True)
    assert r.stdout.strip()==b"DENIED"


def test_darwin_supervisor_memory_guard(monkeypatch):
    import sys,asyncio
    from pathlib import Path
    from app.assistance import executor
    from app.assistance.isolation import worker_command
    if sys.platform!="darwin":pytest.skip("Darwin RSS guard; Linux hard limit tested separately.")
    monkeypatch.setattr(executor,"mac_rss",lambda _:executor.MEMORY_BYTES+1)
    probe=Path(__file__).parent/"fixtures/s2_isolation_probe.py"
    async def check():
        result=await executor.run_subprocess(worker_command(probe=probe)+["sleep"],b"{}",deadline=asyncio.get_running_loop().time()+4,active=lambda:True)
        assert result=={"status":"unsupported","reason":"LIMIT_MEMORY"}
    asyncio.run(check())


def test_owner_private_actual_exact_route_status_and_cancel(client,monkeypatch):
    from api_helpers import auth_headers,create_room,register_account
    from test_assistance_s1 import call,payload,admit
    import time
    owner=register_account(client,name="Synthetic S2 host",email="s2host@example.com")
    room=create_room(client,owner["access_token"])
    writer=register_account(client,name="Synthetic S2 writer",email="s2writer@example.com")
    admit(client,room,owner,writer,write=True)
    monkeypatch.setenv("ASSISTANCE_CORE","1")
    monkeypatch.delenv("ASSISTANCE_EXACT",raising=False)
    data=payload(text="0.10000000000000000001+0.2")
    data.update(operation="evaluate",variables=[])
    assert call(client,room,owner,"interpret",data).status_code==503
    monkeypatch.setenv("ASSISTANCE_EXACT","1")
    assert call(client,room,writer,"interpret",data).status_code==403
    assert client.app.state.symbolic_executor.count==0
    def launch(data):
        r=call(client,room,owner,"interpret",data)
        assert r.status_code==200,r.text
        assert r.json()["outcome"]=={"status":"pending"} and r.headers["cache-control"]=="private, no-store"
        r=r.json()
        return {k:r[k] for k in ("schema_version","request_id","job_id","input_revision")} | {"kind":"status","tab_scope":data["tab_scope"]}
    def wait(lookup):
        deadline=time.monotonic()+5
        while time.monotonic()<deadline:
            r=call(client,room,owner,"status",lookup)
            assert r.status_code==200,r.text
            out=r.json()
            if out["outcome"]["status"]!="pending":return out
            time.sleep(.04)
        pytest.fail("Actual worker did not finish")
    lookup=launch(data)
    done=wait(lookup)
    assert done["outcome"]["status"]=="reading_ready"
    assert done["outcome"]["reading"]["expressions"]==[data["source"]["text"]]
    assert done["provenance"]["engine_version"]=="sympy-1.14.0"
    assert "claims" not in done["outcome"] and "candidates" not in done["outcome"]
    assert call(client,room,writer,"status",lookup).status_code==403
    assert call(client,room,owner,"status",{**lookup,"tab_scope":"b"*64}).status_code==404
    assert call(client,room,owner,"interpret",data).json()==done
    # Actually expensive allowed input reaches the worker and is killed on cancel.
    heavy=payload(text="floor(exp(exp(30)))");heavy.update(operation="evaluate",variables=[])
    job=launch(heavy)
    time.sleep(.1)
    cancelled=call(client,room,owner,"cancel",{**job,"kind":"cancel"})
    assert cancelled.json()["outcome"]["status"]=="cancelled"
    end=time.monotonic()+2
    while client.app.state.symbolic_executor.count and time.monotonic()<end:time.sleep(.05)
    assert client.app.state.symbolic_executor.count==0
    normal=payload(text="1+2");normal.update(operation="evaluate",variables=[])
    assert wait(launch(normal))["outcome"]["status"]=="reading_ready"
    monkeypatch.delenv("ASSISTANCE_EXACT")
    assert call(client,room,owner,"status",lookup).status_code==404
    assert client.app.state.assistance_store.count==0


def test_active_api_queue_refusal_never_returns_phantom_pending(client,monkeypatch):
    """Actual concurrent matching owner requests when global queue cannot admit."""
    from concurrent.futures import ThreadPoolExecutor
    from api_helpers import create_room,register_account
    from test_assistance_s1 import call,payload
    from app.assistance.executor import QueueFull
    owner=register_account(client,name="Synthetic S2 queue host",email="s2queue@example.com")
    room=create_room(client,owner["access_token"])
    monkeypatch.setenv("ASSISTANCE_CORE","1");monkeypatch.setenv("ASSISTANCE_EXACT","1")
    def full(*_):raise QueueFull()
    monkeypatch.setattr(client.app.state.symbolic_executor,"submit",full)
    request=payload(text="1+2");request.update(operation="evaluate",variables=[])
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures=[pool.submit(call,client,room,owner,"interpret",request) for _ in range(2)]
        assert [f.result(timeout=5).status_code for f in futures]==[429,429]
    assert client.app.state.assistance_store.count==0


def test_explicit_real_domain_clarification_and_typed_origin_guards(client,monkeypatch):
    from api_helpers import create_room,register_account
    from test_assistance_s1 import call,payload
    import time
    owner=register_account(client,name="Synthetic S2 bounds host",email="s2bounds@example.com")
    room=create_room(client,owner["access_token"])
    monkeypatch.setenv("ASSISTANCE_CORE","1");monkeypatch.setenv("ASSISTANCE_EXACT","1")
    denied=payload(text="x=1");denied["source"]["origin"]="student"
    assert call(client,room,owner,"interpret",denied).status_code==403
    unconnected=payload(text="synthetic word problem");unconnected["operation"]="word_problem"
    assert call(client,room,owner,"interpret",unconnected).status_code==503
    assert client.app.state.symbolic_executor.count==0
    missing=payload(text="x=1");missing["domain"]={"kind":"unspecified"}
    r=call(client,room,owner,"interpret",missing).json()
    lookup={k:r[k] for k in ("schema_version","input_revision","request_id","job_id")} | {"kind":"status","tab_scope":missing["tab_scope"]}
    until=time.monotonic()+5
    while time.monotonic()<until:
        out=call(client,room,owner,"status",lookup).json()
        if out["outcome"]["status"]!="pending":break
        time.sleep(.05)
    assert out["outcome"]["status"]=="clarification_needed"
    assert "claims" not in out["outcome"] and out["outcome"]["reading"] is None


def test_constructor_cannot_hide_large_exponent_behind_function_or_cancellation():
    for expression,vars in [("2^(sqrt(4096))",()),("2^(x-x+100)",("x",))]:
        problem=prepare(expression,operation="simplify",variables=vars)
        with pytest.raises(ExactInputError,match="LIMIT_EXPONENT"):
            construct(problem)
    assert construct(prepare("2^(sqrt(4))"))["candidates"]==["4"]
