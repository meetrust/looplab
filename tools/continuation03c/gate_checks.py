"""Prelaunch controls for the nine-run continuation. All writable state belongs to a technical fixture."""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[4]
FROZEN = ROOT / "checkout"
EVIDENCE = ROOT / "supplement" / "evidence"
ARCHIVE = ROOT / "delivery" / "stopped-matrix" / "looplab-phase-03c-training-evidence.zip"
MANIFEST = "9593a200f5953a04c571a9b2296e7b82b8ba8ac54318ede1115b776e563c87b5"
sys.path.insert(0, str(FROZEN / "tools/research03c"))
sys.path.insert(0, str(FROZEN / "python/src"))


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write(path, value):
    path.write_text(json.dumps(value, indent=2, sort_keys=True, allow_nan=False) + "\n")


def expected_denial(label, operation, *, match=""):
    from resources import ResourceStop

    try:
        operation()
    except (ValueError, RuntimeError, PermissionError, OSError, ResourceStop) as exc:
        if match and match not in str(exc):
            raise AssertionError(f"{label}: unrelated failure: {exc}") from exc
        return {"case": label, "errorType": type(exc).__name__, "error": str(exc)}
    raise AssertionError(f"Gate did not reject {label}")


def fixture_files(work):
    workspace = work / "queue-fixture"
    return workspace, workspace / "ledger", workspace / "receipts"


def prepare(work):
    workspace, ledger, receipts = fixture_files(work)
    ledger.mkdir(parents=True)
    receipts.mkdir()
    with zipfile.ZipFile(ARCHIVE) as archive:
        manifest = archive.read("experiment/manifest.json")
        assert hashlib.sha256(manifest).hexdigest() == MANIFEST
        (work / "manifest.json").write_bytes(manifest)
        baseline = archive.read("resources/matrix-resources.json")
        (work / "baseline.json").write_bytes(baseline)
        (ledger / "resources.json").write_bytes(baseline)
        order = json.loads(manifest)["runOrder"]
        states = {rid: [] for rid in order}
        for rid in order[:81]:
            path = f"experiment/runs/{rid}/attempt-0001/progress.json"
            states[rid].append(json.loads(archive.read(path)))
    write(workspace / "states.json", states)


def worker(work, run_id):
    """Harmless 50-step progress surrogate. No model or research data is opened."""
    from resources import worker_deadline, write_json

    workspace, ledger, _ = fixture_files(work)
    deadline = worker_deadline(ledger / ".worker.lock")
    current = read(ledger / "resources.json")
    lease = current["invocations"][-1]
    assert lease["id"] == run_id and lease["state"] == "active" and time.monotonic() < deadline
    assert run_id in read(work / "manifest.json")["runOrder"][81:]
    states_path = workspace / "states.json"
    states = read(states_path)
    if not states[run_id]:
        states[run_id] = [
            {
                "committedUpdates": 0,
                "segments": [],
                "status": "pending",
                "checkpoint": None,
            }
        ]
    progress = states[run_id][0]
    start = progress["committedUpdates"]
    assert start in range(0, 300, 50)
    progress["segments"].append({"start": start, "end": start + 50})
    progress.update(
        committedUpdates=start + 50,
        status="validation-complete" if start == 250 else "paused",
    )
    progress["checkpoint"] = {
        "file": "fixture-endpoint",
        "sha256": hashlib.sha256(f"{run_id}-{start + 50}".encode()).hexdigest(),
    }
    write_json(states_path, states)
    print(json.dumps({"pid": os.getpid(), "id": run_id, "fixtureStep": start + 50}))


