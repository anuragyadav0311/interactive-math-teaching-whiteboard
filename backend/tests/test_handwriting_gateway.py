"""P13 specialist protocol/lease only; never a real OCR result or call."""
import base64,hashlib,json,math
from copy import deepcopy
import pytest
from app.assistance.handwriting_gateway import (normalize_strokes,packet_digest,selection_receipt,HandwritingLease,HandwritingRejected,prepare_specialist_strokes,prepare_mathpix_crop,accept_specialist_reply,normalize_ocr_latex)
from app.assistance.access import AccessIdentity
from test_assistance_s10 import stroke as ink,refs
from test_hosted_visual import png


def selected():
    a=ink(id='ink-a',x=100,y=100,width=20,height=10,angle=0,points=[[0,0,999],[20,10,123]],pressures=[.5,.5],groupIds=[])
    b=ink(id='ink-b',x=110,y=110,width=0,height=0,angle=0,points=[[0,0,500]],pressures=[.5],groupIds=[])
    return [a,b]

@pytest.mark.parametrize('protocol',['mathpix-strokes-v1','myscript-strokes-v1'])
def test_exact_selected_stroke_lease_no_guess_timing_and_native_payload(protocol):
    rows=selected();packet=normalize_strokes(rows);expected={'schema_version':1,'coordinate_space':'aspect-fit-1024','order':'scene_order','strokes':[[[0,0],[1024,512]],[[512,512]]]}
    assert packet==expected and packet_digest(packet)==hashlib.sha256(json.dumps(expected,separators=(',',':')).encode()).hexdigest()
    assert packet_digest(packet)=='b0f0c59f309ecfb79b7e98e44e3367227928f7618d89bcb0d3684551c7ff1b85'
    chosen=refs(rows);receipt=selection_receipt(rows,chosen);who=AccessIdentity('owner','room',2)
    lease=HandwritingLease.strokes(who,'a'*64,'b'*32,'c'*32,protocol,'synthetic-revision',rows,chosen,receipt,True,now=100)
    native=prepare_specialist_strokes(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,now=101,scale_mm=.05 if protocol.startswith('myscript') else None)
    if protocol.startswith('mathpix'):
        assert native['strokes']['strokes']=={'x':[[0,1024],[512]],'y':[[0,512],[512]]} and native['metadata']=={'improve_mathpix':False}
        reply=json.dumps({'version':'synthetic-revision','latex_styled':r'\frac{x_1}{2}=3','text':r'\(\frac{x_1}{2}=3\)','confidence':.98,'confidence_rate':.99}).encode()
    else:
        assert native['strokes']==[{'x':[0,1024],'y':[0,512]},{'x':[512],'y':[512]}] and native['scaleX']==native['scaleY']==.05
        reply=br'\frac{x_1}{2}=3'
    assert not any(k in json.dumps(native) for k in ['ink-a','ink-b','owner','room','pressure','timestamp','999'])
    result=accept_specialist_reply(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,reply,now=102,response_version='synthetic-revision' if protocol.startswith('myscript') else None)
    assert result['disposition']=='review_required' and result['notation']=='((x_1)/(2))=3'
    with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,reply,now=103)
    assert rows==selected()


