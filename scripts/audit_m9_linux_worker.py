#!/usr/bin/env python3
"""P10 operator-local worker proof; run in approved cached Linux dependency image.

No real DB/customer/credentials. Parent creates isolated local canaries;
actual trusted native probe/worker commands use existing production limits.
Never add privileged container flags, disable seccomp or install dependencies
as a workaround. Non-Linux or missing native enforcement fails closed.
"""
from __future__ import annotations
import asyncio
import ctypes
import hashlib
import json
import os
from pathlib import Path
import platform
import socket
import subprocess
import sys
import tempfile
import time

ROOT=Path(__file__).resolve().parents[1]
BACKEND=ROOT/'backend'
sys.path.insert(0,str(BACKEND))
from app.assistance import executor
from app.assistance.isolation import worker_command, clean_env

PROBE=BACKEND/'tests/fixtures/s2_isolation_probe.py'
count=0
def record(label,details=None):
    global count;count+=1
    print('PASS',label,json.dumps(details or {},sort_keys=True),flush=True)
def kernel():
    assert sys.platform=='linux' and platform.machine() in ('aarch64','x86_64')
    assert os.geteuid()!=0
    assert socket.if_nameindex()==[(1,'lo')],socket.if_nameindex()
    libc=ctypes.CDLL(None,use_errno=True);libc.syscall.restype=ctypes.c_long
    abi=libc.syscall(444,0,0,1)
    print('LINUX_RUNTIME',json.dumps({'platform':platform.machine(),'kernel':platform.release(),'python':sys.version.split()[0],'landlock_abi':abi,'no_external_adapter':True,'uid':os.geteuid()}),flush=True)
    assert abi>=3,'Landlock unavailable; fail closed, do not alter outer permission policy'
    ctypes.CDLL('libseccomp.so.2') # same actual required dependency
    record('target Linux kernel Landlock ABI and libseccomp available in cached dependency runtime')

def isolation():
    with tempfile.TemporaryDirectory(prefix='p10-linux-',dir='/tmp') as tmp:
        f=Path(tmp)/'synthetic-file';f.write_bytes(b'test-only')
        unix=str(Path(tmp)/'loop.sock')
        os.environ['S2_TEST_SECRET']='synthetic'
        try:
            with socket.socket() as tcp,socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as local:
                tcp.bind(('127.0.0.1',0));tcp.listen();tcp.settimeout(.2)
                local.bind(unix);local.listen();local.settimeout(.2)
                r=subprocess.run(worker_command(probe=PROBE)+['isolation',str(f),str(tcp.getsockname()[1]),unix],env=clean_env(),cwd='/',capture_output=True,timeout=5)
                assert r.returncode==0,(r.returncode,r.stderr.decode(errors='replace')[-600:])
                result=json.loads(r.stdout)
                assert result==dict.fromkeys(('file_denied','write_denied','tcp_denied','unix_denied','env_clean','child_denied'),True)
                for listener in (tcp,local):
                    try:
                        child,_=listener.accept();child.close()
                    except TimeoutError:pass
                    else:raise AssertionError('actual listener accepted a forbidden worker connection')
                assert not f.with_name(f.name+'.new').exists() and f.read_bytes()==b'test-only'
                record('existing real native probe denies synthetic file read/write, TCP/Unix socket, inherited secret and child; both listeners had zero connections',result)
        finally:os.environ.pop('S2_TEST_SECRET',None)
    r=subprocess.run(worker_command(probe=PROBE)+['memory'],env=clean_env(),cwd='/',capture_output=True,timeout=5)
    assert r.returncode==0 and r.stdout.strip()==b'DENIED',(r.returncode,r.stdout,r.stderr)
    record('existing Linux hard address-space memory probe refused allocation above worker ceiling')