def advance_fixture(work, chunks):
    import coordinator
    from resources import FORMAL, charged, locked_ledger, supervise

    workspace, ledger_path, receipts = fixture_files(work)
    baseline = read(work / "baseline.json")
    order = read(work / "manifest.json")["runOrder"]
    expected = []
    with locked_ledger(ledger_path, MANIFEST) as (ledger, path, lock):
        coordinator.verify_receipts(receipts, baseline, ledger)
        for _ in range(chunks):
            states = read(workspace / "states.json")
            rid = coordinator.next_run(order, baseline, ledger, states)
            if rid is None:
                break
            number = len(ledger["invocations"]) + 1
            log = workspace / f"{number:04d}-{rid}.log"
            command = [
                sys.executable,
                "-u",
                str(SCRIPT),
                "fixture-worker",
                str(work),
                "--run-id",
                rid,
            ]
            result = supervise(
                ledger,
                path,
                lock,
                rid,
                command,
                root=workspace,
                limits=FORMAL,
                env={"PATH": "/usr/bin:/bin", "PYTHONDONTWRITEBYTECODE": "1"},
                log=log,
            )
            assert result["exitCode"] == 0 and result["stopReason"] is None, (
                result,
                log.read_text(),
            )
            progress = read(workspace / "states.json")[rid][0]
            coordinator.seal_receipt(receipts, ledger, rid, progress)
            expected.append([rid, progress["committedUpdates"]])
        coordinator.verify_receipts(receipts, baseline, ledger)
        return {
            "process": os.getpid(),
            "advanced": expected,
            "globalCharge": charged(ledger),
            "callCount": len(ledger["invocations"]),
        }


def check_locked_data(work):
    import torch
    from looplab.config import TINY
    from looplab.evaluation import evaluate_prompts
    from looplab.model import LoopLM
    from looplab.research_data import LockedTestError, ResearchData

    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    data_dir = work / "visible-fixture"
    data_dir.mkdir()
    with zipfile.ZipFile(ARCHIVE) as archive:
        for name in (
            "vartrack.train.json",
            "vartrack.validation.json",
            "vartrack.manifest.json",
        ):
            (data_dir / name).write_bytes(archive.read("data/" + name))
    m = read(work / "manifest.json")
    data = ResearchData(data_dir, "vartrack", m["dataManifestFileSha256"]["vartrack"])
    model = LoopLM(TINY)
    calls = []
    model.register_forward_pre_hook(lambda *_: calls.append("forward"))
    accesses = []

    def observe(event, args):
        if event == "open" and args and isinstance(args[0], (bytes, str)):
            name = os.fsdecode(args[0])
            if name.endswith((".test.json", ".age", ".agekey")):
                accesses.append(name)
                raise AssertionError("locked dataset read attempted")

    sys.addaudithook(observe)
    rows = []
    for label, func in (
        ("locked samples", lambda: data.samples("test")),
        ("locked evaluation batch", lambda: next(data.evaluation_batches("test", 2))),
        ("locked evaluator", lambda: evaluate_prompts(model, data, "test")),
    ):
        case = expected_denial(label, func, match="locked")
        assert case["errorType"] == LockedTestError.__name__
        rows.append(case)
    assert not calls and not accesses
    return {
        "denials": rows,
        "modelForwardCalls": len(calls),
        "testFileOpenCalls": len(accesses),
    }


def frozen_smoke(work):
    from gate_smoke import harness

    records = []
    harness(work / "frozen-training-smoke", records)
    assert {row["gate"] for row in records} == {
        "checkpoint-sigterm-resume",
        "deadline-resume",
        "no-duplicate-logical-run",
        "cross-process-cumulative-resources",
        "retry-limit",
    }
    return records


def hold_lock(work):
    from resources import locked_ledger

    _, ledger_path, _ = fixture_files(work)
    with locked_ledger(ledger_path, MANIFEST):
        (work / "lock-held").touch(exist_ok=False)
        cutoff = time.monotonic() + 30
        while not (work / "release-lock").exists():
            if time.monotonic() >= cutoff:
                raise TimeoutError("concurrency fixture did not release its hold")
            time.sleep(0.03)


def lock_probe(work):
    from resources import locked_ledger

    _, ledger_path, _ = fixture_files(work)

    def try_lock():
        with locked_ledger(ledger_path, MANIFEST):
            pass

    return expected_denial("second simultaneous supervisor", try_lock, match="another worker or supervisor")


def subprocess_env():
    return {
        "PATH": "/usr/bin:/bin:/opt/homebrew/bin",
        "PYTHONPATH": str(FROZEN / "python/src"),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTORCH_ENABLE_MPS_FALLBACK": "0",
        "OMP_NUM_THREADS": "1",
        "VECLIB_MAXIMUM_THREADS": "1",
    }


