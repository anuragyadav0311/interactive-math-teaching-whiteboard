"""Only browser-test fixture; no actual endpoint, credential or model."""
from contextlib import asynccontextmanager
import json
from app.assistance.hosted_visual import HostedVisualRuntime,parse_config
from app.assistance import semantic_protocol as sem
from semantic_problem_fixture_app import app
from hosted_visual_fixture_app import CONFIG
TEXT='A box holds 18 pens split into 3 identical packets. How many in each packet?'
CANDIDATE={'disposition':'proposed','goal':'solve','formula':'3*x=18','variable':'x','domain':'unspecified','lower':'','upper':'','include_lower':False,'include_upper':False,'point':'','evidence':[TEXT],'reason':'none'}
class Synthetic:
    def post(self,profile,body,credential,current,cancelled):
        assert body['schema_version']==2 and body['text']==TEXT and current() and not cancelled()
        r=sem.semantic_review_v2(TEXT,CANDIDATE)
        return {**r,'model_id':profile.declaration.identity.model_id,'revision':profile.declaration.identity.revision}
    def close(self):pass
previous=app.router.lifespan_context
@asynccontextmanager
async def lifespan(application):
    async with previous(application):
        old=application.state.assistance_hosted_visual_runtime
        profile={**CONFIG['profiles'][0],'protocol':'inkplot-reading-v2','sources':['word_problem']}
        runtime=HostedVisualRuntime(parse_config(json.dumps({**CONFIG,'profiles':[profile]})),Synthetic(),lambda _:'synthetic-private-hint-only',fixture_only=True)
        application.state.assistance_hosted_visual_runtime=runtime
        try:yield
        finally:runtime.close();application.state.assistance_hosted_visual_runtime=old
app.router.lifespan_context=lifespan
