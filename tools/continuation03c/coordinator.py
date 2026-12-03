"""Continue the approved suffix of a frozen validation-only experiment, on its original ledger."""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
import os
import subprocess
import sys
from pathlib import Path

MANIFEST = "9593a200f5953a04c571a9b2296e7b82b8ba8ac54318ede1115b776e563c87b5"
BASELINE = "d30c5f132d8517c2d8cc48e496c70c5edbec667563b55eccce4e1d1f49006506"
DRAFT = "01fd9b1d11096de6efb9600646d4c26dc5f7989e841760007461bf1692103ed7"
APPROVAL = "be7cb5c74011eb0599146170db537e9b90537cce434e75558712818ed96d403a"
STOPPED = "parens-data-A_dense-s2"
PROGRESS = "b7cf33e158cba052f882c4734fe7723949f06470b0408b771358f64e537ae10a"
CHECKPOINT = "67ea51a6d90e346df24b9e40f9aadcd00cea3acd3318ae9cae822226a8d4b7a0"
SUFFIX = (
    "parens-data-B_moe-s2",
    "parens-data-C_loop_dense-s2",
    "parens-data-D_loop_moe-s2",
    "vartrack-data-D_fixed-s0",
    "vartrack-data-depth_matched_moe-s0",
    "vartrack-data-D_fixed-s1",
    "vartrack-data-depth_matched_moe-s1",
    "vartrack-data-D_fixed-s2",
    "vartrack-data-depth_matched_moe-s2",
)
GATES = {
    "approval",
    "history",
    "checkpoint",
    "decision",
    "order-and-dedup",
    "budget-persistence",
    "scientific-configs",
    "test-isolation",
    "resource-stops",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    require(path.is_file() and not path.is_symlink(), f"missing or unsuitable file: {path}")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def checked(path, expected):
    require(digest(path) == expected, f"SHA-256 mismatch: {path}")


def read(path):
    return json.loads(path.read_bytes())


def record_hash(record):
    data = json.dumps(record, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    return hashlib.sha256(data).hexdigest()


def verify_decision(evidence_dir):
    checked(evidence_dir / "approval.md", APPROVAL)
    checked(evidence_dir / "approval-draft.md", DRAFT)
    checked(evidence_dir / "baseline-ledger.json", BASELINE)
    checked(
        evidence_dir / "baseline-states.json",
        "dc9f1758fae32b8c283e9de7a57169dbfd9751d62e57386f98f9bbb834800d1a",
    )
    value = read(evidence_dir / "decision.json")
    expected = {
        "format": "looplab-03c-resource-disposition-v1",
        "approvalDate": "2026-12-03",
        "approvalStatus": "CONDITIONALLY APPROVED",
        "approvalSha256": APPROVAL,
        "approvalDraftSha256": DRAFT,
        "manifestSha256": MANIFEST,
        "baselineLedgerSha256": BASELINE,
        "baselineStatesSha256": digest(evidence_dir / "baseline-states.json"),
        "originalProgressSha256": PROGRESS,
        "runId": STOPPED,
        "position": 81,
        "attempt": "attempt-0001",
        "originalStatus": "paused",
        "disposition": "resource-limit-terminated",
        "committedUpdates": 150,
        "endpointStep": 300,
        "endpointMissing": True,
        "checkpointSha256": CHECKPOINT,
        "chargedWallSec": 240.0,
        "runOrderSuffix": list(SUFFIX),
        "testRelease": "locked",
    }
    require(
        all(value.get(key) == item for key, item in expected.items()),
        "decision differs from approved disposition",
    )
    return value


def verify_manifest(manifest_path):
    checked(manifest_path, MANIFEST)
    manifest = read(manifest_path)
    verify_order(manifest["runOrder"])
    return manifest


def verify_order(order):
    require(
        len(order) == len(set(order)) == 90 and order[80] == STOPPED and tuple(order[81:]) == SUFFIX,
        "unapproved original order or suffix",
    )


def verify_authority(evidence_dir, gate_sha, workspace):
    checked(evidence_dir / "gate-attestation.json", gate_sha)
    gate = read(evidence_dir / "gate-attestation.json")
    require(
        gate.get("status") == "passed"
        and gate.get("manifestSha256") == MANIFEST
        and gate.get("testRelease") == "locked",
        "gate receipt does not authorize validation-only continuation",
    )
    require(gate.get("gates") == dict.fromkeys(GATES, True), "incomplete startup gates")
    mandatory = {
        "approval.md",
        "approval-draft.md",
        "decision.json",
        "baseline-ledger.json",
        "baseline-states.json",
        "technical-gates.json",
    }
    require(
        mandatory <= gate["files"].keys(),
        "gate receipt does not bind all required evidence",
    )
    for name, file_sha in gate["files"].items():
        path = evidence_dir / name
        require(
            path.resolve().is_relative_to(evidence_dir.resolve()),
            "gate evidence must be local",
        )
        checked(path, file_sha)
    technical = read(evidence_dir / "technical-gates.json")
    require(technical.get("status") == "passed", "technical fixture evidence did not pass")
    verify_decision(evidence_dir)
    verify_manifest(workspace / "experiment/manifest.json")
    repo = Path(__file__).resolve().parents[2]

    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args], text=True).strip()

    require(
        git("rev-parse", "HEAD") == gate["sourceCommit"] and not git("status", "--porcelain"),
        "supplemental source commit or clean-tree gate failed",
    )
    return gate