def invoke(work, action, *options):
    log = work / (action + ".log")
    command = [sys.executable, "-u", str(SCRIPT), action, str(work), *options]
    with log.open("x") as stream:
        process = subprocess.run(
            command,
            cwd=FROZEN,
            env=subprocess_env(),
            stdout=stream,
            stderr=subprocess.STDOUT,
            timeout=180,
            check=False,
        )
    record = {
        "argv": command,
        "cwd": str(FROZEN),
        "exitCode": process.returncode,
        "log": log.name,
        "logSha256": digest(log),
    }
    with (work / "commands.ndjson").open("a") as stream:
        stream.write(json.dumps(record) + "\n")
    if process.returncode:
        raise RuntimeError(f"{action} failed; see {log}")
    return read(work / (action + ".json"))


def check_queue_denials(work):
    import coordinator

    workspace, _, receipts = fixture_files(work)
    states = read(workspace / "states.json")
    order = read(work / "manifest.json")["runOrder"]
    baseline = read(work / "baseline.json")
    settled = read(workspace / "ledger/resources.json")
    assert coordinator.next_run(order, baseline, settled, states) is None
    tests = []
    for label, forbidden_id in (
        ("completed historical run cannot be rescheduled", order[0]),
        ("resource-terminated run cannot be rescheduled", order[80]),
        ("skipping the first authorized run is rejected", order[82]),
    ):
        changed = copy.deepcopy(settled)
        changed["invocations"][484].update(id=forbidden_id, log=f"0485-{forbidden_id}.log")
        tests.append(
            expected_denial(
                label,
                lambda snapshot=changed: coordinator.next_run(order, baseline, snapshot, states),
            )
        )
    changed = copy.deepcopy(settled)
    changed["invocations"][483]["chargedWallSec"] -= 1
    tests.append(
        expected_denial(
            "historic charge mutation",
            lambda: coordinator.next_run(order, baseline, changed, states),
        )
    )
    changed = {"binding": settled["binding"], "invocations": []}
    tests.append(
        expected_denial(
            "ledger reset",
            lambda: coordinator.next_run(order, baseline, changed, states),
        )
    )
    changed = copy.deepcopy(settled)
    changed["invocations"][484]["state"] = "interrupted-reservation"
    tests.append(
        expected_denial(
            "another interrupted lease stops scheduling",
            lambda: coordinator.next_run(order, baseline, changed, states),
        )
    )
    changed = copy.deepcopy(settled)
    changed["invocations"][484]["chargedWallSec"] = 241
    tests.append(
        expected_denial(
            "per-run budget excess",
            lambda: coordinator.next_run(order, baseline, changed, states),
        )
    )
    changed = copy.deepcopy(settled)
    changed["invocations"][484]["chargedWallSec"] /= 2
    tests.append(
        expected_denial(
            "lowering a settled suffix charge",
            lambda: coordinator.verify_receipts(receipts, baseline, changed),
        )
    )
    changed_states = copy.deepcopy(states)
    changed_states[order[81]].append(copy.deepcopy(states[order[81]][0]))
    tests.append(
        expected_denial(
            "unauthorized additional attempt",
            lambda: coordinator.next_run(order, baseline, settled, changed_states),
        )
    )
    open_root = work / "open-reservation-fixture"
    open_root.mkdir()
    original_sha = digest(workspace / "ledger/resources.json")
    for label, rid, reserve in (
        ("wrong queue head in open reservation", order[82], 10),
        ("closed historical run in open reservation", order[80], 10),
        ("excessive pending reservation", order[81], 241),
    ):
        candidate = copy.deepcopy(baseline)
        row = {
            "id": rid,
            "state": "active",
            "reservedWallSec": reserve,
            "log": f"0485-{rid}.log",
        }
        candidate["invocations"].append(row)
        tests.append(
            expected_denial(
                label,
                lambda snapshot=candidate: coordinator.verify_open_reservation(baseline, snapshot, open_root),
            )
        )
    legitimate = copy.deepcopy(baseline)
    command_script = FROZEN / "tools/research03c/execute.py"
    rid = order[81]
    legitimate["invocations"].append(
        {
            "id": rid,
            "state": "active",
            "reservedWallSec": 10,
            "command": coordinator.worker_command(command_script, workspace, rid),
            "log": f"0485-{rid}.log",
        }
    )
    coordinator.verify_worker_commands(legitimate, command_script, workspace)
    coordinator.verify_open_reservation(baseline, legitimate, open_root)
    legitimate["invocations"][-1]["command"][-1] = order[80]
    tests.append(
        expected_denial(
            "worker argv targets different run",
            lambda: coordinator.verify_worker_commands(legitimate, command_script, workspace),
        )
    )
    assert digest(workspace / "ledger/resources.json") == original_sha
    return tests


