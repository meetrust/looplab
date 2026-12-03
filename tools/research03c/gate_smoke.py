"""独立进程的资源负例与正式数据承诺校验。"""

from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from functools import partial
from itertools import pairwise
from pathlib import Path

import torch
from execute import APPROVED_PLAN_SHA, AUTHORIZATION, BOOT_GATES, SOURCE, worker_env
from looplab.checkpoint import read_checkpoint
from looplab.config import TINY
from looplab.evaluation import evaluate_prompts
from looplab.experiment_plan import _advance_run, _lock, _manifest, _state, freeze, invocation_deadline, read_json
from looplab.model import LoopLM
from looplab.research_data import ResearchData, checked_bytes, encode_json, split_commit
from looplab.runner import _sha256, _tensor_comparison
from resources import GIB, Limits, charged, locked_ledger, supervise, worker_deadline, write_json

SCRIPT = Path(__file__).resolve()
RUN = "smoke-D_loop_moe-s3"
LIMITS = Limits(120, 45, GIB)


def worker(root, expected, behavior, retry=None):
    worker_deadline(root / "ledger" / ".worker.lock")
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    torch.use_deterministic_algorithms(True)

    def wait_for_signal(_data, _action, _step):
        if behavior == "wait":
            (root / "worker.pid").write_text(str(os.getpid()))
            time.sleep(20)
        return None

    def unavailable(failed_task, context):
        return (root / "unavailable-filesystem").open("rb")

    kwargs = {"open_data": unavailable} if behavior == "io-error" else {}
    try:
        with invocation_deadline(30), _lock(root / "experiment"):
            manifest = _manifest(root / "experiment", expected)
            result = _advance_run(
                root / "experiment",
                manifest,
                RUN,
                1,
                LIMITS.reserve,
                retry,
                behavior,
                before_chunk=wait_for_signal,
                max_attempts=2,
                **kwargs,
            )
    except KeyboardInterrupt:
        return 130
    return 0 if result["status"] in {"paused", "blocked", "completed"} else 2


def one_call(root, expected, behavior, *, cap=None, retry=None):
    with locked_ledger(root / "ledger", expected) as (ledger, path, lock):
        number = len(ledger["invocations"]) + 1
        command = [sys.executable, "-u", str(SCRIPT), "worker", str(root), expected, behavior]
        if retry:
            command.extend(["--retry", retry])
        result = supervise(
            ledger,
            path,
            lock,
            RUN,
            command,
            root=root,
            limits=LIMITS,
            env=worker_env(),
            log=root / f"worker-{number}.log",
            invocation_cap=cap,
        )
        return {"result": result, "cumulative": charged(ledger), "invocations": len(ledger["invocations"])}


