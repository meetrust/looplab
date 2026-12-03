"""PHASE 03-C 预注册矩阵的 validation-only 执行入口。"""

from __future__ import annotations

import argparse
import os
import platform
import resource
import shlex
import signal
import subprocess
import sys
import time
from pathlib import Path

import numpy
import torch
from analysis import vartrack_baselines
from looplab.data import TaskDataV2
from looplab.experiment_plan import (
    _advance_run,
    _attempts,
    _compile_plan,
    _lock,
    _manifest,
    _publish_manifest,
    _source_record,
    _state,
    read_json,
)
from looplab.research_data import BASELINE, CONTEXT, PROFILE, TASKS, ResearchData, checked_bytes
from looplab.runner import _sha256
from resources import (
    FORMAL,
    ResourceStop,
    charged,
    host_snapshot,
    locked_ledger,
    supervise,
    worker_deadline,
    write_json,
)

SOURCE = Path(__file__).resolve().parents[2]
THIS = Path(__file__).resolve()
APPROVED_PLAN_SHA = "dacfe6c1048a542f96cfd10bf909a7b213198104596d22eb53a5724f1c1ac00d"
AUTHORIZATION = "2026-12-03-main-chat-phase-03c-training-and-validation"
VALIDATED = "validation-complete"
BOOT_GATES = (
    "workspace-test-access-denied",
    "tampered-test-rejected",
    "data-dual-process-byte-identical",
    "reference-checkpoint-compare",
    "checkpoint-sigterm-resume",
    "deadline-resume",
    "no-duplicate-logical-run",
    "cross-process-cumulative-resources",
    "retry-limit",
    "wrong-or-unapproved-manifest",
    "formal-test-entry-rejected",
    "data-and-tokenizer-negative-cases",
)


def git(*args: str) -> str:
    return subprocess.check_output(["git", "-C", str(SOURCE), *args], text=True).strip()


def locked_runtime() -> dict:
    torch.set_num_threads(1)
    if torch.get_num_interop_threads() != 1:
        torch.set_num_interop_threads(1)
    torch.use_deterministic_algorithms(True)
    actual = {
        "device": "cpu",
        "dtype": str(torch.get_default_dtype()),
        "python": platform.python_version(),
        "torch": str(torch.__version__),
        "numpy": str(numpy.__version__),
        "threads": torch.get_num_threads(),
        "interopThreads": torch.get_num_interop_threads(),
        "deterministic": torch.are_deterministic_algorithms_enabled(),
        "mpsFallback": os.environ.get("PYTORCH_ENABLE_MPS_FALLBACK"),
        "platform": platform.platform(),
        "pythonLockSha256": _sha256(SOURCE / "python" / "uv.lock"),
    }
    expected = ("torch.float32", "3.13.18", "2.15.0", "2.5.5", 1, 1, True, "0")
    measured = tuple(
        actual[key]
        for key in ("dtype", "python", "torch", "numpy", "threads", "interopThreads", "deterministic", "mpsFallback")
    )
    if expected != measured:
        raise ValueError(f"unapproved formal runtime: {actual}")
    return actual


def source_record() -> dict:
    record = {
        **_source_record(),
        "tree": git("rev-parse", "HEAD^{tree}"),
        "executionFiles": {
            path.relative_to(SOURCE).as_posix(): _sha256(path)
            for path in sorted(
                [
                    *THIS.parent.glob("*.py"),
                    SOURCE / "docs" / "phase-03c-training-protocol.md",
                    SOURCE / "python" / "uv.lock",
                ]
            )
        },
    }
    if record["dirty"]:
        raise ValueError("formal source tree is dirty")
    return record


def open_data(workspace: Path, manifests: dict[str, str], task: str, context: int) -> ResearchData:
    if context != CONTEXT:
        raise ValueError("formal research only permits context N=48")
    return ResearchData(workspace / "data", task, manifests[task])