def check_approval(work):
    import coordinator

    approval = work / "approval-fixture"
    approval.mkdir()
    tests = []
    # The fixture contains detached public approvals and commitments, never private custody data.
    for name in (
        "approval.md",
        "approval-draft.md",
        "decision.json",
        "baseline-ledger.json",
        "baseline-states.json",
    ):
        shutil.copyfile(EVIDENCE / name, approval / name)
    coordinator.verify_decision(approval)
    for name in ("approval.md", "approval-draft.md", "decision.json"):
        path = approval / name
        original = path.read_bytes()
        path.unlink()
        tests.append(expected_denial("missing " + name, lambda: coordinator.verify_decision(approval)))
        if name == "decision.json":
            modified = json.loads(original)
            modified["approvedRunIds"] = ["parens-data-A_dense-s2"]
            modified["checkpointSha256"] = "0" * 64
            write(path, modified)
        else:
            path.write_bytes(original + b"\nextension to unauthorized scope\n")
        tests.append(expected_denial("modified " + name, lambda: coordinator.verify_decision(approval)))
        path.write_bytes(original)
    changed_manifest = work / "changed-manifest.json"
    manifest = read(work / "manifest.json")
    manifest["runOrder"][81], manifest["runOrder"][82] = (
        manifest["runOrder"][82],
        manifest["runOrder"][81],
    )
    write(changed_manifest, manifest)
    coordinator.verify_manifest(work / "manifest.json")
    tests.append(
        expected_denial(
            "wrong formal manifest/order",
            lambda: coordinator.verify_manifest(changed_manifest),
        )
    )
    gate = approval / "gate-attestation.json"
    write(gate, {"status": "blocked", "manifestSha256": MANIFEST, "testRelease": "locked"})
    tests.append(
        expected_denial(
            "incorrect gate receipt SHA",
            lambda: coordinator.verify_authority(approval, "0" * 64, work),
            match="SHA-256",
        )
    )
    tests.append(
        expected_denial(
            "gate receipt declares blocked",
            lambda: coordinator.verify_authority(approval, digest(gate), work),
        )
    )
    return tests


def check_history(work):
    import coordinator

    order = read(work / "manifest.json")["runOrder"]
    baseline = read(EVIDENCE / "baseline-states.json")
    coordinator.verify_history(ROOT / "study", order, baseline)
    # Copy just the stopped run, and put the closed directory under its actual name in the fixture.
    fixture = work / "tampered-checkpoint"
    rid = order[80]
    original = ROOT / "study/experiment/runs" / rid
    target = fixture / "experiment/runs" / rid
    shutil.copytree(original, target)
    entries = {name: {} for name in order}
    for old in order[:80]:
        reference = ROOT / "study/experiment/runs" / old / "attempt-0001/progress.json"
        copied = fixture / "experiment/runs" / old / "attempt-0001/progress.json"
        copied.parent.mkdir(parents=True)
        shutil.copyfile(reference, copied)
        entries[old] = {"attempt-0001/progress.json": baseline[old]["attempt-0001/progress.json"]}
    entries[rid] = baseline[rid]
    coordinator.verify_history(fixture, order, entries)
    checkpoint = target / "attempt-0001/checkpoint-a.pt"
    before = digest(checkpoint)
    with checkpoint.open("r+b") as output:
        first = output.read(1)
        output.seek(0)
        output.write(bytes([first[0] ^ 1]))
    after = digest(checkpoint)
    assert before != after and before == digest(original / "attempt-0001/checkpoint-a.pt")
    result = expected_denial(
        "protected step-150 checkpoint changed",
        lambda: coordinator.verify_history(fixture, order, entries),
    )
    return {"case": result, "acceptedSha256": before, "rejectedSha256": after}


