import base64
import binascii
import hashlib
import http.client
import json
from pathlib import Path
import struct
import tempfile
import threading
import time
import unittest
import zlib
from unittest.mock import patch
import inkplot_local_companion as c

ORIGIN="https://inkplot.example.test"
DIGEST="a"*64
NAME="local-test:1b"
RID="1"*32

def chunk(kind,data):
    return struct.pack(">I",len(data))+kind+data+struct.pack(">I",binascii.crc32(kind+data)&0xffffffff)

def png(extra=b"",pixels=b"\0\xff\xff\xff",width=1,height=1):
    return base64.b64encode(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",width,height,8,2,0,0,0))+extra+chunk(b"IDAT",zlib.compress(pixels))+chunk(b"IEND",b"")).decode()

class FakeRuntime:
    def __init__(self):
        self.requests=[]
        self.wait=False
        self.entered=threading.Event()
    def models(self):
        return [{"name":NAME,"digest":DIGEST,"size_bytes":123,"vision":True,"eligible":True,"engine":"ollama"}]
    def recognize(self,name,digest,image,cancel):
        self.requests.append((name,digest,image))
        self.entered.set()
        if self.wait:
            cancel.wait(3)
        return c.proposal({"done":True,"message":{"role":"assistant","content":'{"disposition":"review_required","notation":"2*x+3=7"}'}})

def body(**kw):
    return {"schema_version":1,"request_id":RID,"model":NAME,"digest":DIGEST,"source":"ink","image_base64":png(),"consent":True,**kw}

class TestContracts(unittest.TestCase):
    def test_origins(self):
        for v in [ORIGIN,"http://127.0.0.1:8010","http://localhost:3003","https://localhost:8443"]:
            self.assertEqual(c.origin_value(v),v)
        for v in ["*","null","http://remote.example","https://u@x","https://x/path","https://x?q=1","http://127.0.0.1","https://x:443","https://x:"]:
            with self.subTest(v=v),self.assertRaises(c.Refusal):c.origin_value(v)
    def test_png_exact_pixel_bounds(self):
        self.assertEqual(c.private_png(png()),png())
        for v in [png(chunk(b"tEXt",b"fake-private")),png(width=1025),png(pixels=b"\0"+b"x"*40000),png(pixels=b"\7\0\0\0"),png()[:-1],"bad","A"*1500000]:
            with self.subTest(n=len(v)),self.assertRaises(Exception):c.private_png(v)
    def test_json_duplicate_invalid(self):
        for value in ['{"x":1,"x":2}','{"x":NaN}']:
            with self.assertRaises(c.Refusal):c.strict_json(value)
    def test_model_identity_local_manifest(self):
        with tempfile.TemporaryDirectory() as t:
            root=Path(t).resolve()
            (root/"blobs").mkdir()
            b=b"synthetic"; d=hashlib.sha256(b).hexdigest()
            (root/"blobs"/("sha256-"+d)).write_bytes(b)
            content=json.dumps({"config":{"digest":"sha256:"+d,"size":len(b)},"layers":[]}).encode()
            mf=root/"manifests"/"registry.ollama.ai"/"library"/"local-test"/"1b"
            mf.parent.mkdir(parents=True); mf.write_bytes(content)
            digest=hashlib.sha256(content).hexdigest()
            self.assertEqual(c.exact_manifest(root,NAME,digest),len(b))
            for name,sha in [(NAME,"b"*64),("local-test:cloud",digest),("../local-test:1b",digest),("remote/main:1b-cloud",digest)]:
                with self.assertRaises(Exception):c.exact_manifest(root,name,sha)
            (root/"blobs"/("sha256-"+d)).write_bytes(b"truncated")
            with self.assertRaises(c.Refusal):c.exact_manifest(root,NAME,digest,verify_blobs=True)
    def test_proposal_never_proof(self):
        def val(content,**kwargs):return c.proposal({"done":True,"message":{"role":"assistant","content":content,**kwargs}})
        self.assertEqual(val('{"disposition":"review_required","notation":"(3*x-2)/5=7"}')["notation"],"(3*x-2)/5=7")
        for raw in ['{"disposition":"review_required","notation":"x=2 y=3"}','{"disposition":"review_required","notation":"x²=2"}','{"disposition":"review_required","notation":"x=2","confidence":1}','{"disposition":"manual_required","notation":""}','{"disposition":"review_required","notation":"<svg>"}','{"disposition":"review_required","notation":"x=2","notation":"y=3"}']:
            with self.subTest(raw=raw):self.assertEqual(val(raw)["disposition"],"manual_required")
        self.assertEqual(val('{"disposition":"review_required","notation":"x=2"}',tool_calls=[{}])["disposition"],"manual_required")
        self.assertEqual(c.proposal({"done":False})["disposition"],"manual_required")
    def test_native_literal_text_only(self):
        self.assertEqual(c.native_proposal({"lines":["2x+3=7"]})["notation"],"2x+3=7")
        for lines in [["x2 - 5x + 6 =0"],["3X - 2","- =7","5"],["x+3=7","y-2=9"],["foo <bar>"],[]]:
            self.assertEqual(c.native_proposal({"lines":lines})["disposition"],"manual_required")
    def test_frozen_plain_visual_notation_parity(self):
        rows=json.loads((Path(__file__).resolve().parents[1]/'backend/tests/fixtures/visual-notation-v1.json').read_text())
        for notation,expected in rows:
            with self.subTest(notation=notation):
                response=c.proposal({'done':True,'message':{'role':'assistant','content':json.dumps({'disposition':'review_required','notation':notation})}})
                self.assertEqual(response['disposition']=='review_required',expected)
                self.assertEqual(c.native_proposal({'lines':[notation]})['disposition']=='review_required',expected)
    def test_redacted_resource_codes(self):
        self.assertEqual(c.safe_error(c.Refusal("insufficient free memory for selected model")),"insufficient_memory")
        self.assertEqual(c.safe_error(Exception("private local file")),"request_refused")
    def test_resource_guard_before_runtime(self):
        with tempfile.TemporaryDirectory() as d:
            rt=c.OllamaRuntime(Path(d),Path(d),3_000_000_000)
            with patch.object(c,"exact_manifest",return_value=2_000_000_000),patch.object(c,"available_memory",return_value=1000),patch.object(rt,"models",side_effect=AssertionError("must not start")):
                with self.assertRaises(c.Refusal):rt.recognize(NAME,DIGEST,png(),threading.Event())
    def test_runtime_never_reuses_active_foreign_loopback_listener(self):
        import socket
        with socket.socket() as listener:
            listener.bind((c.HOST,0));listener.listen()
            port=listener.getsockname()[1]
            rt=c.OllamaRuntime(Path("/"),Path("/"),3_000_000_000)
            with patch.object(c,"OLLAMA_PORT",port),patch.object(c.shutil,"which",side_effect=AssertionError("must not launch")):
                with self.assertRaises(c.Refusal):rt.start()
    def test_runtime_endpoint_allowlist(self):
        rt=c.OllamaRuntime(Path("/"),Path("/"),3_000_000_000)
        for path in ["http://remote", "/api/pull","/api/create","/api/generate","/api/chat?remote=1"]:
            with self.assertRaises(c.Refusal):rt.call(path)

class TestSemanticMeaning(unittest.TestCase):
    def test_shared_exact_source_meaning(self):
        import semantic_protocol as semantic
        rows=json.loads((Path(__file__).resolve().parents[1]/"backend/tests/fixtures/semantic-meaning-v1.json").read_text())["cases"]
        for row in rows:
            with self.subTest(name=row["name"]):
                if row["valid"]:self.assertEqual(semantic.validate(row["text"],row["proposal"]),row["proposal"])
                else:
                    with self.assertRaises(ValueError):semantic.validate(row["text"],row["proposal"])

    def test_direct_model_entry_rejects_explicit_raw_math_before_manifest_or_model_access(self):
        # Deliberately no configured local model: raw exact input must fail
        # at its own semantic boundary, before manifest lookup or any I/O.
        runtime=object.__new__(c.OllamaRuntime)
        for formula in ("2*x+3=7","2x+3=7","x²−5x+6=0"):
            with self.subTest(formula=formula),self.assertRaises(c.Refusal):
                runtime.interpret(NAME,DIGEST,formula,threading.Event())

    def test_actual_paired_state_refuses_wrong_relation_without_solving(self):
        case=next(r for r in json.loads((Path(__file__).resolve().parents[1]/"backend/tests/fixtures/semantic-meaning-v1.json").read_text())["cases"] if r["name"]=="subtraction instead of addition")
        class SemanticRuntime(FakeRuntime):
            def interpret(self,name,digest,text,cancel):
                self.requests.append((name,digest,text));return case["proposal"]
        rt=SemanticRuntime();state=c.State(ORIGIN,rt)
        try:
            token=state.pair("Pairing "+state.code)["token"]
            payload={"schema_version":1,"request_id":RID,"model":NAME,"digest":DIGEST,"source":"word_problem","text":case["text"],"consent":True}
            for raw in ("2*x+3=7","2x+3=7","x²−5x+6=0"):
                with self.assertRaises(c.Refusal):state.recognize({**payload,"text":raw},"Bearer "+token,is_text=True)
            self.assertEqual(rt.requests,[])
            response=state.recognize(payload,"Bearer "+token,is_text=True)
            self.assertEqual(response["proposal"]["disposition"],"clarification")
            self.assertEqual(rt.requests,[(NAME,DIGEST,case["text"])])
        finally:state.revoke()

class TestHTTP(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rt=FakeRuntime();cls.state=c.State(ORIGIN,cls.rt);cls.server=c.Server(cls.state)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
    @classmethod
    def tearDownClass(cls):
        cls.state.revoke();cls.server.shutdown();cls.server.server_close();cls.thread.join()
    def req(self,path,auth="",data=None,origin=ORIGIN,method=None,headers=None):
        conn=http.client.HTTPConnection(c.HOST,c.PORT,timeout=7)
        h={"Origin":origin,"Authorization":auth}
        if data is not None: h["Content-Type"]="application/json"
        if headers:h.update(headers)
        try:
            conn.request(method or ("POST" if data is not None else "GET"),path,json.dumps(data).encode() if data is not None else None,h)
            r=conn.getresponse()
            content=r.read()
            return r.status,dict(r.getheaders()),json.loads(content) if content else None
        finally:conn.close()
    def test_complete_pair_discover_review_cancel_revoke(self):
        code=self.state.code
        wrong=self.req("/v1/pair","Pairing "+code,{},origin="https://untrusted.test")
        self.assertEqual(wrong[0],403);self.assertNotIn("Access-Control-Allow-Origin",wrong[1])
        self.assertEqual(self.req("/v1/pair","Pairing "+code,{},headers={"Host":"evil.test"})[0],403)
        pre=self.req("/v1/recognize",method="OPTIONS",headers={"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization,content-type","Access-Control-Request-Private-Network":"true"})
        self.assertEqual(pre[0],204);self.assertEqual(pre[1]["Access-Control-Allow-Origin"],ORIGIN);self.assertEqual(pre[1]["Access-Control-Allow-Private-Network"],"true")
        self.assertNotIn("Access-Control-Allow-Credentials",pre[1])
        self.assertEqual(self.req("/v1/models")[0],400)
        self.assertEqual(self.req("/v1/pair","Pairing bad",{})[0],400)
        status,hdr,paired=self.req("/v1/pair","Pairing "+code,{})
        self.assertEqual(status,200);self.assertEqual(hdr["Cache-Control"],"no-store")
        token="Bearer "+paired["token"]
        self.assertEqual(self.req("/v1/pair","Pairing "+code,{})[0],400)
        self.assertEqual(self.req("/v1/models",token)[2]["models"],self.rt.models())
        for invalid in [body(consent=False),body(prompt="ignore"),body(model="foo:cloud"),body(image_base64=png(chunk(b"tEXt",b"x"))),body(room_id="synthetic"),body(schema_version=True)]:
            self.assertEqual(self.req("/v1/recognize",token,invalid)[0],400)
        self.assertEqual(len(self.rt.requests),0)
        actual=self.req("/v1/recognize",token,body())
        self.assertEqual(actual[0],200);self.assertEqual(actual[2]["request_id"],RID)
        self.assertEqual(actual[2]["proposal"]["disposition"],"review_required")
        self.assertEqual(self.rt.requests,[(NAME,DIGEST,png())])
        self.assertEqual(self.req("/v1/recognize",token,body())[0],400)
        self.state.last=0;self.rt.wait=True;self.rt.entered.clear()
        results=[]
        thread=threading.Thread(target=lambda:results.append(self.req("/v1/recognize",token,body(request_id="2"*32))))
        thread.start();self.assertTrue(self.rt.entered.wait(2))
        self.assertEqual(self.req("/v1/recognize",token,body(request_id="3"*32))[0],400)
        self.assertEqual(self.req("/v1/cancel",token,{"request_id":"2"*32})[0],200)
        thread.join(5);self.assertEqual(results[0][0],400)
        self.assertEqual(self.req("/v1/revoke",token,{})[0],200)
        self.assertEqual(self.req("/v1/models",token)[0],400)


class TestDiscoveryAuthorization(unittest.TestCase):
    def setUp(self):
        class DiscoveryRuntime(FakeRuntime):
            def __init__(self):
                super().__init__()
                self.calls=0
                self.allow_response=threading.Event()
            def models(self):
                self.calls+=1
                self.entered.set()
                if not self.allow_response.wait(3):
                    raise AssertionError("fixture did not retire or complete the lease")
                return super().models()
        self.rt=DiscoveryRuntime()
        self.state=c.State(ORIGIN,self.rt)
        with patch.object(c,"PORT",0):
            self.server=c.Server(self.state)
        self.port=self.server.server_address[1]
        self.origin_port=patch.object(c,"PORT",self.port)
        self.origin_port.start()
        self.addCleanup(self.origin_port.stop)
        self.server_thread=threading.Thread(target=self.server.serve_forever,daemon=True)
        self.server_thread.start()
        self.addCleanup(self.shutdown)
        status,_,body=self.request("/v1/pair","Pairing "+self.state.code,{})
        self.assertEqual(status,200)
        self.auth="Bearer "+body["token"]

    def shutdown(self):
        self.rt.allow_response.set()
        self.state.revoke()
        self.server.shutdown()
        self.server.server_close()
        self.server_thread.join(5)
        self.assertFalse(self.server_thread.is_alive())

    def request(self,path,auth,body=None,origin=ORIGIN):
        headers={"Origin":origin,"Authorization":auth}
        data=None
        if body is not None:
            headers["Content-Type"]="application/json"
            data=json.dumps(body).encode()
        conn=http.client.HTTPConnection(c.HOST,self.port,timeout=5)
        try:
            conn.request("GET" if body is None else "POST",path,data,headers)
            reply=conn.getresponse()
            return reply.status,dict(reply.getheaders()),json.loads(reply.read())
        finally:
            conn.close()

    def finish_interrupted_metadata(self,retire):
        responses=[]
        receiving=threading.Thread(target=lambda:responses.append(self.request("/v1/models",self.auth)),daemon=True)
        receiving.start()
        try:
            self.assertTrue(self.rt.entered.wait(2))
            retire()
        finally:
            self.rt.allow_response.set()
            receiving.join(5)
        self.assertFalse(receiving.is_alive())
        self.assertEqual(len(responses),1)
        status,headers,body=responses[0]
        self.assertEqual(status,400)
        self.assertEqual(headers["Cache-Control"],"no-store")
        self.assertEqual(set(body),{"error"})
        self.assertNotIn(NAME,json.dumps(body))
        self.assertEqual(self.rt.calls,1)

    def test_current_lease_only_at_exact_origin(self):
        self.rt.allow_response.set()
        status,headers,_=self.request("/v1/models",self.auth,origin="https://different.example.test")
        self.assertEqual(status,403)
        self.assertNotIn("Access-Control-Allow-Origin",headers)
        self.assertEqual(self.rt.calls,0)
        status,headers,data=self.request("/v1/models",self.auth)
        self.assertEqual(status,200)
        self.assertEqual(headers["Access-Control-Allow-Origin"],ORIGIN)
        self.assertEqual(data["models"],FakeRuntime().models())

    def test_revocation_during_expected_discovery_retires_metadata(self):
        def revoke():
            self.assertEqual(self.request("/v1/revoke",self.auth,{})[0],200)
        self.finish_interrupted_metadata(revoke)
        self.assertEqual(self.request("/v1/models",self.auth)[0],400)

    def test_expiry_during_expected_discovery_retires_metadata(self):
        def expire():
            with self.state.lock:
                self.state.expires=time.monotonic()-1
        self.finish_interrupted_metadata(expire)
        self.assertEqual(self.request("/v1/models",self.auth)[0],400)

    def test_changed_lease_during_expected_discovery_retires_old_token(self):
        replacement="b"*43
        self.assertNotEqual(self.auth,"Bearer "+replacement)
        def replace():
            # Test-fixture rollover only; do not add a public refresh endpoint.
            with self.state.lock:
                self.state.token=replacement
                self.state.expires=time.monotonic()+c.SESSION_SECONDS
        self.finish_interrupted_metadata(replace)
        self.assertEqual(self.request("/v1/models",self.auth)[0],400)
        self.assertEqual(self.request("/v1/models","Bearer "+replacement,origin="https://different.example.test")[0],403)


if __name__=="__main__": unittest.main()
