"""本机单 worker 监管。每次调用先持久化时长预留，再启动子进程。"""

from __future__ import annotations

import ctypes
import errno
import fcntl
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

GIB = 1024**3


class ResourceStop(Exception):
    """调度门禁关闭。"""


@dataclass(frozen=True)
class Limits:
    wall: float
    per_run: float
    disk: int
    reserve: int = 20 * GIB
    rss: int = 4 * GIB


FORMAL = Limits(14_400, 240, 10 * GIB)
REFERENCE = Limits(600, 600, GIB)


def write_json(path: Path, value: dict) -> None:
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write((json.dumps(value, sort_keys=True, indent=2, allow_nan=False) + "\n").encode())
            stream.flush()
            os.fsync(stream.fileno())
            os.replace(temporary, path)
            descriptor = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)
        finally:
            temporary.unlink(missing_ok=True)


def allocated_size(root: Path) -> int:
    sizes = 0
    links = set()
    for folder, _, names in os.walk(root, followlinks=False):
        for name in names:
            try:
                info = (Path(folder) / name).lstat()
            except FileNotFoundError:
                continue  # 滚动 Checkpoint 的临时名可能已被原子替换。
            identity = (info.st_dev, info.st_ino)
            if identity not in links:
                sizes += max(info.st_size, 512 * info.st_blocks)
                links.add(identity)
    return sizes


def query(*command: str) -> str:
    return subprocess.check_output(command, text=True, timeout=3).strip()


def host_snapshot(root: Path, limits: Limits, *, additional_bytes: int = 0) -> dict:
    try:
        memory = query("/usr/bin/memory_pressure", "-Q")
        free_percent = int(re.search(r"System-wide memory free percentage: (\d+)%", memory)[1])
        power = query("/usr/bin/pmset", "-g", "batt").splitlines()[0]
        thermal = int(
            query(
                "/usr/bin/osascript",
                "-l",
                "JavaScript",
                "-e",
                'ObjC.import("Foundation"); $.NSProcessInfo.processInfo.thermalState',
            )
        )
    except (OSError, ValueError, TypeError, IndexError, subprocess.SubprocessError) as error:
        raise ResourceStop(f"system resource inquiry failed: {error}") from error
    snapshot = {
        "availableMemoryPercent": free_percent,
        "power": power,
        "thermalState": {0: "nominal", 1: "fair", 2: "serious", 3: "critical"}.get(thermal, "unknown"),
        "researchBytes": allocated_size(root),
        "freeDiskBytes": shutil.disk_usage(root).free,
    }
    if (
        free_percent < 25
        or "'AC Power'" not in power
        or thermal not in (0, 1)
        or snapshot["researchBytes"] + additional_bytes >= limits.disk
        or snapshot["freeDiskBytes"] - additional_bytes < limits.reserve
    ):
        raise ResourceStop(f"host/resource limit reached: {snapshot}")
    return snapshot


@contextmanager
def locked_ledger(root: Path, binding: str, *, initialize: bool = False):
    root.mkdir(exist_ok=True, parents=True)
    with (root / ".worker.lock").open("a+b") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ResourceStop("another worker or supervisor holds the run ledger lock") from error
        path = root / "resources.json"
        if initialize:
            if path.exists():
                raise ResourceStop("the resource ledger already exists")
            write_json(path, {"binding": binding, "invocations": []})
        if not path.is_file():
            raise ResourceStop("the frozen resource ledger is missing")
        ledger = json.loads(path.read_bytes())
        if ledger["binding"] != binding:
            raise ResourceStop("resource ledger binding differs from the frozen source or manifest")
        for invocation in ledger["invocations"]:
            if invocation["state"] == "active":
                # 保留未知退出的预留值。worker 继承锁，其退出前无法进入此分支。
                invocation.update(state="interrupted-reservation", chargedWallSec=invocation["reservedWallSec"])
                write_json(path, ledger)
        yield ledger, path, lock.fileno()


def charged(ledger: dict, run_id: str | None = None) -> float:
    return sum(item["chargedWallSec"] for item in ledger["invocations"] if run_id is None or item["id"] == run_id)