def harness(root: Path, negatives: list[dict]) -> None:
    base = TINY.with_(context=48)
    fixed = {
        "experimentId": "c09-real-control",
        "purpose": "technical-smoke",
        "dataProfile": "task-data-v2-default",
        "threads": 1,
        "checkpointEvery": 1,
        "cohorts": [
            {
                "id": "smoke",
                "task": "vartrack",
                "mode": "standalone",
                "base": base.to_dict(),
                "training": {"steps": 3, "warmup": 1, "eval_every": 2, "batch_size": 2, "device": "cpu"},
                "seeds": [3],
                "controlSeeds": [],
            }
        ],
    }

    def initialize(directory):
        sha = freeze(directory / "experiment", fixed)
        with locked_ledger(directory / "ledger", sha, initialize=True):
            pass
        return sha

    def call(directory, sha, behavior="normal", *options):
        command = [sys.executable, "-u", str(SCRIPT), "supervise", str(directory), sha, behavior, *options]
        process = subprocess.run(command, env=worker_env(), capture_output=True, text=True, timeout=40, check=True)
        return json.loads(process.stdout)

    sha = initialize(root)
    directory = root / "experiment" / "runs" / RUN / "attempt-0001"
    initial = call(root, sha)
    assert _state(directory)["committedUpdates"] == 1
    marker = root / "worker.pid"
    injected = []

    def signal_running_worker():
        cutoff = time.monotonic() + 8
        while not marker.is_file() and time.monotonic() < cutoff:
            time.sleep(0.01)
        if marker.is_file():
            os.kill(int(marker.read_text()), signal.SIGTERM)
            injected.append(True)

    sender = threading.Thread(target=signal_running_worker)
    sender.start()
    terminated = call(root, sha, "wait")
    sender.join()
    assert injected and terminated["result"]["exitCode"] == 130
    assert _state(directory)["status"] == "paused" and _state(directory)["committedUpdates"] == 1
    timed = call(root, sha, "wait", "--cap", "3")
    assert timed["result"]["stopReason"] == "wall-clock deadline reached"
    assert _state(directory)["committedUpdates"] == 1 and _state(directory)["status"] == "paused"
    step2 = call(root, sha)
    end = call(root, sha)
    progress = _state(directory)
    assert progress["status"] == "completed" and progress["committedUpdates"] == 3
    times = [entry["cumulative"] for entry in (initial, terminated, timed, step2, end)]
    assert all(before < after for before, after in pairwise(times))
    assert end["invocations"] == 5
    checkpoint = read_checkpoint(directory / progress["checkpoint"]["file"])
    uninterrupted_path = root / "continuous.pt"
    from looplab.data import TaskDataV2
    from looplab.train import TrainConfig, train

    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    torch.use_deterministic_algorithms(True)
    train(
        base,
        TaskDataV2("vartrack", 48),
        TrainConfig(**_manifest(root / "experiment", sha)["runs"][RUN]["training"]),
        checkpoint=uninterrupted_path,
    )
    continuous = read_checkpoint(uninterrupted_path)
    assert all(_tensor_comparison(checkpoint[key], continuous[key])["exact"] for key in ("model", "optimizer", "rng"))
    before = _sha256(directory / "progress.json")
    duplicate = call(root, sha)
    assert duplicate["result"]["exitCode"] == 0 and before == _sha256(directory / "progress.json")
    assert len(list(directory.parent.glob("attempt-*"))) == 1

    failed_root = root / "failed-retry-smoke"
    failed_sha = initialize(failed_root)
    first = call(failed_root, failed_sha, "io-error")
    retry = call(failed_root, failed_sha, "io-error", "--retry", "missing smoke input file")
    rejected = call(failed_root, failed_sha, "io-error", "--retry", "repeat smoke input I/O error")
    assert first["result"]["exitCode"] == retry["result"]["exitCode"] == 2
    assert rejected["result"]["exitCode"] != 0
    run_root = failed_root / "experiment" / "runs" / RUN
    assert len(list(run_root.glob("attempt-*"))) == 2
    assert "technical attempt number" in (failed_root / rejected["result"]["log"]).read_text()
    negatives.extend(
        [
            {
                "gate": "checkpoint-sigterm-resume",
                "sigtermExit": 130,
                "safeStep": 1,
                "recoveredStep": 3,
                "continuousExact": True,
            },
            {
                "gate": "deadline-resume",
                "limitSec": 3,
                "exit": timed["result"]["exitCode"],
                "safeStep": 1,
                "recoveredStep": 3,
            },
            {"gate": "no-duplicate-logical-run", "step": 3, "unchangedProgressFileSha256": before},
            {
                "gate": "cross-process-cumulative-resources",
                "activeWallSec": end["cumulative"],
                "invocations": end["invocations"],
                "chargedFailedAttempt": retry["cumulative"],
            },
            {"gate": "retry-limit", "actualFailedAttempts": 2, "additionalAttemptRejected": True},
        ]
    )


def reject(records, label, action, match):
    try:
        action()
    except (ValueError, OSError) as error:
        if match not in str(error):
            raise
        records.append({"case": label, "error": str(error)})
    else:
        raise AssertionError(f"negative case unexpectedly passed: {label}")


