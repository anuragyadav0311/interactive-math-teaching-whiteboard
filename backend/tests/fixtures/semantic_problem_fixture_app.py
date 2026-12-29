"""Synthetic browser-only transport; no model service or credential."""
from contextlib import asynccontextmanager
import json
from app.main import app
from app.assistance.hosted_visual import HostedVisualRuntime,parse_config
from app.assistance.same_host_visual import SameHostRuntime,parse_same_host_config
from app.assistance import semantic_protocol as sem
from hosted_visual_fixture_app import CONFIG,SAME

def extraction(text):
    if text=="Find the real x satisfying 2*x+3=11.":
        return {"disposition":"proposed","goal":"solve","formula":"2*x-3=11","variable":"x","domain":"reals","lower":"","upper":"","include_lower":False,"include_upper":False,"point":"","evidence":[text],"reason":"none"}
    if text=="Solve for real x: 2*x=8 with x<3.":
        return {"disposition":"proposed","goal":"solve","formula":"2*x=8","variable":"x","domain":"below","lower":"","upper":"3","include_lower":False,"include_upper":False,"point":"","evidence":[text],"reason":"none"}
    if not text.startswith("Solve and graph 2*x+3=7 over the real numbers."):
        return sem.refusal("clarification","missing_detail")
    return {"disposition":"proposed","goal":"solve_and_graph","formula":"2*x+3=7","variable":"x","domain":"reals","lower":"","upper":"","include_lower":False,"include_upper":False,"point":"","evidence":["Solve and graph 2*x+3=7 over the real numbers."],"reason":"none"}

class FixtureHosted:
    def post(self,profile,payload,credential,current,cancelled):
        assert credential=="synthetic-semantic-only" and current() and not cancelled()
        assert set(payload)=={"schema_version","model_id","revision","source","text","task"} and payload["source"]=="word_problem"
        return {"schema_version":1,"model_id":"fixture-vision","revision":"fixed-v1","proposal":extraction(payload["text"])}
    def close(self):pass

class FixtureLocal:
    def discover(self,profiles,max_bytes):return [(p,"ready",123000000) for p in profiles]
    def recognize(self,p,max_bytes,source,text,current,cancelled):
        assert source=="word_problem" and current() and not cancelled()
        return extraction(text)
    def close(self):pass

# Imported visual fixture owns lifespan. Replace that synthetic runtime, not
# production setup; no external destinations ever contacted.
original=app.router.lifespan_context
@asynccontextmanager
async def lifespan(application):
    async with original(application):
        hosted={**CONFIG,"profiles":[{**CONFIG["profiles"][0],"protocol":"inkplot-reading-v1","sources":["word_problem"]}]}
        local={**SAME,"profiles":[{**SAME["profiles"][0],"sources":["word_problem"]}]}
        prior_h=application.state.assistance_hosted_visual_runtime;prior_s=application.state.assistance_same_host_runtime
        application.state.assistance_hosted_visual_runtime=HostedVisualRuntime(parse_config(json.dumps(hosted)),FixtureHosted(),lambda _:"synthetic-semantic-only",fixture_only=True)
        application.state.assistance_same_host_runtime=SameHostRuntime(parse_same_host_config(json.dumps(local)),FixtureLocal(),fixture_only=True)
        try:yield
        finally:
            application.state.assistance_hosted_visual_runtime.close();application.state.assistance_same_host_runtime.close()
            application.state.assistance_hosted_visual_runtime=prior_h;application.state.assistance_same_host_runtime=prior_s
app.router.lifespan_context=lifespan
