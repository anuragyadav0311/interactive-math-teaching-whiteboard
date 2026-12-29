"""Synthetic browser test entrypoint, NEVER used by production startup."""
from contextlib import asynccontextmanager
import json
from app.main import app
from app.assistance.hosted_visual import HostedVisualRuntime,parse_config
from app.assistance.same_host_visual import SameHostRuntime,parse_same_host_config

CONFIG={"allowed_origins":["https://api.reader-fixture.com"],"profiles":[{
    "id":"fixture_reader","label":"Synthetic hosted reader","protocol":"inkplot-visual-v1",
    "declaration":{"mode":"hosted","identity":{"transport_id":"fixture","model_id":"fixture-vision","revision":"fixed-v1"},
    "endpoint":"https://api.reader-fixture.com/v1/read","pinned_addresses":["8.8.8.8"],"secret_ref":"SYNTHETIC_ONLY","operator_approved":True},
    "sources":["image","ink"]}]}


class FixtureTransport:
    def post(self,profile,payload,credential,current,cancelled):
        assert credential=="synthetic-not-real" and current() and not cancelled()
        assert set(payload)=={"schema_version","model_id","revision","source","image_base64","task"}
        return {"schema_version":1,"model_id":"fixture-vision","revision":"fixed-v1","disposition":"review_required","notation":"2*x+3=7"}
    def close(self):pass

SAME={"endpoint":"http://127.0.0.1:11434","same_network_namespace_confirmed":True,"local_only_runtime_confirmed":True,"profiles":[{
    "id":"fixture_local","label":"Synthetic server-local reader","model_name":"fixture:1b","manifest_digest":"a"*64,"sources":["image","ink"]}]}
class FixtureSameHost:
    def discover(self,profiles,max_bytes):return [(p,"ready",123000000) for p in profiles]
    def recognize(self,profile,max_bytes,source,image,current,cancelled):
        assert current() and not cancelled()
        return {"schemaVersion":1,"disposition":"review_required","notation":"2*x+3=7","uncertain":[],"clarification":[]}
    def close(self):pass

original=app.router.lifespan_context
@asynccontextmanager
async def lifespan(application):
    async with original(application):
        # Direct in-process synthetic binding, not configurable via normal
        # environment flags, does not resolve any hostname or read a secret.
        application.state.assistance_hosted_visual_runtime=HostedVisualRuntime(parse_config(json.dumps(CONFIG)),FixtureTransport(),lambda _:"synthetic-not-real",fixture_only=True)
        application.state.assistance_same_host_runtime=SameHostRuntime(parse_same_host_config(json.dumps(SAME)),FixtureSameHost(),fixture_only=True)
        yield
app.router.lifespan_context=lifespan