def verify_history(workspace, order, baseline_states):
    verify_order(order)
    require(set(baseline_states) == set(order), "baseline state set differs from manifest")
    root = workspace / "experiment/runs"
    foreign = {p.name for p in root.iterdir()} - set(order)
    require(not foreign, f"unplanned run directories: {foreign}")
    for run_id in order[:81]:
        directory = root / run_id
        require(
            directory.is_dir() and not directory.is_symlink(),
            "historical run missing or redirected",
        )
        members = {}
        for path in directory.rglob("*"):
            require(not path.is_symlink(), "historical run contains a symbolic link")
            if path.is_file():
                members[path.relative_to(directory).as_posix()] = digest(path)
        require(
            members == baseline_states[run_id] and members,
            f"historical attempt files changed: {run_id}",
        )
    require(
        all(baseline_states[rid] == {} for rid in SUFFIX),
        "supplemental queue was already started at original stop",
    )
    preserved = baseline_states[STOPPED]
    require(
        preserved.get("attempt-0001/progress.json") == PROGRESS
        and preserved.get("attempt-0001/checkpoint-a.pt") == CHECKPOINT,
        "stopped checkpoint or progress changed",
    )


def verify_prefix(baseline, ledger):
    rows = baseline["invocations"]
    require(
        len(rows) == 484
        and ledger["binding"] == baseline["binding"] == MANIFEST
        and ledger["invocations"][:484] == rows,
        "historical resource ledger changed or reset",
    )


def next_run(order, baseline, ledger, states):
    """Validate state/ledger agreement before selecting the earliest outstanding continuation."""
    verify_order(order)
    verify_prefix(baseline, ledger)
    require(set(states) == set(order), "unexpected logical state set")
    for rid in order[:81]:
        items = states[rid]
        expected = ("paused", 150) if rid == STOPPED else ("validation-complete", 300)
        require(
            len(items) == 1 and (items[0]["status"], items[0]["committedUpdates"]) == expected,
            f"original attempt status or step differs: {rid}",
        )

    suffix_rows = ledger["invocations"][484:]
    counts = collections.Counter()
    spent = collections.Counter()
    for number, row in enumerate(suffix_rows, 485):
        rid = row["id"]
        require(
            rid in SUFFIX and row["log"] == f"{number:04d}-{rid}.log",
            "unscheduled supplemental invocation",
        )
        require(
            row["state"] == "finished" and row.get("exitCode") == 0 and not row.get("stopReason"),
            f"new supplemental stop requires review: {rid}",
        )
        wall, reserved = row["chargedWallSec"], row["reservedWallSec"]
        require(
            math.isfinite(wall) and 0 < wall <= reserved <= 240 - spent[rid] + 1e-8,
            f"missing or invalid resource charge: {rid}",
        )
        counts[rid] += 1
        spent[rid] += wall
    require(
        sum(spent.values()) <= 2160 and sum(x["chargedWallSec"] for x in ledger["invocations"]) <= 14400,
        "supplement or matrix resource limit exceeded",
    )
    expected_sequence = [rid for rid in SUFFIX for _ in range(counts[rid])]
    require(
        [row["id"] for row in suffix_rows] == expected_sequence,
        "supplemental invocation order differs",
    )
    pending = None
    for rid in SUFFIX:
        items = states[rid]
        count = counts[rid]
        if count:
            require(
                pending is None and len(items) == 1 and count <= 6,
                "attempt, order or allocation differs",
            )
            state = items[0]
            segments = [(s["start"], s["end"]) for s in state["segments"]]
            require(
                segments == [(i * 50, (i + 1) * 50) for i in range(count)] and state["committedUpdates"] == 50 * count,
                f"unreconciled chunk boundary: {rid}",
            )
            expected_status = "validation-complete" if count == 6 else "paused"
            require(state["status"] == expected_status, f"unreconciled worker status: {rid}")
        else:
            require(not items, f"run has an attempt without a resource charge: {rid}")
        if pending is None and count < 6:
            pending = rid
    return pending