def check_host(work):
    from resources import FORMAL, Limits, host_snapshot

    snapshot = host_snapshot(work, FORMAL)
    failures = [
        expected_denial(
            "insufficient free disk",
            lambda: host_snapshot(work, Limits(5, 5, FORMAL.disk, reserve=1 << 60)),
        ),
        expected_denial("research storage exhausted", lambda: host_snapshot(work, Limits(5, 5, 1))),
    ]
    # Exercise the unchanged host gate with controlled host command responses.
    from unittest.mock import patch

    import resources

    for name, memory, power, thermal in (
        ("memory below 25 percent", 24, "AC Power", 0),
        ("thermal serious", 90, "AC Power", 2),
        ("thermal critical", 90, "AC Power", 3),
        ("thermal unknown", 90, "AC Power", 4),
        ("battery power", 90, "Battery Power", 0),
    ):
        responses = [
            f"System-wide memory free percentage: {memory}%",
            f"Now drawing from '{power}'",
            str(thermal),
        ]
        with patch.object(resources, "query", side_effect=responses):
            failures.append(
                expected_denial(
                    "fixture telemetry: " + name,
                    lambda: host_snapshot(work, FORMAL),
                    match="host/resource limit reached",
                )
            )
    budget_fixture = work / "settlement-fixture"
    budget_fixture.mkdir()
    with zipfile.ZipFile(ARCHIVE) as archive:
        (budget_fixture / "resources.json").write_bytes(archive.read("independent/recovery-before/resources.json"))
    with resources.locked_ledger(budget_fixture, MANIFEST) as (ledger, ledger_file, fd):
        assert digest(ledger_file) == digest(work / "baseline.json")
        stopped = ledger["invocations"][-1]["id"]
        assert resources.charged(ledger, stopped) == 240
        for label, rid, limits in (
            ("single-run 240 seconds exhausted", stopped, FORMAL),
            (
                "global wall budget exhausted",
                "fixture",
                Limits(resources.charged(ledger), 240, FORMAL.disk),
            ),
        ):

            def forbidden_call(rid=rid, limits=limits):
                resources.supervise(
                    ledger,
                    ledger_file,
                    fd,
                    rid,
                    ["/usr/bin/false"],
                    root=budget_fixture,
                    log=budget_fixture / "forbidden.log",
                    env={},
                    limits=limits,
                )

            failures.append(expected_denial(label, forbidden_call, match="no active wall-clock budget remains"))
        assert not (budget_fixture / "forbidden.log").exists() and digest(ledger_file) == digest(work / "baseline.json")
    recovered_sha = digest(ledger_file)
    rss_fixture = work / "rss-fixture"
    with resources.locked_ledger(rss_fixture, "technical-rss", initialize=True) as (
        ledger,
        ledger_file,
        fd,
    ):
        measured = resources.supervise(
            ledger,
            ledger_file,
            fd,
            "rss-probe",
            [sys.executable, "-c", "import time; time.sleep(5)"],
            root=rss_fixture,
            log=rss_fixture / "rss-probe.log",
            env=subprocess_env(),
            limits=Limits(10, 10, FORMAL.disk, rss=1),
        )
        assert measured["stopReason"].startswith("worker RSS limit reached:") and measured["peakSampledRssBytes"] >= 1
        failures.append(
            {
                "case": "sampled RSS exceeds configured technical limit",
                "stopReason": measured["stopReason"],
                "peakSampledRssBytes": measured["peakSampledRssBytes"],
                "exitCode": measured["exitCode"],
            }
        )
    return {
        "snapshot": snapshot,
        "denials": failures,
        "recoveredLedgerSha256": recovered_sha,
    }


