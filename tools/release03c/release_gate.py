"""Verify the approved experiment identities before issuing a local release receipt."""

import argparse
import collections
import datetime
import hashlib
import json
import os
import stat
import subprocess
import sys
from pathlib import Path

ROOT = Path("/private/tmp/looplab-phase03c-training")
STUDY = ROOT / "study"
RELEASE = ROOT / "release"
EVIDENCE = RELEASE / "evidence"
SOURCE = RELEASE / "source"
SCIENCE = ROOT / "checkout"
SUPPLEMENT = ROOT / "supplement/source"
PUBLIC = Path("/Users/xuhan/looplab/python/runs")
PENDING = PUBLIC / "phase-03c-supplement/test-release-pending.json"
INDEX = PENDING.with_name("checkpoint-index.json")
APPROVAL = "57dd584f438374399bec0b2d395a9248a033b263d40d5ad21b7bac49d513f377"
SCIENCE_COMMIT = "cf11fed2122c8ab7910e1b4eaf7e043b68e40f2e"
SUPPLEMENT_COMMIT = "ed26e4187340989765d2f7734d1ca7498f156dc6"
SUPPLEMENT_TREE = "866dc7450e9a6d9facc3590bab0f443efbf55059"
MANIFEST_SHA = "9593a200f5953a04c571a9b2296e7b82b8ba8ac54318ede1115b776e563c87b5"
PENDING_SHA = "b5e85592c4c2e4710e4c9d4ef6e4191a4635c52b9ee8b95fabacf32ed3f4216b"
INDEX_SHA = "7f57fa730ef017e1b3629a07cb21b2b2345d4b86a95eeba20f3e76d966485183"
TRAINING_SHA = "1617acdd3ba1068ba6d03cfc14707eed14b0269641337259dc49ec19c310e908"
ANALYSIS_SHA = "a267633ea59c9f07f7170842312ac48fad2222faeca59d5e27355fe765fdc90f"
MISSING = "parens-data-A_dense-s2"
PARTIAL_SHA = "67ea51a6d90e346df24b9e40f9aadcd00cea3acd3318ae9cae822226a8d4b7a0"
RECOVERY = PUBLIC.parent / "checkpoints/phase-03c-custody/looplab-phase-03c-test-custody-private.zip"
SUITES = {"authority", "custody", "scoring", "statistics-v2"}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(path):
    require(
        path.is_file() and not path.is_symlink(),
        f"missing or redirected file: {path.name}",
    )
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def checked(path, expected):
    require(digest(path) == expected, f"SHA-256 mismatch: {path.name}")


def read(path):
    return json.loads(path.read_bytes())