def data_negatives(study, custody, replay, records):
    directory = study / "data"
    assert sorted(p.name for p in directory.iterdir()) == sorted(p.name for p in replay.iterdir())
    assert all(file.read_bytes() == (replay / file.name).read_bytes() for file in directory.iterdir())
    records.append({"gate": "data-dual-process-byte-identical", "files": len(list(directory.iterdir()))})
    commitments = read_json(custody / "integrity.json")["body"]
    evidence = read_json(directory / "verification.json")
    reference = ResearchData(directory, "vartrack", evidence["tasks"]["vartrack"]["manifestFileSha256"])
    denied = []
    reject(denied, "samples test", lambda: reference.samples("test"), "locked")
    reject(denied, "test batches", lambda: next(reference.evaluation_batches("test", 2)), "locked")
    reject(denied, "actual evaluator test", lambda: evaluate_prompts(LoopLM(TINY), reference, "test"), "locked")
    assert "rows" not in reference.manifest["splits"]["test"]
    assert not list(directory.glob("*.test.*"))
    records.append({"gate": "formal-test-entry-rejected", "cases": denied})

    with tempfile.TemporaryDirectory(dir=study / "gates") as temp:
        scratch = Path(temp)
        identity = scratch / "negative-identity.agekey"
        subprocess.run(["/opt/homebrew/bin/age-keygen", "-o", str(identity)], check=True, capture_output=True)
        for task, commitment in commitments.items():
            ciphertext = custody / f"{task}.test.json.age"
            digest = commitment["encryptedFileSha256"]
            blob = checked_bytes(ciphertext, digest)
            test_meta = read_json(directory / f"{task}.manifest.json")["splits"]["test"]
            assert commitment["plaintextFileSha256"] == test_meta["fileSha256"]
            mutated = scratch / "altered.age"
            mutated.write_bytes(blob[:-1] + bytes([blob[-1] ^ 1]))
            reject(denied := [], f"{task} altered test ciphertext", partial(checked_bytes, mutated, digest), "SHA-256")
            wrong = subprocess.run(
                ["/opt/homebrew/bin/age", "-d", "-i", str(identity), str(ciphertext)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                text=True,
            )
            assert wrong.returncode and "no identity matched" in wrong.stderr
            records.append({"task": task, "failedUnrelatedIdentity": wrong.returncode, "tamperCase": denied[0]})
        for item in directory.glob("vartrack.*.json"):
            shutil.copyfile(item, scratch / item.name)
        manifest_path = scratch / "vartrack.manifest.json"
        baseline = manifest_path.read_bytes()
        train_path = scratch / "vartrack.train.json"
        train_base = train_path.read_bytes()
        cases = []
        reject(cases, "bad external manifest SHA", lambda: ResearchData(scratch, "vartrack", "0" * 64), "SHA-256")
        for key, name, match in (
            ("context", "context too short", "context"),
            ("policySha256", "unauthorized quotas", "quota"),
            ("tokenizer", "tokenizer altered", "tokenizer"),
        ):
            manifest = json.loads(baseline)
            manifest[key] = 42
            manifest_path.write_bytes(encode_json(manifest))
            reject(cases, name, lambda: ResearchData(scratch, "vartrack", _sha256(manifest_path)), match)
        for name, match in (
            ("ordered rows moved", "SHA-256"),
            ("research quota shortfall", "stratum quotas"),
            ("scientific answer tamper", "oracle disagrees"),
        ):
            manifest = json.loads(baseline)
            rows = json.loads(train_base)
            if name == "ordered rows moved":
                rows[0], rows[1] = rows[1], rows[0]
            elif name == "research quota shortfall":
                rows.pop()
            else:
                rows[0]["answer"] = str((int(rows[0]["answer"]) + 1) % 10)
            train_path.write_bytes(encode_json(rows))
            if name != "ordered rows moved":
                manifest["splits"]["train"].update(
                    count=len(rows), fileSha256=_sha256(train_path), fingerprint=split_commit(rows)
                )
            manifest_path.write_bytes(encode_json(manifest))
            reject(cases, name, lambda: ResearchData(scratch, "vartrack", _sha256(manifest_path)), match)
        train_path.write_bytes(train_base)
        validation_path = scratch / "vartrack.validation.json"
        validation_rows = read_json(validation_path)
        validation_rows[0] = json.loads(train_base)[0]
        validation_path.write_bytes(encode_json(validation_rows))
        manifest = json.loads(baseline)
        manifest["splits"]["validation"].update(
            fileSha256=_sha256(validation_path), fingerprint=split_commit(validation_rows)
        )
        manifest_path.write_bytes(encode_json(manifest))
        reject(
            cases,
            "train/validation overlap",
            lambda: ResearchData(scratch, "vartrack", _sha256(manifest_path)),
            "prompts overlap",
        )
        records.append({"gate": "data-and-tokenizer-negative-cases", "cases": cases})
    records.extend([{"gate": "workspace-test-access-denied"}, {"gate": "tampered-test-rejected"}])


def reference_proof(reference: Path, records: list[dict]) -> None:
    compare = read_json(reference / "reference-compare.json")
    assert compare["modelParameters"] == 8_396_034 and compare["changedKeys"] and compare["changedFromPausedKeys"]
    assert all(row["exact"] for row in compare["equalTensors"].values())
    for name in ("pause", "resume", "full"):
        process = read_json(reference / f"{name}-process.json")
        assert process["threads"] == [1, 1] and process["deterministic"] and process["peakRssBytes"] < 4 * GIB
        actual = read_json(reference / name / "run.json")
        assert _sha256(reference / name / "model.pt") == compare["checkpointSha256"][name]
        history = actual["history"]
        assert all(
            len(history[field]) == (2 if name == "pause" else 3) and all(math.isfinite(x) for x in history[field])
            for field in ("train_loss", "aux_loss", "objective", "grad_norm")
        )
    records.append({"gate": "reference-checkpoint-compare", "parameters": compare["modelParameters"]})


def run_gate(study, custody, replay, reference, prereg, custody_receipt):
    gates = study / "gates"
    gates.mkdir()
    records = []
    torch.set_num_threads(1)
    data_negatives(study, custody, replay, records)
    reference_proof(reference, records)
    smoke = gates / "smoke"
    harness(smoke, records)
    command = [sys.executable, str(SOURCE / "tools/research03c/execute.py"), "run", str(smoke), "--manifest-sha256"]
    rejected = []
    for expected in ("0" * 64, _sha256(smoke / "experiment" / "manifest.json")):
        result = subprocess.run([*command, expected], env=worker_env(), capture_output=True, text=True)
        assert result.returncode == 2
        rejected.append(result.stderr.strip())
    assert "SHA-256" in rejected[0] and "formal validation-only manifest required" in rejected[1]
    result = subprocess.run(
        [sys.executable, str(SOURCE / "tools/research03c/execute.py"), "freeze", str(study)],
        env=worker_env(),
        capture_output=True,
        text=True,
    )
    assert result.returncode == 2 and "requires the approved plan and launch authority" in result.stderr
    records.append({"gate": "wrong-or-unapproved-manifest", "cases": [*rejected, result.stderr.strip()]})
    observed = {row["gate"]: True for row in records if "gate" in row}
    assert observed == dict.fromkeys(BOOT_GATES, True)
    write_json(gates / "observed.json", {"records": records})
    write_json(gates / "custody.json", read_json(custody_receipt))
    write_json(
        study / "launch-authorization.json",
        {
            "authorization": AUTHORIZATION,
            "workspace": str(study),
            "planSha256": APPROVED_PLAN_SHA,
            "preregistrationSha256": _sha256(prereg),
            "formalTestRelease": "locked",
            "gates": observed,
            "evidenceSha256": {name: _sha256(gates / name) for name in ("observed.json", "custody.json")},
        },
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("verify", "supervise", "worker"))
    parser.add_argument("root", type=Path)
    parser.add_argument("manifest", nargs="?")
    parser.add_argument("behavior", nargs="?")
    parser.add_argument("--retry")
    parser.add_argument("--cap", type=float)
    parser.add_argument("--custody", type=Path)
    parser.add_argument("--replay", type=Path)
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--prereg", type=Path)
    parser.add_argument("--custody-receipt", type=Path)
    args = parser.parse_args()
    if args.command == "worker":
        raise SystemExit(worker(args.root, args.manifest, args.behavior, args.retry))
    if args.command == "supervise":
        print(json.dumps(one_call(args.root, args.manifest, args.behavior, cap=args.cap, retry=args.retry)))
        return
    run_gate(args.root.resolve(), args.custody, args.replay, args.reference, args.prereg, args.custody_receipt)


if __name__ == "__main__":
    main()
