"""M9 P03 synthetic specialist reply and one-shot source regression.

No connector, provider, network request, or real handwriting.
"""
import base64
import hashlib
import json
from pathlib import Path
from unittest.mock import patch
from copy import deepcopy
import pytest

from app.assistance.access import AccessIdentity
from app.assistance.handwriting_gateway import (
    HandwritingLease, HandwritingRejected, accept_specialist_reply,
    prepare_mathpix_crop, prepare_specialist_strokes, selection_receipt,
)
from test_handwriting_gateway import selected, refs, png

WHO = AccessIdentity('owner', 'room', 7)
SCOPE = ('a'*64, 'b'*32, 'c'*32)
VERSION = 'synthetic-R9-P03-frozen'


def opened(protocol='mathpix-strokes-v1'):
    if protocol == 'mathpix-image-v1':
        source = png(); chosen = None
        lease = HandwritingLease.crop(WHO, *SCOPE, VERSION, source, hashlib.sha256(base64.b64decode(source)).hexdigest(), True, now=100)
        payload = prepare_mathpix_crop(lease, WHO, *SCOPE, source, now=101)
        assert payload['metadata'] == {'improve_mathpix': False}
    else:
        source = selected(); chosen = refs(source)
        lease = HandwritingLease.strokes(WHO, *SCOPE, protocol, VERSION, source, chosen, selection_receipt(source, chosen), True, now=100)
        payload = prepare_specialist_strokes(lease, WHO, *SCOPE, source, chosen, now=101, scale_mm=.05 if protocol.startswith('myscript') else None)
        assert len(payload['strokes']) > 0
    return lease, source, chosen


def vendor(latex, **extra):
    return json.dumps(dict(version=VERSION, latex_styled=latex, text=r'\('+latex+r'\)', confidence=.99, confidence_rate=.99, **extra)).encode()


@pytest.mark.parametrize('protocol', ['mathpix-strokes-v1', 'mathpix-image-v1'])
@pytest.mark.parametrize('raw,expected', [(r'\pi x','pi*x'),(r'x_{1}y','x_1*y'),(r'\pi*x_{1}','pi*x_1'),(r'\frac{x_{1}-2}{\sqrt{y+3}}','((x_1-2)/(sqrt(y+3)))'),(r'\frac{x}{2}^{2}','((x)/(2))^(2)'),(r'x^{-2}','x^(-2)'),(r'x^{2^3}','x^(2^(3))'),(r'3 x^{2}','3*x^(2)'),(r'x\sqrt{y}','x*sqrt(y)'),(r'3\pi','3*pi')])
def test_agreeing_exact_vendor_structures(protocol,raw,expected):
    lease, source, chosen = opened(protocol)
    original = deepcopy(source)
    result = accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,vendor(raw),now=102)
    assert result['disposition']=='review_required' and result['notation']==expected
    for span in result['uncertain']:
        assert expected[span['start']:span['end']] in span['alternatives']
    assert source==original
    with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,vendor(raw),now=103)


@pytest.mark.parametrize('raw',[r'\pi 2',r'x_{1}2',r'x^2^3',r'2\frac{1}{3}',r'x^{2}3',r'x^{2}{3}',r'\sqrt{4}2',r'\sqrt{4}{2}',r'\sqrt{x+}',r'\frac{}{2}',r'x+',r'\sqrt{}',r'x**2',r'x=2\text{cm}',r'\cancel{x}+2',r'\sqrt[3]{x}',r'\frac{x}{',r'\left(x+1\right]',r'x=2\;y=3','x\ny','2 metres','(x+2',r'\frac{x=1}{2}'])
def test_unsafe_structure_requires_manual_not_inferred(raw):
    lease, source, chosen = opened()
    result=accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,vendor(raw),now=102)
    assert result['disposition']=='manual_required' and result['notation']==''


@pytest.mark.parametrize('extra',[{'coverage':.5},{'clipped':True},{'partial':True},{'crossed_out':True},{'line_count':2},{'alternatives':['x=3']}])
def test_unknown_or_partial_native_coverage_is_not_a_full_reading(extra):
    lease,source,chosen=opened('mathpix-image-v1')
    result=accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,vendor(r'\sqrt{4}',**extra),now=102)
    assert result['disposition']=='manual_required' and result['notation']==''


@pytest.mark.parametrize('text',['pix','pi2','x^2^3','2 1/3','sqrt(4)2','x=2 metres','x+','x2','x=2\ny=3','x=2 or y=3','sqrt(4'])
def test_plain_fallback_is_not_looser_math_parser(text):
    lease,source,chosen=opened()
    reply=json.dumps(dict(version=VERSION,text=text,confidence=.99,confidence_rate=.99)).encode()
    result=accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,reply,now=102)
    assert result['disposition']=='manual_required' and result['notation']==''


