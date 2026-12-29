#!/usr/bin/env python3
"""Synthetic, offline M9 P09 complete PracticeStore job matrix.

Default is the actual topic-only curriculum path using the pinned corpus.
Observe candidate calls without modification; execute the real production
SymbolicExecutor and native isolated worker, including bounded retries.
The synthetic authorization callback is not a substitute for actual DB/API
authorization tests. Nothing contacts a provider or opens a classroom.
"""
from __future__ import annotations
import argparse
import asyncio
from collections import Counter
import hashlib
import json
import os
import re
import secrets
from pathlib import Path
import subprocess
import sys
import time
from uuid import uuid4

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
# Explicit local-only test context. Do not read ambient app settings or keys.
os.environ['INKPLOT_SKIP_LOCAL_ENV']='1'
os.environ['DATABASE_URL']='sqlite:///:memory:'
os.environ['JWT_SECRET_KEY']=secrets.token_urlsafe(48) # disposable unused process-only configuration
for flag in ('CORE','EXACT','CHECKED','PRACTICE'):os.environ['ASSISTANCE_'+flag]='1'
for flag in ('HOSTED','HOSTED_VISUAL','IMAGE','INK','LOCAL_COMPANION','SAME_HOST_OLLAMA','WORD_PROBLEM'):os.environ['ASSISTANCE_'+flag]='0'
from app.assistance import practice_jobs as pj
from app.assistance.access import AccessIdentity
from app.assistance.executor import SymbolicExecutor
from app.assistance.practice import FAMILIES,TIERS,candidate,eligible,fingerprint
from app.assistance.practice_curriculum import load_index,REVISION as CURRICULUM
from app.assistance.practice_corpus import REVISION as CORPUS
from app.assistance.state import PrivateScope

SEEDS=(0,16,29,99,4294967295)

def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def identity():
    paths=[ROOT/'backend/app/assistance'/n for n in ('practice.py','practice_jobs.py','practice_corpus.py','practice_curriculum.py','practice_sections.json','practice_curriculum.json','executor.py','worker.py','isolation.py')]
    return {str(p.relative_to(ROOT)):sha(p) for p in paths}

def raw_repeat_cases():
    repeat=[]
    for family in FAMILIES:
        for tier in TIERS:
            for seed in SEEDS:
                seen=set()
                repeats=0
                for index in range(10):
                    sig=fingerprint(candidate(family,tier,seed,index,0,0))
                    if len(sig)!=len(set(sig)) or set(sig)&seen:repeats+=1
                    seen.update(sig)
                if repeats:repeat.append((family,tier,seed,repeats))
    return repeat

def cases(mode):
    if mode=='curriculum':
        return [(family,tier,count,seed) for family in FAMILIES for tier in TIERS for count in (5,10) for seed in SEEDS]
    return [(family,tier,count,seed) for family,tier,seed,_ in raw_repeat_cases() for count in (5,10)]

def check_complete(job,snapshot,count,tier,family):
    assert snapshot['requested_count']==count and len(snapshot['items'])==count
    assert snapshot['tier']==tier and snapshot['status'] in ('ready','partial')
    assert len({item['item_id'] for item in snapshot['items']})==count
    used=set(); verified=0
    for index,(item,wire) in enumerate(zip(job.items,snapshot['items'])):
        assert item.index==wire['index']==index and item.family==wire['family']==family and item.revision==wire['revision']==1
        assert wire['locked'] is False
        if wire['status']=='verified':
            verified+=1
            assert item.candidate is not None and eligible(item.candidate,family,tier)
            sig=fingerprint(item.candidate)
            assert sig==item.signature and len(sig)==len(set(sig)) and not set(sig)&used
            assert wire['problem'] is not None and wire['keys'] and wire['reason'] is None
            assert len(wire['keys'])==(len(item.candidate.expressions) or 1)
            used.update(sig)
        else:
            assert wire['status']=='unverified' and wire['keys']==[] and wire['reason']
            assert wire['problem'] is None
    assert snapshot['verified_count']==verified
    assert (snapshot['status']=='ready')==(verified==count)
    assert (snapshot['reason'] is None)==(verified==count)
    return verified

