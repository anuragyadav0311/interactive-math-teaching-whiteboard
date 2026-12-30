"""Actual paired state V2 opt-in with only a fake runtime; no Ollama process."""
import unittest
import json
import threading
from unittest.mock import patch
import inkplot_local_companion as c
import semantic_protocol as sem
from test_local_companion import ORIGIN,NAME,DIGEST,RID,FakeRuntime
TEXT='A box holds 18 pens split into 3 identical packets. How many in each packet?'
CANDIDATE={'disposition':'proposed','goal':'solve','formula':'3*x=18','variable':'x','domain':'unspecified','lower':'','upper':'','include_lower':False,'include_upper':False,'point':'','evidence':[TEXT],'reason':'none'}
class V2Runtime(FakeRuntime):
    semantic_hint_enabled=True
    def interpret_v2(self,name,digest,text,cancel):
        self.requests.append((name,digest,text));return sem.semantic_review_v2(text,CANDIDATE)
    def interpret(self,name,digest,text,cancel):
        self.requests.append((name,digest,text));return sem.refusal('clarification','unrepresented_constraint')
class TestHint(unittest.TestCase):
    def test_opt_in_source_guard_and_no_extra_operation(self):
        rt=V2Runtime();s=c.State(ORIGIN,rt);token=s.pair('Pairing '+s.code)['token'];auth='Bearer '+token
        req={'schema_version':2,'request_id':RID,'model':NAME,'digest':DIGEST,'source':'word_problem','text':TEXT,'consent':True}
        try:
            with self.assertRaises(c.Refusal):s.recognize({**req,'text':'A number doubled is 14. Find the number.'},auth,True)
            self.assertEqual(rt.requests,[])
            result=s.recognize(req,auth,True);self.assertEqual(result['schema_version'],2);self.assertEqual(result['unverified_hint']['candidate'],CANDIDATE);self.assertEqual(result['proposal']['disposition'],'clarification')
            with self.assertRaises(c.Refusal):s.recognize(req,auth,True)
            self.assertEqual(len(rt.requests),1)
        finally:s.revoke()
        rt=FakeRuntime();s=c.State(ORIGIN,rt);token=s.pair('Pairing '+s.code)['token']
        try:
            with self.assertRaises(c.Refusal):s.recognize(req,'Bearer '+token,True)
            self.assertEqual(rt.requests,[])
        finally:s.revoke()

    def test_actual_device_ollama_codec_uses_one_synthetic_completion(self):
        rt=c.OllamaRuntime('/synthetic/models','/synthetic/runtime',3_000_000_000,semantic_hint_enabled=True);calls=[]
        def call(path,body=None,**kwargs):
            calls.append(path)
            if path=='/api/tags':return {'models':[{'name':NAME,'digest':DIGEST}]}
            if path=='/api/show':return {'capabilities':['completion']}
            assert path=='/api/chat' and body['messages'][-1]['content']==TEXT and body['format']==sem.SCHEMA
            return {'model':NAME,'done':True,'message':{'role':'assistant','content':json.dumps(CANDIDATE)}}
        with patch.object(c,'exact_manifest',return_value=1_000_000),patch.object(c,'available_memory',return_value=4_000_000_000),patch.object(rt,'call',side_effect=call),patch.object(rt,'stop'):
            with self.assertRaises(c.Refusal):rt.interpret_v2(NAME,DIGEST,'A number doubled is 14. Find the number.',threading.Event())
            self.assertEqual(calls,[])
            out=rt.interpret_v2(NAME,DIGEST,TEXT,threading.Event())
            self.assertEqual(out['unverified_hint']['candidate'],CANDIDATE);self.assertEqual(calls.count('/api/chat'),1)