def test_source_change_before_dispatch_retires_lease_even_if_restored():
    original=selected();chosen=refs(original)
    lease=HandwritingLease.strokes(WHO,*SCOPE,'mathpix-strokes-v1',VERSION,original,chosen,selection_receipt(original,chosen),True,now=100)
    changed=deepcopy(original);changed[0]['angle']=.5;changed[1]['points'][0][0]=1
    with pytest.raises(HandwritingRejected):prepare_specialist_strokes(lease,WHO,*SCOPE,changed,chosen,now=101)
    with pytest.raises(HandwritingRejected):prepare_specialist_strokes(lease,WHO,*SCOPE,original,chosen,now=102)


def test_source_expiry_and_revoked_generation_never_revive():
    for now,actor in [(401,WHO),(102,AccessIdentity(WHO.user_id,WHO.room_id,8))]:
        original=selected();chosen=refs(original)
        lease=HandwritingLease.strokes(WHO,*SCOPE,'mathpix-strokes-v1',VERSION,original,chosen,selection_receipt(original,chosen),True,now=100)
        with pytest.raises(HandwritingRejected):prepare_specialist_strokes(lease,actor,*SCOPE,original,chosen,now=now)
        with pytest.raises(HandwritingRejected):prepare_specialist_strokes(lease,WHO,*SCOPE,original,chosen,now=103)


@pytest.mark.parametrize('raw,expected', [(br'\pi x','pi*x'),(br'x_{1}y','x_1*y'),(br'\frac{x}{2}^{2}','((x)/(2))^(2)'),(br'x^{-2}','x^(-2)'),(br'x^2^3',''),(br'2\frac{1}{3}',''),(br'\sqrt{4}2','')])
def test_myscript_raw_codec_same_boundaries_and_bound_revision(raw,expected):
    lease,source,chosen=opened('myscript-strokes-v1')
    result=accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,raw,now=102,response_version=VERSION)
    assert result['notation']==expected and result['disposition']==('review_required' if expected else 'manual_required')
    for pin in [None,'other-version']:
        lease,source,chosen=opened('myscript-strokes-v1')
        result=accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,raw,now=102,response_version=pin)
        assert result['disposition']=='manual_required' and result['notation']==''


def test_different_native_readings_and_cancel_or_crop_change_are_never_reusable():
    lease,source,chosen=opened()
    reply=json.loads(vendor(r'\pi*x'));reply['text']=r'\(\pi*y\)'
    result=accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,json.dumps(reply).encode(),now=102)
    assert result['disposition']=='manual_required' and result['notation']==''
    for cancel in [True,False]:
        lease,source,chosen=opened('mathpix-image-v1')
        if cancel:lease.cancel()
        with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,WHO,*SCOPE,source if cancel else png(width=2),chosen,vendor('x=2'),now=102)
        with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,vendor('x=2'),now=103)
    lease,source,chosen=opened()
    with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,WHO,'d'*64,*SCOPE[1:],source,chosen,vendor('x=2'),now=102)
    with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,vendor('x=2'),now=103)
    lease,source,chosen=opened()
    result=accept_specialist_reply(lease,WHO,*SCOPE,source,chosen,vendor(r'x_{1}+y=0'),now=102)
    assert result['notation']=='x_1+y=0' and [(result['notation'][u['start']:u['end']],u['alternatives']) for u in result['uncertain']]==[('1',['1','l']),('y',['y','Y']),('0',['0','O'])]


def test_generic_hosted_and_server_local_codecs_match_frozen_plain_corpus():
    from app.assistance.visual_notation import valid_plain_visual_notation
    from app.assistance import hosted_visual as hosted, same_host_visual as same
    from test_hosted_visual import CONFIG
    from test_same_host_visual import config
    root=Path(__file__).resolve().parents[2]
    assert (root/'local-companion/visual_notation.py').read_bytes()==(root/'backend/app/assistance/visual_notation.py').read_bytes()
    rows=json.loads((Path(__file__).parent/'fixtures/visual-notation-v1.json').read_text())
    identity=hosted.parse_config(json.dumps(CONFIG)).profiles[0].declaration.identity
    t=same.SameHostOllamaTransport();p=config().profiles[0]
    def call(path,body=None,**kw):
        if path=='/api/tags':return {'models':[{'name':p.model_name,'digest':p.manifest_digest,'size':100}]}
        if path=='/api/show':return {'capabilities':['vision']}
        if path=='/api/ps':return {'models':[]}
        if path=='/api/chat':return {'model':p.model_name,'done':True,'message':{'role':'assistant','content':json.dumps({'disposition':'review_required','notation':notation})}}
        raise AssertionError('No actual runtime or network permitted.')
    for notation,expected in rows:
        assert valid_plain_visual_notation(notation)==expected,notation
        reply={'schema_version':1,'model_id':identity.model_id,'revision':identity.revision,'disposition':'review_required','notation':notation}
        try:actual=hosted.decode_proposal(reply,identity)['disposition']=='review_required'
        except hosted.HostedVisualError:actual=False
        assert actual==expected,notation
        with patch.object(t,'call',side_effect=call),patch.object(same,'available_memory',return_value=2_000_000_000):
            actual=t.recognize(p,3_000_000_000,'ink',png(),lambda:True,lambda:False)
        assert (actual['disposition']=='review_required')==expected,notation