async def one(executor,mode,family,tier,count,seed):
    store=pj.PracticeStore(); attempts=[];authorization_checks=0; start=time.monotonic()
    original_regular=pj.candidate; original_corpus=pj.corpus_candidate
    def observed_regular(f,t,s,i,r,a):
        value=original_regular(f,t,s,i,r,a);attempts.append((i,a,value));return value
    def observed_corpus(section,t,s,i,r,a):
        value=original_corpus(section,t,s,i,r,a);attempts.append((i,a,value));return value
    pj.candidate=observed_regular;pj.corpus_candidate=observed_corpus
    async def authorize():
        nonlocal authorization_checks
        authorization_checks+=1
        return True
    scope=PrivateScope.from_access(AccessIdentity('synthetic-matrix-owner','synthetic-matrix-room',1),'a'*64)
    selection=next(s for s in load_index().values() if s.family==family and s.tier==tier) if mode=='curriculum' else None
    raw={'schema_version':1,'kind':'start','request_id':uuid4().hex,'tab_scope':'a'*64,'count':count,'tier':tier,'families':[family],'seed':seed,'examples':[],'confirmed':True}
    if selection:raw['curriculum_topic_id']=selection.topic_id
    try:
        request=pj.parse(json.dumps(raw).encode())
        snapshot=store.start(scope,request,executor,authorize)
        assert snapshot['status']=='pending' and snapshot['verified_count']==0
        job=store.jobs[snapshot['job_id']]
        task=job.task
        assert task is not None
        await asyncio.wait_for(asyncio.shield(task),timeout=pj.JOB_SECONDS+5)
        status=pj.parse(json.dumps({'schema_version':1,'kind':'status','request_id':uuid4().hex,'tab_scope':'a'*64,'job_id':job.id}).encode())
        snapshot=store.act(scope,status,executor,authorize)
        verified=check_complete(job,snapshot,count,tier,family)
        if selection:
            assert snapshot['curriculum_topic_id']==selection.topic_id and snapshot['curriculum_revision']==CURRICULUM
            assert snapshot['source_section_id']==selection.section.id and snapshot['source_section_revision']==CORPUS
        # Capture actual attempted signatures after generation so instrumentation
        # cannot delay production normalization or admission.
        by_index=Counter(i for i,_,_ in attempts)
        tried=[{'index':i,'attempt':a,'signature_sha256':hashlib.sha256(repr(fingerprint(v)).encode()).hexdigest()} for i,a,v in attempts]
        result={'family':family,'tier':tier,'count':count,'seed':seed,'mode':mode,'duration_seconds':round(time.monotonic()-start,4),'authorization_checks':authorization_checks,'verified':verified,'shortfall':count-verified,'attempts':len(attempts),'retry_slots':sum(n>1 for n in by_index.values()),'tried':tried,'snapshot':{k:v for k,v in snapshot.items() if k not in ('job_id','start_id','expires_in_ms')}}
        return result
    finally:
        pj.candidate=original_regular;pj.corpus_candidate=original_corpus
        await store.close()

def battery_discharge_below(floor):
    if floor is None or sys.platform!='darwin':return False
    # Guard only an actual discharging battery at the owner's chosen floor;
    # an unavailable estimate or an AC/charging state never creates a pause.
    try:
        state=subprocess.run(['/usr/bin/pmset','-g','batt'],capture_output=True,text=True,check=True,timeout=3).stdout
    except (OSError,subprocess.SubprocessError):return False
    match=re.search(r'\b(\d+)%;\s*discharging',state)
    return bool(match and int(match.group(1))<=floor)

async def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--mode',choices=('curriculum','direct-repeats'),default='curriculum')
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--families',nargs='+',choices=FAMILIES)
    parser.add_argument('--resume',action='store_true')
    parser.add_argument('--battery-floor',type=int,choices=range(1,101),metavar='PERCENT')
    args=parser.parse_args()
    matrix=cases(args.mode)
    if args.families:matrix=[c for c in matrix if c[0] in args.families]
    assert matrix and len(set(matrix))==len(matrix)
    expected=set(matrix);complete={}
    header={'type':'metadata','mode':args.mode,'product_sources':identity(),'families':list(args.families or FAMILIES),'seed_set':SEEDS,'case_count':len(matrix),'raw_attempt_zero_duplicate_sets':raw_repeat_cases(),'curriculum_revision':CURRICULUM,'corpus_revision':CORPUS}
    path=args.output.resolve()
    if args.resume:
        with path.open('r') as f:
            first=json.loads(next(f));assert first==json.loads(json.dumps(header))
            for line in f:
                v=json.loads(line);key=tuple(v[k] for k in ('family','tier','count','seed'))
                assert key in expected and key not in complete;complete[key]=v
    else:
        with path.open('x') as f:f.write(json.dumps(header)+'\n')
    executor=SymbolicExecutor();start=time.monotonic()
    try:
        with path.open('a',buffering=1) as f:
            for family,tier,count,seed in matrix:
                key=(family,tier,count,seed)
                if key in complete:continue
                if battery_discharge_below(args.battery_floor):
                    print(f'BATTERY_FLOOR_CHECKPOINT {len(complete)}/{len(matrix)}; use --resume after charging.',flush=True)
                    raise SystemExit(75)
                row=await one(executor,args.mode,*key)
                complete[key]=row;f.write(json.dumps(row,ensure_ascii=True,separators=(',',':'))+'\n');f.flush()
                print(f"{len(complete)}/{len(matrix)} {family}/{tier}/{count}/{seed}: {row['verified']}/{count}, attempts={row['attempts']} retry_slots={row['retry_slots']} {row['duration_seconds']}s",flush=True)
    finally:await executor.close()
    assert set(complete)==expected
    rows=list(complete.values());shortfalls=Counter((v['family'],v['tier']) for v in rows if v['shortfall'])
    print(json.dumps({'mode':args.mode,'jobs':len(rows),'requested':sum(v['count'] for v in rows),'verified':sum(v['verified'] for v in rows),'shortfall':sum(v['shortfall'] for v in rows),'shortfall_sets':[[*k,v] for k,v in sorted(shortfalls.items())],'attempts':sum(v['attempts'] for v in rows),'retry_slots':sum(v['retry_slots'] for v in rows),'elapsed_new_seconds':round(time.monotonic()-start,2)},sort_keys=True),flush=True)

if __name__=='__main__':asyncio.run(main())
