"""Charge release work on the original matrix ledger, with one inherited worker lock."""

from __future__ import annotations

import argparse
import collections
import dataclasses
import fcntl
import hashlib
import json
import math
import os
import shutil
import sys
import time
import traceback
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = Path("/private/tmp/looplab-phase03c-training")
STUDY = ROOT / "study"
RELEASE = ROOT / "release"
FROZEN = ROOT / "checkout"
EXTERNAL = (Path("/Users/xuhan/looplab/python/runs"), Path("/Users/xuhan/looplab/python/checkpoints"))
PYTHON = Path("/private/tmp/looplab-phase03a/python/.venv/bin/python")
sys.path.insert(0, str(FROZEN / "tools/research03c"))

import resources  # noqa: E402
from scoring import (  # noqa: E402
    MISSING,
    TRANSIENT_ERRNOS,
    TechnicalScoreError,
    eligible_items,
    publish_private,
    require,
    sha,
    verified_json,
)

UNSEAL = "@release03c-unseal"
FINALIZE = "@release03c-finalize"
HISTORY = 538
BASELINE = "1617acdd3ba1068ba6d03cfc14707eed14b0269641337259dc49ec19c310e908"
MANIFEST = "9593a200f5953a04c571a9b2296e7b82b8ba8ac54318ede1115b776e563c87b5"


def command(gate_sha, unit):
    return [str(PYTHON), "-B", "-u", str(HERE / "scheduler.py"), "worker", "--gate-sha256", gate_sha, "--unit", unit]


def artifact(unit):
    if unit in (UNSEAL, FINALIZE):
        return RELEASE / "private/steps" / f"{unit}.json"
    return RELEASE / "private/scores" / f"{unit}.json"


def approved(gate_sha):
    from release_gate import verify_gate

    gate = verify_gate(gate_sha)
    require(gate["manifestSha256"] == MANIFEST, "wrong study manifest")
    manifest = verified_json(STUDY / "experiment/manifest.json", MANIFEST)
    order = [UNSEAL, *[x["runId"] for x in eligible_items(gate, manifest)], FINALIZE]
    return gate, order


def inspect_ledger(ledger, gate_sha, order, *, original_count=HISTORY, original_sha=BASELINE):
    rows = ledger["invocations"]
    require(ledger["binding"] == MANIFEST and len(rows) >= original_count, "wrong resource ledger")
    original = {**ledger, "invocations": rows[:original_count]}
    digest = hashlib.sha256((json.dumps(original, sort_keys=True, indent=2, allow_nan=False) + "\n").encode())
    require(digest.hexdigest() == original_sha, "original resource history differs")
    extra = rows[original_count:]
    position = 0
    failed = set()
    spend = collections.Counter()
    for r in rows[:original_count]:
        spend[r["id"]] += r["chargedWallSec"]
    total = sum(r["chargedWallSec"] for r in rows[:original_count])
    for number, row in enumerate(extra, original_count + 1):
        unit = row["id"]
        require(position < len(order) and order[position] == unit, "duplicate or unordered score")
        require(
            row["command"] == command(gate_sha, unit) and row["log"] == f"{number:04d}-{unit}.log" and unit != MISSING,
            "release command, identity, or sequence differs",
        )
        balance = resources.FORMAL.wall - total
        if unit in (UNSEAL, FINALIZE):
            balance = min(balance, resources.FORMAL.per_run)
        else:
            balance = min(balance, resources.FORMAL.per_run - spend[unit])
        reserved = row["reservedWallSec"]
        require(math.isfinite(reserved) and 0 < reserved <= balance + 1e-8, "release reservation exceeds balance")
        if row["state"] == "active":
            require(number == len(rows), "nonterminal open reservation")
            continue
        wall = row["chargedWallSec"]
        require(math.isfinite(wall) and 0 < wall <= reserved + 1e-8, "invalid release charge")
        spend[unit] += wall
        total += wall
        if row["state"] == "finished" and row.get("exitCode") == 75 and not row.get("stopReason"):
            if unit in (UNSEAL, FINALIZE) or unit in failed:
                raise resources.ResourceStop("technical retry limit exhausted")
            failed.add(unit)
        elif row["state"] == "finished" and row.get("exitCode") == 0 and not row.get("stopReason"):
            position += 1
        else:
            raise resources.ResourceStop("release safety stop or unclassified interruption")
    return extra