def test_wrong_scope_stale_source_mixed_group_and_no_confirmation_refuse():
    rows=selected();chosen=refs(rows);receipt=selection_receipt(rows,chosen);who=AccessIdentity('owner','room',2)
    with pytest.raises(HandwritingRejected):HandwritingLease.strokes(who,'a'*64,'b'*32,'c'*32,'mathpix-strokes-v1','synthetic-revision',rows,chosen,receipt,False,now=100)
    for authority,tab,request,revision,scene,source,now in [(AccessIdentity('other','room',2),'a'*64,'b'*32,'c'*32,rows,chosen,101),(AccessIdentity('owner','other',2),'a'*64,'b'*32,'c'*32,rows,chosen,101),(AccessIdentity('owner','room',3),'a'*64,'b'*32,'c'*32,rows,chosen,101),(who,'d'*64,'b'*32,'c'*32,rows,chosen,101),(who,'a'*64,'d'*32,'c'*32,rows,chosen,101),(who,'a'*64,'b'*32,'d'*32,rows,chosen,101),(who,'a'*64,'b'*32,'c'*32,rows[:1],chosen,101),(who,'a'*64,'b'*32,'c'*32,rows,chosen,401)]:
        lease=HandwritingLease.strokes(who,'a'*64,'b'*32,'c'*32,'mathpix-strokes-v1','synthetic-revision',rows,chosen,receipt,True,now=100)
        with pytest.raises(HandwritingRejected):prepare_specialist_strokes(lease,authority,tab,request,revision,scene,source,now=now)
    changed=deepcopy(rows);changed[0]['points'][1][0]=19
    lease=HandwritingLease.strokes(who,'a'*64,'b'*32,'c'*32,'mathpix-strokes-v1','synthetic-revision',rows,chosen,receipt,True,now=100)
    with pytest.raises(HandwritingRejected):prepare_specialist_strokes(lease,who,'a'*64,'b'*32,'c'*32,changed,chosen,now=101)
    with pytest.raises(HandwritingRejected):prepare_specialist_strokes(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,now=101)
    lease=HandwritingLease.strokes(who,'a'*64,'b'*32,'c'*32,'mathpix-strokes-v1','synthetic-revision',rows,chosen,receipt,True,now=100)
    prepare_specialist_strokes(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,now=101)
    with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,who,'a'*64,'b'*32,'c'*32,changed,chosen,b'{}',now=102)
    with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,b'{}',now=103)
    grouped=deepcopy(rows);grouped[0]['groupIds']=['g'];grouped[1]['groupIds']=['g']
    with pytest.raises(HandwritingRejected):selection_receipt(grouped,refs(grouped[:1]))
    blank=deepcopy(rows);blank[0]['points']=[[0,0],[0,0]];blank[1]['x']=100;blank[1]['y']=100
    with pytest.raises(HandwritingRejected):normalize_strokes(blank)


def test_crop_mathpix_receipt_exact_bytes_privacy_and_safe_uncertainty():
    encoded=png();who=AccessIdentity('owner','room',1);digest=hashlib.sha256(base64.b64decode(encoded)).hexdigest()
    lease=HandwritingLease.crop(who,'a'*64,'b'*32,'c'*32,'synthetic-revision',encoded,digest,True,now=10)
    native=prepare_mathpix_crop(lease,who,'a'*64,'b'*32,'c'*32,encoded,now=11)
    assert native['src']=='data:image/png;base64,'+encoded and native['metadata']=={'improve_mathpix':False}
    reply=json.dumps({'version':'synthetic-revision','latex_styled':r'y^{2}\leq 10','text':r'\(y^{2}\leq 10\)','confidence':.95,'confidence_rate':.96}).encode()
    r=accept_specialist_reply(lease,who,'a'*64,'b'*32,'c'*32,encoded,None,reply,now=12)
    assert r['notation']=='y^(2)<=10' and r['uncertain'] and any('inequality' in q.lower() for q in r['clarification'])
    assert 'owner' not in json.dumps(native)

@pytest.mark.parametrize('raw,expected',[(r'\frac{x_{1}-2}{\sqrt{y+3}}','((x_1-2)/(sqrt(y+3)))'),(r'x^{-2}','x^(-2)'),(r'\left(x+1\right)^{2}','(x+1)^(2)'),(r'y^{2}\leq 10','y^(2)<=10'),(r'\sqrt{x^{2}+1}','sqrt(x^(2)+1)'),('0.50*x+2','0.50*x+2')])
def test_literal_math_structures_preserved(raw,expected):assert normalize_ocr_latex(raw)==expected

@pytest.mark.parametrize('raw',[r'\begin{array}x=1\\y=2\end{array}',r'\cancel{x}+2',r'\href{https://bad}{x}',r'\sqrt[3]{x}',r'\text{metres}',r'x=2=3','1,2','x\ny',r'\frac{x}{',r'\unknown{x}',r'\left(x+1\right]',r'<script>'])
def test_unsupported_or_ambiguous_markup_is_never_evaluated(raw):
    with pytest.raises(HandwritingRejected):normalize_ocr_latex(raw)

@pytest.mark.parametrize('raw',['1 2','0 .5',r'x_12',r'x^12'])
def test_never_merge_adjacent_numerals_or_unbraced_script_extent(raw):
    with pytest.raises(HandwritingRejected):normalize_ocr_latex(raw)