def _require_enrollment(workspace: Path, raw_sha: str | None) -> dict:
    path = workspace / "launch-authorization.json"
    if not raw_sha:
        raise ValueError("formal execution requires the approved launch authorization record")
    checked_bytes(path, raw_sha)
    approval = read_json(path)
    if (
        approval["authorization"] != AUTHORIZATION
        or approval["workspace"] != str(workspace)
        or approval["planSha256"] != APPROVED_PLAN_SHA
        or approval["formalTestRelease"] != "locked"
        or set(approval["gates"]) != set(BOOT_GATES)
        or any(result is not True for result in approval["gates"].values())
    ):
        raise ValueError("formal launch authority or required gate evidence is incomplete")
    for name, digest in approval["evidenceSha256"].items():
        if Path(name).name != name:
            raise ValueError("launch evidence must identify a file in the frozen gate directory")
        checked_bytes(workspace / "gates" / name, digest)
    return approval


def freeze(workspace: Path, plan_path: Path, approval_sha: str) -> str:
    approval = _require_enrollment(workspace, approval_sha)
    checked_bytes(plan_path, APPROVED_PLAN_SHA)
    approved = read_json(plan_path)
    source = source_record()
    subprocess.run(["git", "-C", str(SOURCE), "merge-base", "--is-ancestor", BASELINE, source["commit"]], check=True)
    evidence = read_json(workspace / "data" / "verification.json")
    if evidence["source"] != {key: source[key] for key in ("commit", "tree")}:
        raise ValueError("research data was generated from a different source tree")
    manifests = {task: evidence["tasks"][task]["manifestFileSha256"] for task in TASKS}
    datasets = {task: open_data(workspace, manifests, task, CONTEXT) for task in TASKS}
    draft = {
        "experimentId": approved["experimentId"],
        "purpose": "formal-research-validation-only",
        "dataProfile": PROFILE,
        "threads": 1,
        "checkpointEvery": 50,
        "cohorts": [
            {key: value for key, value in cohort.items() if key != "expectedEvaluationBatches"}
            for cohort in approved["cohorts"]
        ],
    }
    runtime = locked_runtime()
    manifest = _compile_plan(draft, lambda task, context: datasets[task], ResearchData.data_record)
    if manifest["runOrder"] != approved["runOrder"] or len(manifest["runs"]) != 90:
        raise ValueError("formal logical run matrix or order differs from preregistration")
    for run_id, run in manifest["runs"].items():
        expected = approved["runs"][run_id]
        if run != {key: expected[key] for key in run}:
            raise ValueError(f"formal run differs from approved plan: {run_id}")
        run.update(
            sameSeedDReferenceId=expected["sameSeedDReferenceId"],
            plannedTargetMatchError=expected["plannedTargetMatchError"],
        )
    baseline = {
        "phase03B": vartrack_baselines(TaskDataV2("vartrack", CONTEXT)),
        "research03C": vartrack_baselines(datasets["vartrack"]),
    }
    archived = next(row for row in baseline["phase03B"]["groups"] if row["key"] == ("all",))
    if (archived["n"], archived["firstNumeric"], archived["referencedRoot"]) != (28, 19, 28):
        raise ValueError("the independently reported 03-B validation baselines changed")
    write_json(workspace / "vartrack-validation-baselines.json", baseline)
    manifest.update(
        source=source,
        approvedDraftSha256=APPROVED_PLAN_SHA,
        approvedPreregistrationSha256=approval["preregistrationSha256"],
        dataManifestFileSha256=manifests,
        dataVerificationFileSha256=_sha256(workspace / "data" / "verification.json"),
        baselineEvidenceSha256=_sha256(workspace / "vartrack-validation-baselines.json"),
        runtime=runtime,
        resources=approved["resources"],
        analysisPlan=approved["analysisPlan"],
        analysisNoteSha256=_sha256(SOURCE / "docs" / "phase-03c-training-protocol.md"),
        approvalFileSha256=approval_sha,
        experimentWorkspace=str(workspace),
        evaluationPolicy="validation-only; formal test release locked",
    )
    manifest_sha = _publish_manifest(workspace / "experiment", manifest)
    with locked_ledger(workspace / "ledger", manifest_sha, initialize=True):
        pass
    return manifest_sha


