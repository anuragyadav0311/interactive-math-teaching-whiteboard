"""P09 selected synthetic strokes/crop, actual lease, separate fake invoice.
No vendor accounts, key, text/images of real users or network.
"""
import base64,hashlib,hmac,json
from copy import deepcopy
import pytest
from app.assistance.access import AccessIdentity
from app.assistance.handwriting_gateway import HandwritingLease,selection_receipt
from app.assistance.provider_config import ProviderDeclaration
from app.assistance.operator_native_reader import OperatorReaderRefused
from app.assistance.operator_specialist_reader import (SpecialistRequestPrice,SpecialistPlan,SpecialistTicket,SpecialistUsage,SpecialistReply,NormalizedScaleReceipt,SpecialistOperatorAdapter,PinnedSpecialistTransport,encode_specialist_request)
from test_handwriting_gateway import selected,refs,png
WHO=AccessIdentity('synthetic-owner','synthetic-room',2);SCOPE=('a'*64,'b'*32,'c'*32);VERSION='synthetic-specialist-revision'

def plan(protocol):
    endpoint={'mathpix-strokes-v1':'https://api.mathpix.com/v3/strokes','mathpix-image-v1':'https://api.mathpix.com/v3/text','myscript-strokes-v1':'https://cloud.myscript.com/api/v4.0/iink/recognize/'}[protocol]
    d=ProviderDeclaration.model_validate({'mode':'hosted','identity':{'transport_id':protocol,'model_id':'synthetic-specialist','revision':VERSION},'endpoint':endpoint,'pinned_addresses':('8.8.8.8',),'secret_ref':'SYNTHETIC_APP_ID','operator_approved':True})
    return SpecialistPlan(protocol,d,'SYNTHETIC_AUTH_KEY',SpecialistRequestPrice('XTS','synthetic-price',100,True))

def source(protocol):
    if protocol=='mathpix-image-v1':
        s=png();q=None;l=HandwritingLease.crop(WHO,*SCOPE,VERSION,s,hashlib.sha256(base64.b64decode(s)).hexdigest(),True)
    else:
        s=selected();q=refs(s);l=HandwritingLease.strokes(WHO,*SCOPE,protocol,VERSION,s,q,selection_receipt(s,q),True)
    return l,s,q

class Ledger:
    """Test-only one-request independent metering; no token fields/real ledger."""
    def __init__(self,p):self.p=p;self.state=None;self.events=[];self.ticket=SpecialistTicket('d'*32,p.binding_id,p.price.price_version)
    def reserve(self,owner,request,binding,price):
        assert owner==WHO and request==SCOPE[1] and binding==self.p.binding_id and price==self.p.price and self.state is None;self.state='reserved';self.events.append('reserve');return self.ticket
    def dispatch(self,t):assert t==self.ticket and self.state=='reserved';self.state='dispatched';self.events.append('dispatch')
    def settle(self,t,usage):assert t==self.ticket and self.state=='dispatched' and usage.matches(t,self.p);self.state='settled';self.events.append('settle')
    def abort(self,t):assert t==self.ticket;self.state='void' if self.state=='reserved' else 'unknown';self.events.append('abort')