def verify_artifacts(rows, *, seal=False):
    for row in rows:
        unit = row["id"]
        if row["state"] == "active":
            continue
        output = artifact(unit)
        log = RELEASE / "private/worker-logs" / row["log"]
        row_sha = hashlib.sha256(
            json.dumps(row, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
        ).hexdigest()
        proof = {"unit": unit, "ledgerRowSha256": row_sha, "logSha256": sha(log)}
        if row.get("exitCode") == 75:
            diagnostic = log.with_suffix(".failure.json")
            require(
                diagnostic.is_file() and not diagnostic.is_symlink() and diagnostic.stat().st_mode & 0o077 == 0,
                "missing private retry diagnosis",
            )
            reason = json.loads(diagnostic.read_bytes())
            require(
                reason["unit"] == unit
                and reason["exceptionClass"] == "TechnicalScoreError"
                and reason["errno"] in TRANSIENT_ERRNOS,
                "technical retry diagnosis differs",
            )
            proof["failureSha256"] = sha(diagnostic)
        else:
            require(
                output.parent.resolve() == output.parent
                and not output.is_symlink()
                and output.is_file()
                and output.stat().st_mode & 0o077 == 0,
                "missing or insecure result",
            )
            record = json.loads(log.read_bytes().splitlines()[-1])
            require(record == {"unit": unit, "sha256": sha(output)}, "published result or worker receipt differs")
            proof["artifactSha256"] = record["sha256"]
        receipt = log.with_suffix(".receipt.json")
        if seal:
            publish_private(receipt, proof)
        else:
            require(
                receipt.is_file() and not receipt.is_symlink() and json.loads(receipt.read_bytes()) == proof,
                "settled release ledger or receipt differs",
            )


@contextmanager
def locked_history(gate_sha, order):
    """Check all provenance before settling a possible orphan, while holding the frozen lock."""
    lock_path = STUDY / "ledger/.worker.lock"
    ledger_path = STUDY / "ledger/resources.json"
    with lock_path.open("r+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        ledger = json.loads(ledger_path.read_bytes())
        rows = inspect_ledger(ledger, gate_sha, order)
        settled = [row for row in rows if row["state"] != "active"]
        logs = RELEASE / "private/worker-logs"
        expected = {(logs / row["log"]).with_suffix(".receipt.json") for row in settled}
        require(set(logs.glob("*.receipt.json")) == expected, "release receipt set differs from persisted ledger")
        verify_artifacts(settled)
        if rows and rows[-1]["state"] == "active":
            last = rows[-1]
            last.update(state="interrupted-reservation", chargedWallSec=last["reservedWallSec"])
            resources.write_json(ledger_path, ledger)
            raise resources.ResourceStop(
                "prior release worker disappeared; reserved charge retained, no automatic retry"
            )
        yield ledger, ledger_path, lock.fileno()


def require_worker(gate_sha, unit=None):
    lock_path = STUDY / "ledger/.worker.lock"
    deadline = resources.worker_deadline(lock_path)
    require(math.isfinite(deadline) and time.monotonic() < deadline, "expired release worker deadline")
    # Verify an exclusive lock really is held, in addition to checking the inherited inode.
    with lock_path.open("rb") as probe:
        try:
            fcntl.flock(probe, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            pass
        else:
            raise ValueError("unlocked release worker")
    ledger = json.loads((STUDY / "ledger/resources.json").read_bytes())
    last = ledger["invocations"][-1]
    require(
        last["state"] == "active"
        and last["command"] == command(gate_sha, last["id"])
        and last["log"] == f"{len(ledger['invocations']):04d}-{last['id']}.log"
        and last["id"] != MISSING
        and (unit is None or unit == last["id"]),
        "unauthorized release worker invocation",
    )
    require(sys.argv[1:] == command(gate_sha, last["id"])[4:], "process arguments differ from active invocation")
    return last["id"]


def run_worker(gate_sha, unit):
    require_worker(gate_sha, unit)
    from execute import locked_runtime

    locked_runtime()
    _, order = approved(gate_sha)
    rows = inspect_ledger(json.loads((STUDY / "ledger/resources.json").read_bytes()), gate_sha, order)
    require(
        rows[-1]["id"] == unit and rows[-1]["state"] == "active" and not artifact(unit).exists(),
        "duplicate release work",
    )
    if unit == UNSEAL:
        from custody import unseal_release

        unseal_release(gate_sha)
    elif unit == FINALIZE:
        from release_finalize import finalize

        finalize(gate_sha)
    else:
        from scoring import score_run

        return score_run(gate_sha, unit)
    return publish_private(artifact(unit), {"completed": unit, "gateSha256": gate_sha})


def remaining_disk_limits(unit):
    external = 0
    for root in EXTERNAL:
        require(root.is_dir() and root == root.resolve(), "external research storage not found")
        require(shutil.disk_usage(root).free >= resources.FORMAL.reserve, "external free disk limit")
        external += resources.allocated_size(root)
    limits = dataclasses.replace(resources.FORMAL, disk=resources.FORMAL.disk - external)
    return limits, external


def schedule(gate_sha, action):
    from execute import worker_env

    _, order = approved(gate_sha)
    verified_json(RELEASE / "evidence/training-ledger.json", BASELINE)
    os.chdir(FROZEN)
    os.umask(0o077)
    for name in ("private", "private/steps", "private/scores", "private/worker-logs"):
        folder = RELEASE / name
        folder.mkdir(mode=0o700, exist_ok=True)
        require(folder.resolve() == folder and folder.stat().st_mode & 0o077 == 0, "insecure release directory")
    permitted = {UNSEAL} if action == "unseal" else {FINALIZE} if action == "finalize" else set(order[1:-1])
    with locked_history(gate_sha, order) as (ledger, path, lock):
        completed = sum(r.get("exitCode") == 0 for r in ledger["invocations"][HISTORY:])
        remaining = order[completed:]
        if not any(unit in permitted for unit in remaining):
            return
        require(remaining[0] in permitted, "release prerequisite is incomplete")
        for unit in remaining:
            if unit not in permitted:
                break
            while True:
                require(
                    not os.path.lexists(artifact(unit)), "unaccounted output exists; refusing duplicate or overwrite"
                )
                attempts = [r for r in ledger["invocations"][HISTORY:] if r["id"] == unit]
                if attempts:
                    rr = STUDY / "experiment/runs" / unit
                    require(
                        len(attempts) == 1 and len(list(rr.glob("attempt-*"))) == 1,
                        "original retry allowance exhausted",
                    )
                number = len(ledger["invocations"]) + 1
                env = worker_env()
                log = RELEASE / "private/worker-logs" / f"{number:04d}-{unit}.log"
                limits, external = remaining_disk_limits(unit)
                row = resources.supervise(
                    ledger, path, lock, unit, command(gate_sha, unit), root=ROOT, limits=limits, env=env, log=log
                )
                row["externalResearchBytesBefore"] = external
                row["rootResearchDiskAllowanceBytes"] = limits.disk
                resources.write_json(path, ledger)
                # Record the failed technical invocation even if the single retry was exhausted.
                if row.get("exitCode") == 75 and not row.get("stopReason"):
                    require(not os.path.lexists(artifact(unit)), "prior score publication blocks technical retry")
                    verify_artifacts([row], seal=True)
                inspect_ledger(ledger, gate_sha, order)
                if row.get("exitCode") == 75:
                    print(f"{number:04d} {unit} transient I/O; preserving attempt and charge", flush=True)
                    continue
                verify_artifacts([row], seal=True)
                print(f"{number:04d} {unit} completed; charged {row['chargedWallSec']:.6f}s", flush=True)
                break


def record_worker_error(exc, gate_sha, unit):
    # Do not log exception arguments, subprocess output, source text or locals.
    frames = [
        {"module": Path(frame.filename).name, "function": frame.name, "line": frame.lineno}
        for frame in traceback.extract_tb(exc.__traceback__)
    ]
    error_type = type(exc).__name__
    location = f"{frames[-1]['module']}:{frames[-1]['line']}" if frames else "unknown"
    try:
        # An arbitrary direct worker invocation must not be able to create evidence.
        require_worker(gate_sha, unit)
        rows = json.loads((STUDY / "ledger/resources.json").read_bytes())["invocations"]
        path = (RELEASE / "private/worker-logs" / rows[-1]["log"]).with_suffix(".failure.json")
        publish_private(
            path, {"unit": unit, "exceptionClass": error_type, "errno": getattr(exc, "errno", None), "frames": frames}
        )
    except (OSError, ValueError, resources.ResourceStop):
        pass
    print(f"Release worker stopped: {error_type} at {location}", file=sys.stderr, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("unseal", "score", "finalize", "worker"))
    parser.add_argument("--gate-sha256", required=True)
    parser.add_argument("--unit")
    args = parser.parse_args()
    require((args.action == "worker") == (args.unit is not None), "invalid release action arguments")
    if args.action == "worker":
        # Unexpected exceptions may contain a private row: only emit their class at this boundary.
        try:
            digest = run_worker(args.gate_sha256, args.unit)
        except Exception as exc:
            record_worker_error(exc, args.gate_sha256, args.unit)
            raise SystemExit(75 if isinstance(exc, TechnicalScoreError) else 2) from None
        print(json.dumps({"unit": args.unit, "sha256": digest}), flush=True)
    else:
        schedule(args.gate_sha256, args.action)


if __name__ == "__main__":
    main()
