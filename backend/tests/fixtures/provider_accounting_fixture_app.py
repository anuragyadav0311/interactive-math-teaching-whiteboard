"""Actual shared DB and synthetic metered transport; test entrypoint ONLY."""
from contextlib import asynccontextmanager
import json
from app.main import app
from app.assistance.hosted_visual import HostedVisualRuntime,parse_config

CONFIG={'allowed_origins':['https://api.reader-fixture.com'],'profiles':[{'id':'fixture_reader','label':'Synthetic metered reader','protocol':'inkplot-visual-v1','declaration':{'mode':'hosted','identity':{'transport_id':'fixture','model_id':'fixture-vision','revision':'fixed-v1'},'endpoint':'https://api.reader-fixture.com/v1/read','pinned_addresses':['8.8.8.8'],'secret_ref':'P11_SYNTHETIC_ONLY','operator_approved':True},'sources':['image','ink'],'metering':{'contract':'inkplot-metering-v1','currency':'XTS','price_version':'synthetic-price-1','max_input':10,'max_output':20,'max_image':5,'input_rate':2,'output_rate':3,'image_rate':4,'operator_metering_approved':True}}]}

class Transport:
    def post(self,profile,body,credential,current,cancelled):
        assert current() and not cancelled() and credential=='synthetic-only'
        assert set(body)=={'schema_version','model_id','revision','source','image_base64','task','accounting'}
        a=body['accounting'];assert a['contract']=='inkplot-metering-v1' and a['maximum_micros']==100
        return {'schema_version':1,'model_id':'fixture-vision','revision':'fixed-v1','disposition':'review_required','notation':'2*x+3=7','accounting_usage':{'dispatch_id':a['dispatch_id'],'price_version':a['price_version'],'input_units':1,'output_units':2,'image_units':1}}
    def close(self):pass

original=app.router.lifespan_context
@asynccontextmanager
async def lifespan(application):
    async with original(application):
        # First synthetic credential unresolved: reservation void before any
        # POST. Second only after fresh per-attempt teacher consent.
        count=0
        def resolver(_):
            nonlocal count
            count+=1;return None if count==1 else 'synthetic-only'
        application.state.assistance_hosted_visual_runtime=HostedVisualRuntime(parse_config(json.dumps(CONFIG)),Transport(),resolver,application.state.assistance_provider_accounting)
        yield
app.router.lifespan_context=lifespan
