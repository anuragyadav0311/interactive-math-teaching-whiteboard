"""Explicit offline P12 native protocol evaluation. NO live sender.

Run from backend: python -m tests._evaluate_native_interpreter --synthetic
(or python tests/_evaluate_native_interpreter.py --synthetic). A real model
comparison needs a separately authorized endpoint, frozen input set, terms,
immutable model, actual cap and preflight policy; no key is accepted here.
"""
from __future__ import annotations
import argparse,hashlib,json,math,statistics,sys,time
from pathlib import Path
from fractions import Fraction
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
ROOT=Path(__file__).resolve().parents[2]/'docs/audits/m9-native-interpreter-holdout'


def configure_synthetic():
    # Called only after explicit --synthetic; do not load a real application
    # environment or open a DB. Imports share static contract types.
    import os,secrets
    os.environ['APP_ENV']='development'
    os.environ['DATABASE_URL']='sqlite://'
    os.environ['JWT_SECRET_KEY']=secrets.token_urlsafe(48)  # ephemeral test only
    global sem,NativeReadingGateway,NativeReaderBinding,GatewayRejected,PRICE,prepare_exact,check,build_plot
    from app.assistance import semantic_protocol as sem
    from app.assistance.native_question_gateway import NativeReadingGateway,NativeReaderBinding,GatewayRejected
    from app.assistance.provider_accounting import MeteredPrice
    from app.assistance.exact import prepare_exact
    from app.assistance.checker import check
    from app.assistance.plot import build_plot
    PRICE=MeteredPrice.model_validate(dict(contract='inkplot-metering-v1',currency='XTS',price_version='synthetic-fixture-v1',max_input=3000,max_output=512,max_image=0,input_rate=2,output_rate=3,image_rate=0,operator_metering_approved=True))


def maybe_load():
    freeze=json.loads((ROOT/'freeze.json').read_text())
    for name,digest in freeze['sha256'].items():
        if hashlib.sha256((ROOT/name).read_bytes()).hexdigest()!=digest:raise RuntimeError('Frozen input/reference mismatch.')
    return freeze,json.loads((ROOT/'inputs.json').read_text()),{i['id']:i for i in json.loads((ROOT/'synthetic-native-responses.json').read_text())}

class Wire:
    def __init__(self,binding,fake):self.binding=binding;self.fake=fake;self.calls=[]
    def count_input(self,protocol,body):
        self.calls.append('count');assert body['model']==self.binding.served_model
        value={'object':'response.input_tokens','input_tokens':155} if protocol.startswith('openai') else {'count':155,'tokens':list(range(155)),'max_model_len':8192}
        return json.dumps(value).encode()
    def complete(self,protocol,body):
        self.calls.append('complete');assert body['model']==self.binding.served_model
        mode=self.fake['mode'];proposal=json.dumps(self.fake['proposal']) if mode!='malformed' else '{"malformed":'
        if protocol.startswith('openai'):
            value={'object':'response','model':self.binding.served_model,'status':'incomplete' if mode=='partial' else 'completed','output':[{'type':'message','role':'assistant','status':'completed','content':[{'type':'refusal','refusal':'Synthetic refusal'} if mode=='refusal' else {'type':'output_text','text':proposal,'annotations':[]}]}],'usage':{'input_tokens':155,'output_tokens':70,'total_tokens':225}}
        else:
            value={'object':'chat.completion','model':self.binding.served_model,'choices':[{'index':0,'finish_reason':'length' if mode=='partial' else 'stop','message':{'role':'assistant','content':proposal,'refusal':'Synthetic refusal' if mode=='refusal' else None}}],'usage':{'prompt_tokens':155,'completion_tokens':70,'total_tokens':225}}
        return json.dumps(value).encode()

def exact_domain(p):
    d=p['domain'];v=p['variable']
    if d in ('reals','unspecified'):return {'kind':d}
    if d=='interval':return {'kind':d,'variable':v,'lower':p['lower'],'upper':p['upper'],'lower_closed':p['include_lower'],'upper_closed':p['include_upper']}
    return {'kind':'halfline','variable':v,'bound':p['lower'] if d=='above' else p['upper'],'side':'lower' if d=='above' else 'upper','closed':p['include_lower'] if d=='above' else p['include_upper']}

def run_exact(p):
    problem=prepare_exact(p['formula'],operation=p['goal'],variables=(p['variable'],) if p['variable'] else (),domain=exact_domain(p),evaluation_point={'variable':p['variable'],'value':p['point']} if p['point'] else None)
    result=None if p['goal']=='create_graph' else check(problem)
    plot=build_plot(problem,checked=result) if p['goal'] in ('create_graph','solve_and_graph') else None
    return result,plot

def score_math(result,plot,reference):
    kind=reference['kind'];claims=[] if result is None else result.get('claims',[])
    if kind!='graph' and (not result or result.get('status')!='checked' or not result.get('checks')):return False
    if kind in ('roots','roots_graph'):
        actual=[Fraction(r['value']) for claim in claims if claim['kind']=='exact_set' for r in claim['roots']]
        if sorted(actual)!=sorted(map(Fraction,reference['roots'])):return False
        if kind=='roots_graph':
            if not plot or plot.get('status')!='plotted':return False
            roots=[m['x'] for m in plot['plot']['markers'] if m['meaning']=='root']
            if len(roots)!=len(actual) or any(not any(abs(x-float(y))<1e-8 for x in roots) for y in actual):return False
    elif kind=='graph':
        if not plot or plot.get('status')!='plotted' or plot['plot']['orientation']!='y=f(x)':return False
        p=plot['plot'];domain=p['domain'];lo,hi=reference['domain']
        if domain['min']!=lo or domain['max']!=hi or not p['points']:return False
        for point in p['points']:
            expected=0.
            for c in reference['coefficients']:expected=expected*point['x']+c
            if not math.isclose(point['y'],expected,rel_tol=1e-9,abs_tol=1e-9):return False
    elif kind=='relation':
        c=next((c for c in claims if c['kind']=='exact_relation'),None)
        if not c or c['relation'].replace(' ','')!=reference['relation'].replace(' ','') or c['exclusions']!=reference.get('exclusions',[]):return False
    elif kind=='critical':
        actual=[{k:c[k] for k in ('x','y','classification')} for c in claims if c['kind']=='critical_point']
        if actual!=reference['points']:return False
        if not actual and not any(c['kind']=='exact_set' and c['set_kind']=='empty' for c in claims):return False
    elif kind=='value':
        if not any(c['kind']=='exact_value' and Fraction(c['value'])==Fraction(reference['value']) for c in claims):return False
    else:return False
    return True

