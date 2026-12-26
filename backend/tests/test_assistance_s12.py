"""S12 final cross-feature gates: real independent flags and owned worker
crash/recovery measurements. No provider calls, credentials or live data."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
import sys
import time

import pytest

from api_helpers import auth_headers
from test_assistance_s1 import classroom
from app.assistance.flags import load_assistance_flags


FLAGS=('CORE','EXACT','CHECKED','PLOT','RECHECK','PLACE','HOSTED','IMAGE','INK','TIDY','PRACTICE')


def test_each_optional_flag_real_capability_isolation(client,classroom,monkeypatch):
    owner,room,writer,*_=classroom
    auth=auth_headers(owner['access_token']);path=f"/rooms/{room['room_code']}/assistance/v1"
    for name in FLAGS:monkeypatch.setenv('ASSISTANCE_'+name,'0')
    assert client.get(path+'/capabilities',headers=auth).status_code==503
    assert client.get(path+'/practice',headers=auth).status_code==503
    for disabled in FLAGS:
        for name in FLAGS:monkeypatch.setenv('ASSISTANCE_'+name,'0' if name==disabled else '1')
        real=load_assistance_flags()
        cap=client.get(path+'/capabilities',headers=auth)
        practice=client.get(path+'/practice',headers=auth)
        if disabled=='CORE':
            assert cap.status_code==practice.status_code==503
            continue
        assert cap.status_code==200 and cap.headers['cache-control']=='private, no-store'
        # No hosted adapter is configured, even with the hosted flag on.
        expected={'schema_version':1,'exact':real.exact,'checked':real.checked,'plot':real.plot,'language':False}
        for feature,enabled in [('recheck',real.recheck),('place',real.place),('image',real.exact and real.image),('ink',real.exact and real.ink),('tidy',real.tidy)]:
            if enabled:expected[feature]=True
        assert cap.json()==expected
        assert practice.status_code==(200 if real.core and real.exact and real.checked and real.practice else 503)
        assert client.get(path+'/capabilities',headers=auth_headers(writer['access_token'])).status_code==403
    # Existing ordinary room remains accessible and no private workflow has
    # published anything: these were pure live authorized capabilities.
    assert client.get('/rooms/'+room['id'],headers=auth).status_code==200


def test_s12_actual_worker_crash_then_checked_recovery_and_sampled_resources(monkeypatch):
    if sys.platform not in ('darwin','linux'):
        pytest.skip('Native isolation worker is only supported on Darwin/Linux.')
    resource=pytest.importorskip('resource')
    from app.assistance import executor
    from app.assistance.isolation import worker_command, MEMORY_BYTES
    probe=Path(__file__).parent/'fixtures/s2_isolation_probe.py'
    samples=[];rss=[];original=executor.mac_rss
    if sys.platform=='darwin':
        def observed(pid):
            value=original(pid)
            if value is not None:rss.append(value)
            return value
        monkeypatch.setattr(executor,'mac_rss',observed)
    async def check():
        loop=asyncio.get_running_loop()
        async def invoke(command,payload):
            start=time.monotonic();before=resource.getrusage(resource.RUSAGE_CHILDREN)
            result=await executor.run_subprocess(command,payload,deadline=loop.time()+4,active=lambda:True)
            after=resource.getrusage(resource.RUSAGE_CHILDREN)
            return result,{'wall_ms':round((time.monotonic()-start)*1000,2),'child_cpu_ms':round(((after.ru_utime+after.ru_stime)-(before.ru_utime+before.ru_stime))*1000,2)}
        result,crash=await invoke(worker_command(probe=probe)+['crash'],b'{}')
        assert result=={'status':'error'}
        for formula in ('1+2','0.10000000000000000001+0.2','3/7+2/7','17*19','12^4','(8+3)^2','1/13+1/17','2^30','-5+7','2/3-1/7'):
            payload=json.dumps(dict(text=formula,operation='evaluate',variables=[],domain={'kind':'reals'},plot_cap=512,plot_literal=10**12)).encode()
            result,metrics=await invoke(worker_command(),payload)
            assert result['status']=='prepared' and result['prepared']['candidates']
            samples.append(metrics)
        assert all(0<=s['child_cpu_ms']<4000 and 0<=s['wall_ms']<4500 for s in samples)
        if sys.platform=='darwin':assert rss and max(rss)<=MEMORY_BYTES
        wall=sorted(x['wall_ms'] for x in samples)
        cpu=sorted(x['child_cpu_ms'] for x in samples)
        # nearest-rank, per-operation samples, not a capacity benchmark.
        print('S12_WORKER_RESOURCE_RECEIPT='+json.dumps({'count':len(samples),'crash':crash,'wall_ms_p50':wall[4],'wall_ms_p95':wall[9], 'cpu_ms_p50':cpu[4],'cpu_ms_p95':cpu[9],'sampled_peak_rss_bytes':max(rss) if rss else None,'platform':sys.platform,'samples':samples,'provider_tokens':None,'provider_cost':None,'scope':'owned exact preparation worker, synthetic formulas, no external provider'}))
    asyncio.run(check())
