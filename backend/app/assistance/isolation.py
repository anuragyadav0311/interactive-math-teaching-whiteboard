"""Platform isolation for the single-job exact worker.

Mac development uses the native process sandbox + sampled RSS guard in the
supervisor. Linux enforces Landlock and seccomp before any input is read,
with hard AS/CPU limits. Missing platform controls fail closed.
"""
from __future__ import annotations

import ctypes
import errno
import json
import os
from pathlib import Path
try:
    import resource
except ImportError:  # ordinary board can still run on unsupported hosts
    resource=None
import sys
import sysconfig

MEMORY_BYTES=512*1024*1024
CPU_SECONDS=2
BACKEND=Path(__file__).resolve().parents[2]
WORKER=Path(__file__).with_name("worker.py").resolve()
_SOURCE_PATHS=(
    "app/__init__.py", "app/assistance/__init__.py",
    "app/assistance/isolation.py", "app/assistance/worker.py",
    "app/assistance/exact.py", "app/assistance/symbolic.py",
    "app/assistance/rational.py", "app/assistance/checker.py", "app/assistance/plot.py",
    "app/assistance/higher_polynomial.py", "app/assistance/higher_recheck.py",
    "app/assistance/recheck.py", "app/assistance/linear_systems.py", "app/assistance/polynomial_integrals.py", "app/assistance/finite_math.py", "app/assistance/number_theory.py", "app/assistance/descriptive_stats.py", "app/assistance/finite_sequences.py", "app/assistance/finite_limits.py", "app/assistance/tangent_lines.py", "app/assistance/polynomial_area.py", "app/assistance/infinite_series.py", "app/assistance/quadratic_surfaces.py", "app/assistance/unit_circle.py", "app/assistance/linear_inequalities.py", "app/assistance/vector_geometry.py", "app/assistance/matrix_basics.py", "app/assistance/partition_probability.py", "app/assistance/propositional_logic.py",
    "app/graphs/__init__.py", "app/graphs/parser.py", "app/graphs/grammar.py",
    "app/core/__init__.py", "app/core/limits.py",
    "app/graphs/schemas.py", "app/graphs/validate.py",
    "app/graph3d/__init__.py", "app/graph3d/events.py", "app/graph3d/schemas.py",
    "app/graph3d/validate.py", "app/graph3d/geometry.py", "app/graph3d/evaluate.py",
    "app/graph3d/validation_math.py", "app/graph3d/camera.py",
)


def _roots():
    # Do not admit the checkout root or arbitrary home/DB/credentials paths.
    runtime_dirs={Path(sysconfig.get_path(x)).resolve() for x in ("stdlib","platstdlib","purelib","platlib")}
    base=Path(sys.base_prefix).resolve()
    lib=base/"lib"
    # libpython shared libraries and runtime support files; base/lib is a
    # library location, not a project data or arbitrary environment path.
    if lib.is_dir(): runtime_dirs.add(lib.resolve())
    files={BACKEND/name for name in _SOURCE_PATHS}
    config=Path(sys.prefix)/"pyvenv.cfg"
    if config.is_file():files.add(config.resolve())
    files.update((Path(sys.executable),Path(sys.executable).resolve()))
    return runtime_dirs, {p.resolve() for p in files}


def clean_env():
    return {"HOME":"/nonexistent","PATH":"/usr/bin:/bin","LANG":"C","LC_ALL":"C","TZ":"UTC"}


def worker_command(*, probe: Path | None=None):
    """Fixed launch path; probe is used by trusted tests only, not JSON."""
    script=WORKER if probe is None else probe.resolve()
    if not (sys.platform.startswith("linux") or sys.platform=="darwin"):
        raise RuntimeError("Native isolation unavailable.")
    return [sys.executable,"-I","-B",str(script)]