@pytest.mark.parametrize('protocol',['mathpix-strokes-v1','mathpix-image-v1','myscript-strokes-v1'])
@pytest.mark.parametrize('outcome',['success','unknown_invoice','stale','unqualified_revision'])
def test_actual_private_selected_source_and_separate_request_contract(protocol,outcome):
    p=plan(protocol);lease,s,q=source(protocol);original=deepcopy(s);current=[(WHO,*SCOPE,s,q)];a=Ledger(p);called=[];secrets=[]
    class Wire:
        def post(self,plan,body,headers,guard,cancelled):
            assert a.state=='dispatched' and guard() and not cancelled();called.append(body);payload=json.loads(body)
            if protocol.startswith('mathpix'):
                assert headers['app_id']=='synthetic-app' and headers['app_key']=='synthetic-key' and payload['metadata']=={'improve_mathpix':False}
                if protocol.endswith('strokes-v1'):assert payload['strokes']['strokes']=={'x':[[0,1024],[512]],'y':[[0,512],[512]]}
                else:assert payload['src']=='data:image/png;base64,'+s
                raw=json.dumps({'version':VERSION if outcome!='unqualified_revision' else 'other','latex_styled':r'\frac{x_1}{2}=3','text':r'\(\frac{x_1}{2}=3\)','confidence':.98,'confidence_rate':.99}).encode();revision=None
            else:
                assert headers['applicationKey']=='synthetic-app' and headers['hmac']==hmac.new(b'synthetic-appsynthetic-key',body,hashlib.sha512).hexdigest()
                assert payload['strokes']==[{'x':[0,1024],'y':[0,512]},{'x':[512],'y':[512]}] and payload['scaleX']==payload['scaleY']==.05
                raw=br'\frac{x_1}{2}=3';revision=VERSION if outcome!='unqualified_revision' else None
            assert not any(t in body for t in (b'synthetic-owner',b'synthetic-room',b'ink-a',b'ink-b',b'pressure',b'timestamps',b'999'))
            if outcome=='stale':current[0]=(AccessIdentity('synthetic-owner','synthetic-room',3),*SCOPE,s,q)
            usage=None if outcome=='unknown_invoice' else SpecialistUsage(a.ticket.dispatch_id,p.price.price_version,1,100,'e'*64)
            return SpecialistReply(raw,usage,revision)
    def resolve(ref):assert a.state=='reserved';secrets.append(ref);return 'synthetic-app' if ref==p.declaration.secret_ref else 'synthetic-key'
    adapter=SpecialistOperatorAdapter(p,a,resolve,fixture_transport=Wire());scale=NormalizedScaleReceipt(lease.stroke_digest,'f'*64,'0.05',True) if protocol.startswith('myscript') else None
    if outcome in ('unknown_invoice','stale'):
        with pytest.raises(OperatorReaderRefused):adapter.read(lease,lambda:current[0],lambda:False,scale_receipt=scale)
    else:
        out=adapter.read(lease,lambda:current[0],lambda:False,scale_receipt=scale)
        assert out['disposition']==('review_required' if outcome=='success' else 'manual_required')
        if outcome=='success':assert out['notation']=='((x_1)/(2))=3'
    assert a.state==('unknown' if outcome=='unknown_invoice' else 'settled') and len(called)==1 and s==original and len(secrets)==2
    with pytest.raises(OperatorReaderRefused):adapter.read(lease,lambda:current[0],lambda:False,scale_receipt=scale)
    assert len(called)==1


def test_actual_specialist_default_off_and_no_guessed_scale_or_nonlocal_crop():
    p=plan('myscript-strokes-v1');lease,s,q=source(p.protocol);a=Ledger(p)
    off=SpecialistOperatorAdapter(p,a,lambda _:pytest.fail('no key'))
    with pytest.raises(OperatorReaderRefused):off.read(lease,lambda:(WHO,*SCOPE,s,q),lambda:False)
    assert a.state is None and not a.events
    class Wire:
        def post(self,*a):pytest.fail('no network')
    for scale in (None,NormalizedScaleReceipt('f'*64,'f'*64,'0.05',True),NormalizedScaleReceipt(lease.stroke_digest,'f'*64,'0.05',False)):
        lease,s,q=source(p.protocol);adapter=SpecialistOperatorAdapter(p,a,lambda _:pytest.fail('scale before credentials'),fixture_transport=Wire())
        with pytest.raises(OperatorReaderRefused):adapter.read(lease,lambda:(WHO,*SCOPE,s,q),lambda:False,scale_receipt=scale)
    assert a.state is None
    with pytest.raises(OperatorReaderRefused):encode_specialist_request('mathpix-image-v1',{'src':'https://arbitrary.example/image.png','formats':['text','latex_styled'],'metadata':{'improve_mathpix':False}},'synthetic-app','synthetic-key')
    for invalid in ({'strokes':{'x':[[0,12]],'y':[[0]]}},{'strokes':{'x':[[0]],'y':[[99999]]}},{'strokes':{'x':[[0]],'y':[[0]],'t':[[1]]}}):
        with pytest.raises(OperatorReaderRefused):encode_specialist_request('mathpix-strokes-v1',{'strokes':invalid,'formats':['text','latex_styled'],'metadata':{'improve_mathpix':False}},'synthetic-app','synthetic-key')
    raw=PinnedSpecialistTransport(p,resolver=Wire())
    with pytest.raises(OperatorReaderRefused):raw.post({},'synthetic-app','synthetic-key',lambda:True,lambda:False)


def test_disabled_live_eval_has_no_provider_or_configuration(capsys):
    from app.assistance.operator_reader_eval import main
    assert main(['--live'])==2 and 'REFUSED' in capsys.readouterr().out
    assert main(['--synthetic-plan'])==0 and 'No test executed' in capsys.readouterr().out
