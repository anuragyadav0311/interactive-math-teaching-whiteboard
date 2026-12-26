"""Trusted disposable test script, never an API worker command."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time

sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from app.assistance.isolation import apply_isolation, MEMORY_BYTES
apply_isolation(probe=Path(__file__))
mode=sys.argv[1]
if mode=="isolation":
    file,port,unix=sys.argv[2:]
    def denied(fn):
        try:
            fn()
        except OSError:return True
        return False
    def tcp():
        with socket.create_connection(("127.0.0.1",int(port)),timeout=.4):pass
    def local():
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as sock:
            sock.settimeout(.4);sock.connect(unix)
    def write_file():
        with open(file+".new","xb") as stream:stream.write(b"test")
    def read_file():
        with open(file,"rb") as stream:stream.read(1)
    def fork():
        subprocess.run([sys.executable,"-I","-B","-c","pass"],check=True)
    checks={"file_denied":denied(read_file),"write_denied":denied(write_file),
            "tcp_denied":denied(tcp),"unix_denied":denied(local),
            "env_clean":not any(k in os.environ for k in ("DATABASE_URL","JWT_SECRET_KEY","OPENAI_API_KEY","S2_TEST_SECRET")),
            "child_denied":denied(fork)}
    sys.stdout.write(json.dumps(checks))
elif mode=="crash":
    os._exit(17)
elif mode=="cpu":
    while True:pass
elif mode=="sleep":
    time.sleep(20)
elif mode=="output":
    # Real pipe overflow; finite chunks until the supervisor kills the child.
    while True:sys.stdout.buffer.write(b"x"*4096);sys.stdout.buffer.flush()
elif mode=="memory":
    try:bytearray(MEMORY_BYTES+1)
    except MemoryError:print("DENIED")
    else:print("ALLOWED")