def load_manifest(workspace: Path, expected: str) -> dict:
    manifest = _manifest(workspace / "experiment", expected)
    if (
        manifest["purpose"] != "formal-research-validation-only"
        or manifest["evaluationPolicy"] != "validation-only; formal test release locked"
        or manifest["experimentWorkspace"] != str(workspace)
        or manifest["approvedDraftSha256"] != APPROVED_PLAN_SHA
    ):
        raise ValueError("formal validation-only manifest required")
    _require_enrollment(workspace, manifest["approvalFileSha256"])
    if manifest["source"] != source_record() or manifest["runtime"] != locked_runtime():
        raise ValueError("source or locked runtime differs from frozen research manifest")
    checked_bytes(workspace / "data" / "verification.json", manifest["dataVerificationFileSha256"])
    return manifest


def _worker(workspace: Path, expected: str, run_id: str, retry: str | None) -> int:
    deadline = worker_deadline(workspace / "ledger" / ".worker.lock")
    ledger = read_json(workspace / "ledger" / "resources.json")
    lease = ledger["invocations"][-1]
    if ledger["binding"] != expected or lease["state"] != "active" or lease["id"] != run_id:
        raise ValueError("formal worker requires the current authorized ledger reservation")

    def interrupt(_signum, _frame):
        raise KeyboardInterrupt

    for sig in (signal.SIGTERM, signal.SIGALRM):
        signal.signal(sig, interrupt)
    signal.setitimer(signal.ITIMER_REAL, max(0.001, deadline - time.monotonic() - 0.3))
    root = workspace / "experiment"
    manifest = load_manifest(workspace, expected)
    if run_id not in manifest["runs"]:
        raise ValueError("worker requested a run outside the frozen manifest")
    snapshots = []
    reserve = 32 * 1024**2  # 单步边界原子写入时保留新旧检查点及 JSON 的空间。

    def checkpoint_gate(data, action, step):
        data.verify_files()
        if manifest["source"] != source_record():
            raise ValueError("execution source changed before a chunk")
        try:
            if time.monotonic() >= deadline - 0.5:
                raise ResourceStop("worker deadline reached before a chunk")
            if resource.getrusage(resource.RUSAGE_SELF).ru_maxrss >= FORMAL.rss:
                raise ResourceStop("worker peak RSS reached the limit")
            snapshots.append(
                {
                    "action": action,
                    "step": step,
                    "remainingReservationSec": deadline - time.monotonic(),
                    **host_snapshot(workspace.parent, FORMAL, additional_bytes=reserve),
                }
            )
        except ResourceStop as error:
            return str(error)
        return None

    with _lock(root):
        try:
            progress = _advance_run(
                root,
                manifest,
                run_id,
                1,
                FORMAL.reserve,
                retry,
                shlex.join(sys.argv),
                open_data=lambda task, context: open_data(workspace, manifest["dataManifestFileSha256"], task, context),
                describe_data=ResearchData.data_record,
                before_chunk=checkpoint_gate,
                max_attempts=2,
                validation_status=VALIDATED,
            )
        finally:
            print(
                {
                    "chunkResourceChecks": snapshots,
                    "workerPeakRssBytes": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                },
                flush=True,
            )
    peak_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    if peak_rss >= FORMAL.rss:
        raise ResourceStop(f"worker peak RSS reached the limit: {peak_rss}")
    print(
        {
            "run": run_id,
            "status": progress["status"],
            "step": progress["committedUpdates"],
            "reason": progress["reason"],
        }
    )
    return 0 if progress["status"] in {"paused", VALIDATED} else 2