def _mac_sandbox(probe):
    # On Darwin dynamic-loader bootstrap with an already restricted file-data
    # profile fails on this toolchain. Apply the native profile inside trusted
    # bootstrap before reading stdin or importing SymPy. The child was started
    # with scrubbed environment, no project cwd and only closed stdio handles.
    script=WORKER if probe is None else probe.resolve()
    dirs,files=_roots()
    files.add(script)
    files.update({p.parent for p in files if BACKEND in p.parents})
    files.update((BACKEND,BACKEND/'app'))
    dirs.update(Path(p) for p in ("/usr/lib","/System/Library"))
    files.update(Path(p) for p in ("/dev/null","/dev/urandom","/dev/random","/private/etc/localtime","/etc/localtime"))
    esc=lambda p: json.dumps(str(p))
    reads=" ".join([f"(subpath {esc(p)})" for p in sorted(dirs)] + [f"(literal {esc(p)})" for p in sorted(files)])
    profile=f"""(version 1)
(allow default)
(deny network*)
(deny process-fork)
(deny process-exec)
(deny mach-lookup)
(deny file-write*)
(deny file-read-data)
(allow file-read-data {reads})
"""
    lib=ctypes.CDLL("/usr/lib/libsandbox.1.dylib")
    lib.sandbox_init.argtypes=[ctypes.c_char_p,ctypes.c_uint64,ctypes.POINTER(ctypes.c_char_p)]
    lib.sandbox_init.restype=ctypes.c_int
    lib.sandbox_free_error.argtypes=[ctypes.c_char_p]
    error=ctypes.c_char_p()
    if lib.sandbox_init(profile.encode("utf-8"),0,ctypes.byref(error))!=0:
        if error.value:lib.sandbox_free_error(error)
        raise RuntimeError("Darwin process isolation unavailable.")


def _limit(which, value):
    # Fail closed if an existing stricter sandbox cannot accommodate the
    # requested setting. Never increase a previously lower hard limit.
    _,hard=resource.getrlimit(which)
    target=value if hard==resource.RLIM_INFINITY else min(value,hard)
    resource.setrlimit(which,(target,target))


def apply_isolation(*, probe: Path | None=None):
    if resource is None:raise RuntimeError("Native isolation unavailable.")
    _limit(resource.RLIMIT_CPU,CPU_SECONDS)
    _limit(resource.RLIMIT_CORE,0)
    # Pipes are not regular files and are unaffected by RLIMIT_FSIZE.
    _limit(resource.RLIMIT_FSIZE,0)
    _limit(resource.RLIMIT_NOFILE,64)
    if sys.platform=="darwin":
        # Apply sandbox before reading job data. Darwin's RLIMIT_AS/
        # RSS do not provide an enforceable 512 MiB process hard limit; the
        # launcher monitors physical RSS and terminates excess children.
        _mac_sandbox(probe)
        return
    if not sys.platform.startswith("linux"):
        raise RuntimeError("Native isolation unavailable.")
    _limit(resource.RLIMIT_AS,MEMORY_BYTES)
    try:lib=ctypes.CDLL("libseccomp.so.2")
    except OSError:raise RuntimeError("libseccomp unavailable.") from None
    _linux_landlock(probe)
    _linux_seccomp(lib)


def _linux_landlock(probe):
    # Stable Linux UAPI syscall numbers on the supported aarch64/x86_64 hosts.
    import platform
    if platform.machine() not in ("x86_64","aarch64"):
        raise RuntimeError("Unsupported isolation architecture.")
    libc=ctypes.CDLL(None,use_errno=True)
    libc.syscall.restype=ctypes.c_long
    ABI=libc.syscall(444,0,0,1)
    if ABI<3:
        raise RuntimeError("Landlock ABI 3 or newer required.")
    # ABI v1: all thirteen filesystem rights. v2 REFER, v3 TRUNCATE,
    # v5 IOCTL_DEV. Any right not explicitly granted below is denied.
    handled=(1<<15)-1
    if ABI>=5:handled|=1<<15

    class Rules(ctypes.Structure):
        _fields_=[("handled_access_fs",ctypes.c_uint64)]
    class PathRule(ctypes.Structure):
        _pack_=1
        _fields_=[("allowed_access",ctypes.c_uint64),("parent_fd",ctypes.c_int32)]
    attr=Rules(handled)
    fd=libc.syscall(444,ctypes.byref(attr),ctypes.sizeof(attr),0)
    if fd<0:raise RuntimeError("Landlock ruleset unavailable.")
    READ_FILE,READ_DIR=1<<2,1<<3
    dirs,files=_roots()
    # Python native extension dependencies (libz, libc, libm, etc.). These
    # platform library directories contain no classroom database or keys.
    dirs.update(Path(p).resolve() for p in ("/usr/lib","/lib") if Path(p).is_dir())
    if probe is not None:files.add(probe.resolve())
    # Exact source paths plus directory enumeration (not file contents).
    for parent in (BACKEND,BACKEND/"app",BACKEND/"app/assistance",BACKEND/"app/graphs",BACKEND/"app/core"):
        if parent.is_dir():
            dirs.discard(parent)
    def allow(path,rights):
        filefd=os.open(path,os.O_PATH|os.O_CLOEXEC)
        try:
            rule=PathRule(rights,filefd)
            if libc.syscall(445,fd,1,ctypes.byref(rule),0)!=0:
                raise RuntimeError("Landlock rule unavailable.")
        finally:os.close(filefd)
    try:
        for path in dirs:
            if path.is_dir():allow(path,READ_FILE|READ_DIR)
        for path in files:
            if path.is_file():allow(path,READ_FILE)
        # Import path discovery can enumerate names (including subdirectories)
        # in the checkout, but data in arbitrary files cannot be opened.
        allow(BACKEND,READ_DIR)
        for name in ("/dev/null","/dev/urandom","/dev/random","/etc/localtime","/etc/ld.so.cache"):
            p=Path(name)
            if p.exists():
                # Device and regular file read only.
                allow(p.resolve(),READ_FILE)
        if libc.prctl(38,1,0,0,0)!=0 or libc.syscall(446,fd,0)!=0:
            raise RuntimeError("Landlock restriction unavailable.")
    finally:os.close(fd)