def seal_receipt(receipts_dir, ledger, run_id, progress):
    """Publish a create-only receipt after the frozen supervisor has settled one invocation."""
    rows = ledger["invocations"]
    require(rows[-1]["id"] == run_id, "receipt run differs from settled row")
    receipt = {
        "number": len(rows),
        "runId": run_id,
        "entrySha256": record_hash(rows[-1]),
        "progressSha256": record_hash(progress),
    }
    receipts_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (receipts_dir / f"{len(rows):04d}.json").open("x") as out:
        json.dump(receipt, out, sort_keys=True, indent=2)
        out.write("\n")
        out.flush()
        os.fsync(out.fileno())
    fd = os.open(receipts_dir, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def verify_receipts(receipts_dir, baseline, ledger):
    verify_prefix(baseline, ledger)
    last = {}
    suffix = ledger["invocations"][484:]
    expected = {f"{i:04d}.json" for i in range(485, 485 + len(suffix))}
    files = {f.name for f in receipts_dir.iterdir()} if receipts_dir.exists() else set()
    require(
        files == expected,
        "receipt set differs from settled resource ledger; review required",
    )
    for number, entry in enumerate(suffix, 485):
        receipt = read(receipts_dir / f"{number:04d}.json")
        require(
            receipt["number"] == number
            and receipt["runId"] == entry["id"]
            and receipt["entrySha256"] == record_hash(entry),
            "settled supplemental ledger entry changed",
        )
        last[receipt["runId"]] = receipt["progressSha256"]
    return last


def read_states(workspace, order):
    states = {}
    for rid in order:
        path = workspace / "experiment/runs" / rid
        if not path.exists():
            states[rid] = []
            continue
        require(
            not path.is_symlink() and {p.name for p in path.iterdir()} == {"attempt-0001"},
            f"unexpected additional attempt or files: {rid}",
        )
        attempt = path / "attempt-0001"
        require(not attempt.is_symlink(), "redirected attempt directory")
        state = read(attempt / "progress.json")
        states[rid] = [state]
        if rid in SUFFIX:
            pointer = state["checkpoint"]
            require(
                pointer and pointer["file"] in {"checkpoint-a.pt", "checkpoint-b.pt"},
                "missing safe checkpoint",
            )
            checked(attempt / pointer["file"], pointer["sha256"])
    return states


def worker_command(script, workspace, rid):
    return [
        sys.executable,
        "-u",
        str(script),
        "worker",
        str(workspace),
        "--manifest-sha256",
        MANIFEST,
        "--run-id",
        rid,
    ]


def verify_worker_commands(ledger, script, workspace):
    suffix = ledger["invocations"][484:]
    for i, row in enumerate(suffix, 485):
        rid = row["id"]
        require(
            rid in SUFFIX and row["log"] == f"{i:04d}-{rid}.log",
            "unknown supplement lease",
        )
        actual = row["command"]
        expected = worker_command(script, workspace, rid)
        require(
            Path(actual[0]).resolve() == Path(expected[0]).resolve() and actual[1:] == expected[1:],
            "supplement ledger has a different scientific worker command",
        )
        if row["state"] == "active":
            require(
                i == len(ledger["invocations"]),
                "unsettled lease is not the latest invocation",
            )


def verify_open_reservation(baseline, ledger, receipts_dir):
    """Only a genuine next lease may enter the frozen orphan-settlement path."""
    verify_prefix(baseline, ledger)
    rows = ledger["invocations"]
    suffix = rows[484:]
    if not any(row["state"] == "active" for row in suffix):
        return
    settled, last = suffix[:-1], suffix[-1]
    require(
        last["state"] == "active"
        and all(
            row["state"] == "finished" and row.get("exitCode") == 0 and not row.get("stopReason") for row in settled
        ),
        "unsettled predecessor or prior failure",
    )
    verify_receipts(receipts_dir, baseline, {**ledger, "invocations": rows[:-1]})
    expected = [rid for rid in SUFFIX for _ in range(6)]
    require(
        len(suffix) <= len(expected) and [row["id"] for row in suffix] == expected[: len(suffix)],
        "open reservation does not follow the authorized prefix",
    )
    run_spent = sum(row["chargedWallSec"] for row in settled if row["id"] == last["id"])
    additional_spent = sum(row["chargedWallSec"] for row in settled)
    matrix_spent = sum(row["chargedWallSec"] for row in rows[:-1])
    available = min(240 - run_spent, 2160 - additional_spent, 14400 - matrix_spent)
    reserved = last["reservedWallSec"]
    require(math.isfinite(reserved) and 0 < reserved <= available + 1e-8, "invalid open resource reservation")


def run(gate_sha):
    # The approved manifest binds the absolute scientific workspace. Never initialize another study.
    repo = Path(__file__).resolve().parents[2]
    supplement = repo.parent
    root = supplement.parent
    workspace = root / "study"
    evidence = supplement / "evidence"
    original = root / "checkout"
    sys.path[:0] = [str(original / "tools/research03c"), str(original / "python/src")]
    import execute as frozen

    verify_authority(evidence, gate_sha, workspace)
    manifest = frozen.load_manifest(workspace, MANIFEST)
    for task in manifest["dataManifestFileSha256"]:
        frozen.open_data(workspace, manifest["dataManifestFileSha256"], task, 48).verify_files()
    order = manifest["runOrder"]
    baseline = read(evidence / "baseline-ledger.json")
    history = read(evidence / "baseline-states.json")
    ledger_path = workspace / "ledger/resources.json"
    receipts = evidence / "receipts"
    # The frozen lock settles abandoned active reservations. Check the original prefix before allowing it to do so.
    observed = read(ledger_path)
    verify_prefix(baseline, observed)
    verify_worker_commands(observed, frozen.THIS, workspace)
    verify_open_reservation(baseline, observed, receipts)
    if len(observed["invocations"]) == 484:
        checked(ledger_path, BASELINE)
    with frozen.locked_ledger(workspace / "ledger", MANIFEST) as (ledger, path, lock):
        with frozen._lock(workspace / "experiment", shared=True):
            verify_history(workspace, order, history)
        while True:
            verify_authority(evidence, gate_sha, workspace)
            verify_worker_commands(ledger, frozen.THIS, workspace)
            with frozen._lock(workspace / "experiment", shared=True):
                states = read_states(workspace, order)
                rid = next_run(order, baseline, ledger, states)
                anchors = verify_receipts(receipts, baseline, ledger)
                for name, expected in anchors.items():
                    require(
                        record_hash(states[name][0]) == expected,
                        "checkpoint progress differs from latest receipt",
                    )
            if rid is None:
                verify_history(workspace, order, history)
                print(
                    "approved training and validation queue finished; formal test locked",
                    flush=True,
                )
                break
            budget = sum(x["chargedWallSec"] for x in ledger["invocations"][484:])
            command = worker_command(frozen.THIS, workspace, rid)
            number = len(ledger["invocations"]) + 1
            entry = frozen.supervise(
                ledger,
                path,
                lock,
                rid,
                command,
                root=root,
                limits=frozen.FORMAL,
                env=frozen.worker_env(),
                log=workspace / "worker-logs" / f"{number:04d}-{rid}.log",
                invocation_cap=2160 - budget,
            )
            require(
                entry["exitCode"] == 0 and not entry["stopReason"],
                f"new worker stop; inspect {entry['log']}",
            )
            progress = read(workspace / "experiment/runs" / rid / "attempt-0001/progress.json")
            seal_receipt(receipts, ledger, rid, progress)
            print(
                f"{number:04d} {rid} {progress['status']} step={progress['committedUpdates']} "
                f"run={frozen.charged(ledger, rid):.6f}s matrix={frozen.charged(ledger):.6f}s",
                flush=True,
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gate-sha256", required=True)
    run(parser.parse_args().gate_sha256)