def worker_env() -> dict[str, str]:
    # 不将宿主的 Connector 凭证、环境变量或 test 保管位置传入。
    return {
        "PATH": "/usr/bin:/bin:/opt/homebrew/bin",
        "PYTHONPATH": str(SOURCE / "python" / "src"),
        "PYTHONHASHSEED": "0",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTORCH_ENABLE_MPS_FALLBACK": "0",
        "OMP_NUM_THREADS": "1",
        "VECLIB_MAXIMUM_THREADS": "1",
        "LC_ALL": "en_US.UTF-8",
    }


def run(workspace: Path, expected: str, retry: str | None = None) -> None:
    root = workspace / "experiment"
    manifest = load_manifest(workspace, expected)
    logs = workspace / "worker-logs"
    logs.mkdir(exist_ok=True)
    with locked_ledger(workspace / "ledger", expected) as (ledger, path, lock):
        for run_id in manifest["runOrder"]:
            attempts = _attempts(root, run_id)
            progress = _state(attempts[-1]) if attempts else None
            if progress and progress["status"] == VALIDATED:
                continue
            if retry:
                if not attempts or len(attempts) >= 2 or progress["status"] not in {"failed", "blocked"}:
                    raise ValueError("only one technical retry is permitted on the next failed or blocked run")
                if any(
                    marker in (progress.get("reason") or "")
                    for marker in (
                        "SHA-256",
                        "non-finite",
                        "有限",
                        "out of memory",
                        "OOM",
                        "fingerprint",
                        "checkpoint",
                    )
                ):
                    raise ValueError("hard scientific integrity failure requires resolving the stop condition")
            elif progress and progress["status"] == "failed":
                raise ResourceStop(f"{run_id} has a retained failure requiring technical review")
            while True:
                number = len(ledger["invocations"]) + 1
                command = [
                    sys.executable,
                    "-u",
                    str(THIS),
                    "worker",
                    str(workspace),
                    "--manifest-sha256",
                    expected,
                    "--run-id",
                    run_id,
                ]
                if retry:
                    command.extend(["--retry-reason", retry])
                    retry = None
                entry = supervise(
                    ledger,
                    path,
                    lock,
                    run_id,
                    command,
                    root=workspace.parent,
                    limits=FORMAL,
                    env=worker_env(),
                    log=logs / f"{number:04d}-{run_id}.log",
                )
                attempts = _attempts(root, run_id)
                progress = _state(attempts[-1]) if attempts else {}
                if entry["exitCode"] or entry["stopReason"]:
                    raise ResourceStop(f"{run_id} stopped at {progress.get('committedUpdates', 0)}; see {entry['log']}")
                print(
                    f"{number:04d} {run_id} {progress['status']} {progress['committedUpdates']} "
                    f"run={charged(ledger, run_id):.2f}s matrix={charged(ledger):.2f}s",
                    flush=True,
                )
                if progress["status"] == VALIDATED:
                    break
                if progress["status"] != "paused":
                    raise ResourceStop(f"{run_id} did not finish at a safe chunk boundary")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("freeze", "run", "worker"))
    parser.add_argument("workspace", type=Path)
    parser.add_argument("--approved-plan", type=Path)
    parser.add_argument("--approval-sha256")
    parser.add_argument("--manifest-sha256")
    parser.add_argument("--run-id")
    parser.add_argument("--retry-reason")
    args = parser.parse_args()
    if args.command == "freeze" and (not args.approved_plan or not args.approval_sha256):
        parser.error("freeze requires the approved plan and launch authority SHA-256")
    if args.command != "freeze" and not args.manifest_sha256:
        parser.error("execution requires the exact frozen manifest SHA-256")
    workspace = args.workspace.resolve()
    try:
        if args.command == "freeze":
            print(freeze(workspace, args.approved_plan, args.approval_sha256))
        elif args.command == "run":
            run(workspace, args.manifest_sha256, args.retry_reason)
        else:
            if not args.run_id:
                parser.error("worker requires a frozen run ID")
            raise SystemExit(_worker(workspace, args.manifest_sha256, args.run_id, args.retry_reason))
    except KeyboardInterrupt:
        raise SystemExit(130) from None
    except (OSError, ValueError, ResourceStop) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(2) from None


if __name__ == "__main__":
    main()