_PROC = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
_PROC.proc_pidinfo.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_uint64, ctypes.c_void_p, ctypes.c_int]


def _rss(process: subprocess.Popen) -> int:
    # Darwin 的 struct proc_taskinfo 前两项依次为虚拟大小与驻留大小。
    info = (ctypes.c_uint64 * 12)()
    size = _PROC.proc_pidinfo(process.pid, 4, 0, ctypes.byref(info), ctypes.sizeof(info))
    if size == ctypes.sizeof(info):
        return info[1]
    if process.poll() is not None or ctypes.get_errno() == errno.ESRCH:
        return 0
    raise ResourceStop(f"RSS monitoring failed: proc_pidinfo errno={ctypes.get_errno()}")


def supervise(
    ledger: dict,
    ledger_path: Path,
    lock_fd: int,
    run_id: str,
    command: list[str],
    *,
    root: Path,
    limits: Limits,
    env: dict[str, str],
    log: Path,
    invocation_cap: float | None = None,
) -> dict:
    start = time.monotonic()
    remaining = min(limits.wall - charged(ledger), limits.per_run - charged(ledger, run_id))
    allocation = min(remaining, invocation_cap) if invocation_cap is not None else remaining
    if allocation <= 0.75:
        raise ResourceStop("no active wall-clock budget remains")
    deadline = start + allocation
    initial = host_snapshot(root, limits)
    if time.monotonic() >= deadline - 0.5:
        raise ResourceStop("insufficient wall-clock budget after host checks")
    entry = {
        "id": run_id,
        "command": command,
        "startedUnix": time.time(),
        "state": "active",
        "reservedWallSec": allocation,
        "before": initial,
        "log": log.name,
    }
    ledger["invocations"].append(entry)
    write_json(ledger_path, ledger)
    env = {**env, "LOOPLAB_WORKER_LOCK_FD": str(lock_fd), "LOOPLAB_WORKER_DEADLINE": str(deadline)}
    peak = 0
    stop = None
    status = None
    last = initial
    interrupted = False
    try:
        with log.open("xb") as stream:
            process = subprocess.Popen(
                command,
                stdout=stream,
                stderr=subprocess.STDOUT,
                env=env,
                pass_fds=(lock_fd,),
                start_new_session=True,
            )
            next_host_check = start + 2.0
            try:
                while process.poll() is None:
                    now = time.monotonic()
                    if now >= deadline - 0.5:
                        stop = "wall-clock deadline reached"
                        break
                    peak = max(peak, _rss(process))
                    if peak >= limits.rss:
                        stop = f"worker RSS limit reached: {peak}"
                        break
                    if now >= next_host_check:
                        last = host_snapshot(root, limits)
                        next_host_check = time.monotonic() + 2.0
                    time.sleep(min(0.10, max(0, deadline - 0.5 - time.monotonic())))
            except ResourceStop as error:
                stop = str(error)
            except KeyboardInterrupt:
                interrupted = True
                stop = "supervisor interrupted by user"
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGTERM)
                    try:
                        process.wait(timeout=max(0.01, min(0.40, deadline - time.monotonic() - 0.05)))
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                status = process.wait()
    finally:
        peak_disk = max(initial["researchBytes"], last["researchBytes"], allocated_size(root))
        wall = time.monotonic() - start
        entry.update(
            state="finished",
            chargedWallSec=wall,
            exitCode=status,
            peakSampledRssBytes=peak,
            peakResearchBytes=peak_disk,
            lastObserved=last,
            stopReason=stop,
        )
        write_json(ledger_path, ledger)
    if interrupted:
        raise KeyboardInterrupt
    return entry


def worker_deadline(lock_path: Path | None = None) -> float:
    try:
        descriptor = int(os.environ["LOOPLAB_WORKER_LOCK_FD"])
        identity = os.fstat(descriptor)
        if lock_path is not None and not os.path.samestat(identity, lock_path.stat()):
            raise ValueError("the inherited descriptor is not the correct resource ledger lock")
        return float(os.environ["LOOPLAB_WORKER_DEADLINE"])
    except (KeyError, OSError, ValueError) as error:
        raise ResourceStop("a scheduled worker requires an inherited supervisor lock and deadline") from error