def write_once(path, raw):
    if not isinstance(raw, bytes):
        raw = (json.dumps(raw, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode()
    try:
        with path.open("xb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
    except FileExistsError:
        require(
            path.read_bytes() == raw,
            f"immutable release evidence already exists: {path.name}",
        )
    return digest(path)


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], text=True).strip()


def candidate():
    require(not git(SOURCE, "status", "--porcelain"), "release source is dirty")
    head = git(SOURCE, "rev-parse", "HEAD")
    require(
        git(SOURCE, "merge-base", head, SUPPLEMENT_COMMIT) == SUPPLEMENT_COMMIT,
        "unexpected ancestry",
    )
    changed = git(SOURCE, "diff", "--name-only", SUPPLEMENT_COMMIT, head).splitlines()
    require(
        changed and all(p.startswith("tools/release03c/") for p in changed),
        "changes outside the release entry",
    )
    paths = git(SOURCE, "ls-tree", "-r", "--name-only", head, "tools/release03c").splitlines()
    return (
        head,
        git(SOURCE, "rev-parse", "HEAD^{tree}"),
        {p: digest(SOURCE / p) for p in paths},
    )


def fixed_inputs():
    checked(EVIDENCE / "approval.md", APPROVAL)
    checked(STUDY / "experiment/manifest.json", MANIFEST_SHA)
    checked(PENDING, PENDING_SHA)
    checked(INDEX, INDEX_SHA)
    checked(SCIENCE / "tools/research03c/analysis.py", ANALYSIS_SHA)
    return read(STUDY / "experiment/manifest.json"), read(PENDING), read(INDEX)


def roster(manifest, pending, index, *, verify_files=False):
    order = manifest["runOrder"]
    require(
        order == pending["runOrder"] == index["runOrder"] and len(set(order)) == len(order) == 90,
        "run order",
    )
    require(
        order[80] == MISSING
        and pending["adjudicatedMatrixTerminal"]
        and pending["testRelease"] == "pending-independent-review",
        "invalid terminal state",
    )
    require(
        pending["checkpointEligibleRuns"] == [r for r in order if r != MISSING],
        "eligible endpoints differ",
    )
    require(
        pending["checkpointArchiveIndexFileSha256"] == INDEX_SHA and pending["analysisCodeSha256"] == ANALYSIS_SHA,
        "index/analysis binding",
    )
    cohorts = {row["id"]: row["task"] for row in manifest["cohorts"]}
    eligible = []
    for pos, rid in enumerate(order, 1):
        rec = pending["adjudicatedRuns"][rid]
        entries = index["attemptBoundariesByRun"][rid]
        require(
            rec["position"] == pos and rec["runId"] == rid and len(entries) == len(rec["attempts"]) == 1,
            "attempt identity",
        )
        cp = entries[0]
        attempt = rec["attempts"][0]
        step = 150 if rid == MISSING else 300
        rel = Path("experiment/runs") / rid / "attempt-0001" / attempt["checkpoint"]["file"]
        require(
            cp["member"] == str(rel) and cp["attempt"] == attempt["attempt"] == "attempt-0001",
            "checkpoint path",
        )
        require(
            cp["step"] == attempt["committedUpdates"] == step and cp["sha256"] == attempt["checkpoint"]["sha256"],
            "checkpoint identity",
        )
        if verify_files:
            checked(STUDY / rel, cp["sha256"])
            progress = read(STUDY / rel.parent / "progress.json")
            require(
                progress["status"] == rec["nativeStatus"]
                and progress["committedUpdates"] == step
                and progress["checkpoint"] == attempt["checkpoint"],
                "live checkpoint pointer differs",
            )
        if rid == MISSING:
            require(
                cp["sha256"] == PARTIAL_SHA
                and cp["role"] == "committed-boundary"
                and rec["nativeStatus"] == "paused"
                and rec["adjudicatedStatus"] == "resource-limit-terminated"
                and not rec["fixedEndpointValidated"]
                and rec["chargedSeconds"] == 240,
                "missing endpoint disposition",
            )
            continue
        require(
            cp["role"] == "validated-endpoint"
            and rec["fixedEndpointValidated"]
            and rec["finalCheckpointSha256"] == cp["sha256"],
            "endpoint qualification",
        )
        spec = manifest["runs"][rid]
        eligible.append(
            {
                "runId": rid,
                "task": cohorts[spec["cohort"]],
                "seed": spec["seed"],
                "checkpointPath": str(STUDY / rel),
                "checkpointSha256": cp["sha256"],
            }
        )
    require(
        collections.Counter(e["task"] for e in eligible) == {"vartrack": 66, "add": 12, "parens": 11},
        "eligible task denominators",
    )
    return eligible


def verify_training_identities():
    manifest, pending, index = fixed_inputs()
    for repo, commit, tree in (
        (SCIENCE, SCIENCE_COMMIT, manifest["source"]["tree"]),
        (SUPPLEMENT, SUPPLEMENT_COMMIT, SUPPLEMENT_TREE),
    ):
        require(
            git(repo, "rev-parse", "HEAD") == commit
            and git(repo, "rev-parse", "HEAD^{tree}") == tree
            and not git(repo, "status", "--porcelain"),
            "frozen source differs",
        )
    eligible = roster(manifest, pending, index, verify_files=True)
    for part in index["shards"]:
        checked(INDEX.parent / part["file"], part["sha256"])
    ledger_path = STUDY / "ledger/resources.json"
    checked(ledger_path, TRAINING_SHA)
    rows = read(ledger_path)["invocations"]
    spent = sum(row["chargedWallSec"] for row in rows)
    require(
        len(rows) == 538 and abs(spent - 3753.128197129161) < 1e-8,
        "wrong cumulative training ledger",
    )
    for rid in manifest["runOrder"]:
        charge = sum(row["chargedWallSec"] for row in rows if row["id"] == rid)
        require(
            charge == pending["adjudicatedRuns"][rid]["chargedSeconds"],
            "run charge differs",
        )
        require(
            charge < 240 if rid != MISSING else charge == 240,
            "individual resource budget",
        )
    write_once(EVIDENCE / "training-ledger.json", ledger_path.read_bytes())
    stat_result = RECOVERY.lstat()
    receipt = read(STUDY / "gates/custody.json")
    require(
        stat.S_ISREG(stat_result.st_mode)
        and stat.S_IMODE(stat_result.st_mode) == 0
        and stat_result.st_uid == os.getuid()
        and stat_result.st_size == receipt["recoveryArchiveBytes"]
        and stat.S_IMODE(RECOVERY.parent.stat().st_mode) == 0o700,
        "sealed local custody boundary",
    )
    for task, payload in receipt["encryptedPayloads"].items():
        checked(
            ROOT / "custody-encrypted" / f"{task}.test.json.age",
            payload["encryptedFileSha256"],
        )
        require(
            payload["testFingerprint"] == pending["committedTest"][task]["fingerprint"],
            "test commitment",
        )
    sys.path[:0] = [str(SCIENCE / "tools/research03c"), str(SCIENCE / "python/src")]
    import execute as science
    from custody import custody_metadata
    from looplab.research_data import LockedTestError
    from resources import FORMAL, host_snapshot

    science.load_manifest(STUDY, MANIFEST_SHA)
    runtime = science.locked_runtime()
    require(runtime == manifest["runtime"], "runtime differs")
    for task in receipt["encryptedPayloads"]:
        data = science.open_data(STUDY, manifest["dataManifestFileSha256"], task, 48)
        data.verify_files()
        try:
            data.samples("test")
        except LockedTestError:
            pass
        else:
            raise ValueError("training can open the holdout")
    return {
        "eligible": eligible,
        "missingRunId": MISSING,
        "trainingChargedSeconds": spent,
        "remainingGlobalSeconds": 14400 - spent,
        "startingInvocations": len(rows),
        "trainingLedgerSha256": TRAINING_SHA,
        "manifestSha256": MANIFEST_SHA,
        "pendingSha256": PENDING_SHA,
        "indexSha256": INDEX_SHA,
        "analysisSha256": ANALYSIS_SHA,
        "scienceCommit": SCIENCE_COMMIT,
        "supplementCommit": SUPPLEMENT_COMMIT,
        "supplementTree": SUPPLEMENT_TREE,
        "custody": {
            "metadataVerification": custody_metadata(),
            "originalMode": "0000",
            "archiveBytes": stat_result.st_size,
            "ownerProcessBoundary": True,
            "independentThirdPartyCustody": False,
            "encryptedPayloads": receipt["encryptedPayloads"],
        },
        "runtime": runtime,
        "host": host_snapshot(ROOT, FORMAL),
    }


def suite_evidence(head):
    path = EVIDENCE / "technical-checks.json"
    doc = read(path)
    require(
        doc["sourceCommit"] == head and set(doc["suites"]) == SUITES,
        "missing technical qualification",
    )
    for name, result in doc["suites"].items():
        require(
            result["exitCode"] == 0 and result["argv"] and result["log"] == name + ".log",
            "fixture failed",
        )
        checked(RELEASE / "engineering" / result["log"], result["logSha256"])
    return digest(path)


def verify_gate(gate_sha):
    path = EVIDENCE / "gate.json"
    checked(path, gate_sha)
    gate = read(path)
    manifest, pending, index = fixed_inputs()
    head, tree, files = candidate()
    require(
        gate["status"] == "approved-for-test" and gate["approvalSha256"] == APPROVAL,
        "unapproved release",
    )
    require(
        (head, tree, files) == (gate["sourceCommit"], gate["sourceTree"], gate["releaseFiles"]),
        "release entry changed",
    )
    require(gate["technicalChecksSha256"] == suite_evidence(head), "technical proof changed")
    require(
        gate["eligible"] == roster(manifest, pending, index) and gate["missingRunId"] == MISSING,
        "altered release roster",
    )
    require(
        gate["trainingLedgerSha256"] == TRAINING_SHA and gate["manifestSha256"] == MANIFEST_SHA,
        "foreign ledger or manifest",
    )
    checked(EVIDENCE / "training-ledger.json", TRAINING_SHA)
    return gate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("preflight", "issue"))
    args = parser.parse_args()
    details = verify_training_identities()
    if args.action == "preflight":
        print(json.dumps({k: v for k, v in details.items() if k != "eligible"}, indent=2))
        print("Verified 89 eligible endpoints and one missing endpoint.")
        return
    head, tree, files = candidate()
    gate = {
        "status": "approved-for-test",
        "issuedUTC": datetime.datetime.now(datetime.UTC).isoformat(),
        "sourceCommit": head,
        "sourceTree": tree,
        "releaseFiles": files,
        "approvalSha256": APPROVAL,
        "technicalChecksSha256": suite_evidence(head),
        **details,
    }
    sha = write_once(EVIDENCE / "gate.json", gate)
    verify_gate(sha)
    print(sha)


if __name__ == "__main__":
    main()