def _linux_seccomp(lib):
    # Fixed library name resolves through installed trusted OS libraries.
    # Load it before applying Landlock's data restrictions (see worker import
    # preflight below) so library discovery never needs a shell or subprocess.
    lib.seccomp_init.argtypes=[ctypes.c_uint32];lib.seccomp_init.restype=ctypes.c_void_p
    lib.seccomp_syscall_resolve_name.argtypes=[ctypes.c_char_p];lib.seccomp_syscall_resolve_name.restype=ctypes.c_int
    lib.seccomp_rule_add.argtypes=[ctypes.c_void_p,ctypes.c_uint32,ctypes.c_int,ctypes.c_uint]
    lib.seccomp_rule_add.restype=ctypes.c_int
    lib.seccomp_load.argtypes=[ctypes.c_void_p];lib.seccomp_load.restype=ctypes.c_int
    lib.seccomp_release.argtypes=[ctypes.c_void_p]
    ctx=lib.seccomp_init(0x7fff0000) # SCMP_ACT_ALLOW
    if not ctx:raise RuntimeError("Seccomp context unavailable.")
    # Deny all socket creation/use, process creation and escape handles, not
    # merely ordinary HTTP. Inherited handles are only the three stdio pipes.
    names=("socket","socketpair","socketcall","connect","bind","listen","accept","accept4",
           "sendto","recvfrom","sendmsg","recvmsg","sendmmsg","recvmmsg","shutdown","getsockname","getpeername",
           "getsockopt","setsockopt","clone","clone3","fork","vfork","execve","execveat",
           "ptrace","process_vm_readv","process_vm_writev","pidfd_getfd","open_by_handle_at",
           "io_uring_setup","io_uring_enter","io_uring_register","bpf","mount","umount2","unshare","setns",
           "keyctl","add_key","request_key")
    try:
        for name in names:
            nr=lib.seccomp_syscall_resolve_name(name.encode("ascii"))
            if nr>=0 and lib.seccomp_rule_add(ctx,0x00050000|errno.EPERM,nr,0)!=0:
                raise RuntimeError("Seccomp rule unavailable.")
            if name in ("socket","connect","clone","execve") and nr<0:
                raise RuntimeError("Required seccomp syscall unavailable.")
        if lib.seccomp_load(ctx)!=0:raise RuntimeError("Seccomp filter unavailable.")
    finally:lib.seccomp_release(ctx)


def mac_rss(pid):
    """Resident bytes of child; no process-wide enumeration or unrelated apps."""
    if sys.platform!="darwin":return 0
    lib=ctypes.CDLL("/usr/lib/libproc.dylib")
    lib.proc_pidinfo.argtypes=[ctypes.c_int,ctypes.c_int,ctypes.c_uint64,ctypes.c_void_p,ctypes.c_int]
    lib.proc_pidinfo.restype=ctypes.c_int
    # proc_taskinfo starts with two uint64_t fields (virtual/resident size).
    buffer=ctypes.create_string_buffer(256)
    length=lib.proc_pidinfo(pid,4,0,buffer,len(buffer)) # PROC_PIDTASKINFO
    return ctypes.c_uint64.from_buffer(buffer,8).value if length>=16 else None