def run():
    configure_synthetic()
    freeze,inputs,fakes=maybe_load();outputs=[]
    # Do not open the reference until all candidate extractions/checks return.
    for protocol in ('openai-responses-v1','vllm-chat-v1'):
        rev='fixture-reader-2026-03-17' if protocol.startswith('openai') else 'd'*40
        binding=NativeReaderBinding(protocol,'synthetic-fixture-reader',rev,rev if protocol.startswith('openai') else 'fixture-'+rev)
        for index,case in enumerate(inputs,1):
            start=time.perf_counter();text=case['text'];fake=fakes[case['id']];wire=Wire(binding,fake);result=plot=None;proposal=None;failure=None
            if sem.is_explicit_math(text):failure='explicit_manual'
            elif fake['mode']=='no_provider':failure='not_connected'
            else:
                gateway=NativeReadingGateway(binding,PRICE,wire)
                body={'schema_version':1,'model_id':binding.model_id,'revision':binding.revision,'source':'word_problem','text':text,'task':'extract_single_math_problem_no_solve','accounting':{'contract':PRICE.contract,'dispatch_id':f'{index:032x}','price_version':PRICE.price_version,'currency':PRICE.currency,'max_input_units':PRICE.max_input,'max_output_units':PRICE.max_output,'max_image_units':0,'maximum_micros':PRICE.max_cost}}
                try:
                    data=gateway.interpret(body,lambda:True,lambda:False);proposal=data['proposal']
                    if proposal['disposition']=='proposed':result,plot=run_exact(proposal)
                except GatewayRejected:failure='gateway_refused'
                except Exception:failure='exact_unsupported'
            outputs.append({'id':case['id'],'protocol':protocol,'proposal':proposal,'result':result,'plot':plot,'failure':failure,'wire_calls':len(wire.calls),'milliseconds':round((time.perf_counter()-start)*1000,3)})
    keys={i['id']:i for i in json.loads((ROOT/'sealed-reference.json').read_text())};assert len(keys)==len(inputs)==freeze['count']
    reports=[];rows=[]
    for protocol in ('openai-responses-v1','vllm-chat-v1'):
        group=[o for o in outputs if o['protocol']==protocol];accepted=correct=abstained=incorrect=checked=0
        for o in group:
            ref=keys[o['id']];p=o['proposal'];is_read=bool(p and p['disposition']=='proposed')
            if is_read:accepted+=1
            if ref['reading'] is not None:
                read_ok=is_read and all(p[k]==v for k,v in ref['reading'].items()); correct+=int(read_ok)
                math_ok=read_ok and score_math(o['result'],o['plot'],ref['reference']);checked+=int(math_ok);okay=math_ok
                if is_read and not read_ok:incorrect+=1
            else:
                okay=not is_read and o['result'] is None and o['plot'] is None
                if ref['reference']['kind']=='manual_no_transfer' or o['failure']=='not_connected':okay=okay and o['wire_calls']==0
                abstained+=int(okay)
                if is_read:incorrect+=1
            rows.append({'id':o['id'],'protocol':protocol,'pass':bool(okay),'disposition':p['disposition'] if p else o['failure'],'actual_math_status':o['result'].get('status') if o['result'] else None,'graph_status':o['plot'].get('status') if o['plot'] else None,'wire_calls':o['wire_calls'],'milliseconds':o['milliseconds']})
        times=sorted(o['milliseconds'] for o in group)
        reports.append({'protocol':protocol,'cases':len(group),'supported':freeze['supported'],'accepted':accepted,'correct_reading':correct,'checked_end_to_end':checked,'safe_controls':abstained,'incorrect_accepted':incorrect,'all_controls':freeze['control'],'local_fixture_p50_ms':round(statistics.median(times),3),'local_fixture_p95_ms':times[math.ceil(.95*len(times))-1],'actual_provider_spend':0,'real_provider_cost_per_usable_result':None,'human_correction_time':None})
    return {'mode':'deterministic synthetic native wire and actual checked computation; not model performance','live_requests':0,'freeze_sha256':hashlib.sha256((ROOT/'freeze.json').read_bytes()).hexdigest(),'reports':reports,'rows':rows,'passed':sum(r['pass'] for r in rows),'total':len(rows)}

def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--synthetic',action='store_true');p.add_argument('--live',action='store_true',help='Not authorized in this engineering build; never sends.')
    args=p.parse_args(argv)
    if not args.synthetic or args.live:
        print('REFUSED: no live evaluator/approved provider, immutable input scope, destination or spend cap; nothing sent.',file=sys.stderr);return 2
    result=run();print(json.dumps(result,indent=2,sort_keys=True));return 0 if result['passed']==result['total'] else 1
if __name__=='__main__':raise SystemExit(main())
