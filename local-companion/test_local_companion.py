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

if __name__=="__main__": unittest.main()