def test_space_between_distinct_symbols_preserved_and_unsupported_reply_manual():
    assert normalize_ocr_latex('3 x^{2}')=='3*x^(2)'
    rows=selected();chosen=refs(rows);receipt=selection_receipt(rows,chosen);who=AccessIdentity('owner','room',2)
    lease=HandwritingLease.strokes(who,'a'*64,'b'*32,'c'*32,'mathpix-strokes-v1','synthetic-revision',rows,chosen,receipt,True,now=100)
    prepare_specialist_strokes(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,now=101)
    reply=json.dumps({'version':'synthetic-revision','latex_styled':r'\cancel{x}+2','text':r'\(\cancel{x}+2\)','confidence':.99,'confidence_rate':.99}).encode()
    result=accept_specialist_reply(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,reply,now=102)
    assert result['disposition']=='manual_required' and result['notation']==''


def test_fraction_exponent_binds_whole_fraction_and_adjacent_functions_keep_boundary():
    assert normalize_ocr_latex(r'\frac{x}{2}^{2}')=='((x)/(2))^(2)'
    assert normalize_ocr_latex(r'x\sqrt{y}')=='x*sqrt(y)'
    assert normalize_ocr_latex(r'3\pi')=='3*pi'
    with pytest.raises(HandwritingRejected):normalize_ocr_latex(r'^{2}')


@pytest.mark.parametrize('kind',['blank','low','multi','crossed','unknown_model','diagram','units','clean_text'])
def test_synthetic_specialist_uncertain_controls_not_claimed_as_ocr(kind):
    rows=selected();chosen=refs(rows);receipt=selection_receipt(rows,chosen);who=AccessIdentity('owner','room',2)
    lease=HandwritingLease.strokes(who,'a'*64,'b'*32,'c'*32,'mathpix-strokes-v1','synthetic-revision',rows,chosen,receipt,True,now=100)
    prepare_specialist_strokes(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,now=101)
    reply={'version':'synthetic-revision','latex_styled':'x=2','text':r'\(x=2\)','confidence':.99,'confidence_rate':.99}
    if kind=='blank':reply.update(text='',latex_styled='')
    elif kind=='low':reply.update(confidence=.3)
    elif kind=='multi':reply.update(text=r'\(x=2\) and \(y=3\)')
    elif kind=='crossed':reply.update(latex_styled=r'\cancel{x}=2',text=r'\(\cancel{x}=2\)')
    elif kind=='unknown_model':reply.update(version='unknown')
    elif kind=='diagram':reply.update(text='<svg>diagram</svg>');reply.pop('latex_styled')
    elif kind=='units':reply.update(text=r'\(x=2\text{ m}\)',latex_styled=r'x=2\text{ m}')
    else:reply.update(text='Find the area of the rectangle.');reply.pop('latex_styled')
    result=accept_specialist_reply(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,json.dumps(reply).encode(),now=102)
    if kind=='clean_text':assert result['disposition']=='review_required' and result['notation']==reply['text']
    else:assert result['disposition']=='manual_required' and result['notation']==''


def test_explicit_cancel_before_or_after_dispatched_and_no_fabricated_timing_gaps():
    rows=selected();chosen=refs(rows);receipt=selection_receipt(rows,chosen);who=AccessIdentity('owner','room',2)
    altered=deepcopy(rows);altered[0]['points'][0][2]=5;altered[0]['updated']+=30000
    assert normalize_strokes(altered)==normalize_strokes(rows)
    assert selection_receipt(altered,refs(altered))['source_digest']!=receipt['source_digest']
    for start in (False,True):
        lease=HandwritingLease.strokes(who,'a'*64,'b'*32,'c'*32,'mathpix-strokes-v1','synthetic-revision',rows,chosen,receipt,True,now=100)
        if start:prepare_specialist_strokes(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,now=101)
        lease.cancel()
        with pytest.raises(HandwritingRejected):prepare_specialist_strokes(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,now=102)
        with pytest.raises(HandwritingRejected):accept_specialist_reply(lease,who,'a'*64,'b'*32,'c'*32,rows,chosen,b'{}',now=102)