async def supervised():
    launched=[]
    original=asyncio.create_subprocess_exec
    async def capture(*a,**kw):
        child=await original(*a,**kw);launched.append(child);return child
    asyncio.create_subprocess_exec=capture
    loop=asyncio.get_running_loop()
    try:
        async def probe(mode,seconds=4,active=lambda:True):
            result=await executor.run_subprocess(worker_command(probe=PROBE)+[mode],b'{}',deadline=loop.time()+seconds,active=active)
            assert launched[-1].returncode is not None
            return result
        t=time.monotonic()
        assert (await probe('cpu'))['status']=='timeout' and time.monotonic()-t<4.5
        assert (await probe('sleep',.25))['status']=='timeout'
        live=[True];task=asyncio.create_task(probe('sleep',active=lambda:live[0]));await asyncio.sleep(.2);live[0]=False
        assert (await task)['status']=='cancelled'
        assert await probe('output')=={'status':'unsupported','reason':'LIMIT_OUTPUT'}
        record('same actual CPU/wall/cancel/output supervisor limits and child reap')
        # Actual production solver, including the two newly allowed source
        # paths, not a synthetic answer-producing function.
        async def run(text,operation,action='check',variables=('x',),**extra):
            payload={'action':action,'text':text,'operation':operation,'variables':list(variables),'domain':{'kind':'reals'},'plot_cap':512,'plot_literal':10**12,**extra}
            out=await executor.run_subprocess(worker_command(),json.dumps(payload).encode(),deadline=loop.time()+4,active=lambda:True)
            assert launched[-1].returncode==0,(out,launched[-1].returncode)
            return out
        out=await run('0.10000000000000000001+0.2','evaluate','prepare',())
        assert out['prepared']['candidates']==['30000000000000000001/100000000000000000000']
        out=await run('x^4-16=0','solve');assert out['status']=='checked'
        claim=out['checked']['claims'][0]
        assert [(r['value'],r['multiplicity']) for r in claim['roots']]==[('-2',1),('2',1)]
        recheck=await run('x^4-16=0','solve','recheck_calculation')
        assert recheck['status']=='recheck_complete' and recheck['review']['verdict']=='confirmed'
        graph=await run('x^4-16=0','solve_and_graph','recheck_graph',choice='residual')
        assert graph['status']=='plot_complete' and graph['proposal']['status']=='plotted'
        assert len(graph['proposal']['plot']['markers'])==2
        record('actual exact preparation, bounded quartic checked roots, separate independently rechecked calculation and graph after timeout recovery')
        old=executor.worker_command
        executor.worker_command=lambda:worker_command(probe=PROBE)+['sleep']
        active=[True]*4;store=executor.SymbolicExecutor()
        try:
            n=len(launched)
            async def complete(_):pass
            for i in range(4):store.submit({},lambda i=i:active[i],complete)
            try:store.submit({},lambda:True,complete)
            except executor.QueueFull:pass
            else:raise AssertionError('unbounded extra worker admission')
            await asyncio.sleep(.2);assert len(launched)==n+1
            active[1]=False;await asyncio.sleep(.2);assert store.count==3 and len(launched)==n+1
        finally:
            await store.close();executor.worker_command=old
        assert store.count==0 and all(c.returncode is not None for c in launched)
        fresh=executor.SymbolicExecutor();results=[]
        async def complete(out):results.append(out)
        try:
            fresh.submit({'text':'x+4=0','operation':'solve','variables':['x'],'domain':{'kind':'reals'},'plot_cap':512,'plot_literal':10**12},lambda:True,complete)
            stop=loop.time()+5
            while not results and loop.time()<stop:await asyncio.sleep(.03)
            assert results and results[0]['status']=='prepared'
        finally:await fresh.close()
        assert fresh.count==0 and all(c.returncode is not None and not Path('/proc',str(c.pid)).exists() for c in launched)
        record('bounded one executing plus at most three waiting; fifth refused, queued cancel/close drained, fresh supervisor ready and zero owned child proc entries',{'child_count':len(launched)})
    finally:asyncio.create_subprocess_exec=original

if __name__=='__main__':
    kernel();isolation();asyncio.run(supervised())
    digest=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
    print('P10 LINUX WORKER',count,'checks',json.dumps({'isolation_sha':digest(BACKEND/'app/assistance/isolation.py'),'worker_sha':digest(BACKEND/'app/assistance/worker.py'),'executor_sha':digest(BACKEND/'app/assistance/executor.py')}),flush=True)