def launch_gate(work):
    work.mkdir(parents=True, mode=0o700, exist_ok=False)
    prepare(work)
    records = {}
    records["frozenSupervisor"] = invoke(work, "frozen-smoke")
    records["testLock"] = invoke(work, "locked-data")
    records["resourceGate"] = invoke(work, "host")
    records["authority"] = invoke(work, "approval")
    records["protectedHistory"] = invoke(work, "history")
    initial_bytes = digest(work / "queue-fixture/ledger/resources.json")
    hold_command = [sys.executable, "-u", str(SCRIPT), "hold-lock", str(work)]
    with (work / "hold-lock.log").open("x") as log:
        holding = subprocess.Popen(
            hold_command,
            stdout=log,
            stderr=subprocess.STDOUT,
            cwd=FROZEN,
            env=subprocess_env(),
        )
        try:
            cutoff = time.monotonic() + 20
            while not (work / "lock-held").is_file() and time.monotonic() < cutoff:
                if holding.poll() is not None:
                    raise RuntimeError("concurrency holder exited before obtaining the inherited lock")
                time.sleep(0.03)
            assert (work / "lock-held").is_file()
            records["concurrency"] = invoke(work, "lock-probe")
        finally:
            (work / "release-lock").touch()
            status = holding.wait(timeout=10)
        assert status == 0
    assert digest(work / "queue-fixture/ledger/resources.json") == initial_bytes
    records["concurrency"]["holderArgv"] = hold_command
    records["concurrency"]["holderExit"] = status
    phases = [
        invoke(work, "queue-first", "--chunks", "2"),
        invoke(work, "queue-restart", "--chunks", "52"),
        invoke(work, "queue-duplicate", "--chunks", "1"),
    ]
    order = read(work / "manifest.json")["runOrder"]
    expected = [[rid, step] for rid in order[81:] for step in range(50, 301, 50)]
    assert [row for phase in phases for row in phase["advanced"]] == expected
    assert len({phase["process"] for phase in phases}) == 3
    assert [phase["callCount"] for phase in phases] == [486, 538, 538]
    assert phases[0]["globalCharge"] < phases[1]["globalCharge"] == phases[2]["globalCharge"]
    records["queueAdvances"] = phases
    records["queueDenials"] = invoke(work, "queue-negatives")
    write(
        work / "passed.json",
        {
            "gateSourceSha256": digest(SCRIPT),
            "coordinatorSha256": digest(SCRIPT.with_name("coordinator.py")),
            "manifestSha256": MANIFEST,
            "scope": "isolated multi-process technical fixtures",
            "status": "passed",
            "cases": sorted(records),
            "results": records,
        },
    )
    return {
        "passedFile": str(work / "passed.json"),
        "sha256": digest(work / "passed.json"),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action",
        choices=(
            "verify",
            "frozen-smoke",
            "locked-data",
            "fixture-worker",
            "hold-lock",
            "lock-probe",
            "queue-first",
            "queue-restart",
            "queue-duplicate",
            "queue-negatives",
            "approval",
            "history",
            "host",
        ),
    )
    parser.add_argument("output", type=Path)
    parser.add_argument("--run-id")
    parser.add_argument("--chunks", type=int)
    args = parser.parse_args()
    work = args.output.resolve()
    if not __debug__ or work.parent != (EVIDENCE / "gate-tests").resolve():
        parser.error("checks require Python assertions and an isolated continuation gate-tests child directory")
    if args.action == "verify":
        print(json.dumps(launch_gate(work)))
    elif args.action == "fixture-worker":
        worker(work, args.run_id)
    elif args.action == "hold-lock":
        hold_lock(work)
    else:
        actions = {
            "frozen-smoke": frozen_smoke,
            "locked-data": check_locked_data,
            "lock-probe": lock_probe,
            "queue-negatives": check_queue_denials,
            "approval": check_approval,
            "history": check_history,
            "host": check_host,
        }
        value = (
            advance_fixture(work, args.chunks)
            if args.action.startswith("queue-") and args.action != "queue-negatives"
            else actions[args.action](work)
        )
        write(work / (args.action + ".json"), value)
        print(json.dumps(value))


if __name__ == "__main__":
    main()
