"""Local release-only custody. Never emit a prompt, answer, salt or identity in public receipts."""

from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from looplab.data import TaskDataV2
from looplab.research_data import (
    CONTEXT,
    EXCLUSION_SHA,
    POLICY_SHA,
    TASKS,
    ResearchData,
    _row,
    checked_bytes,
    data_fingerprints,
    encode_json,
    eval_fingerprint,
    hash_ok,
    split_commit,
)
from looplab.task_protocol import fingerprint
from looplab.tokenizer import TASK_CHARS, CharTokenizer

SOURCE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(SOURCE / "tools" / "research03c"))
from freeze_data import _verify  # noqa: E402

ROOT = Path("/private/tmp/looplab-phase03c-training")
STUDY = ROOT / "study"
PRIVATE = ROOT / "release/private"
VERIFIED = PRIVATE / "verified-test"
ARCHIVE = Path.home() / "looplab/python/checkpoints/phase-03c-custody/looplab-phase-03c-test-custody-private.zip"
CIPHERS = ROOT / "custody-encrypted"
RECEIPT_SHA = "06795ad425dfe86ec20e8edf6808b82bc7ce59aae78d8d7fcddba54a42df34a9"
MANIFEST_SHA = "9593a200f5953a04c571a9b2296e7b82b8ba8ac54318ede1115b776e563c87b5"
TEST_COUNTS = {"vartrack": 896, "add": 768, "parens": 1024}
AGE = "/opt/homebrew/bin/age"
AGE_KEYGEN = "/opt/homebrew/bin/age-keygen"


def _private_path(path, mode, *, directory=False):
    info = path.lstat()
    kind = stat.S_ISDIR if directory else stat.S_ISREG
    if (
        not kind(info.st_mode)
        or info.st_uid != os.getuid()
        or stat.S_IMODE(info.st_mode) != mode
        or (not directory and info.st_nlink != 1)
    ):
        raise ValueError("custody path type, owner, link count or permissions differ")
    return info


def custody_metadata() -> dict:
    """Pre-release inspection uses stat only on every sealed/private artifact."""
    receipt = json.loads(checked_bytes(STUDY / "gates/custody.json", RECEIPT_SHA))
    _private_path(PRIVATE, 0o700, directory=True)
    _private_path(ARCHIVE.parent, 0o700, directory=True)
    archive_stat = _private_path(ARCHIVE, 0)
    _private_path(CIPHERS, 0o700, directory=True)
    sizes = {task: _private_path(CIPHERS / f"{task}.test.json.age", 0o600).st_size for task in TASKS}
    if (
        archive_stat.st_size != receipt["recoveryArchiveBytes"]
        or not all(sizes.values())
        or not os.access(AGE, os.X_OK)
    ):
        raise ValueError("sealed recovery material or local age executable is unavailable")
    return {
        "method": receipt["method"],
        "independentThirdPartyCustody": False,
        "sameOwnerCanRestorePermissions": True,
        "archiveMode": "0000",
        "archiveBytes": archive_stat.st_size,
        "recoveryArchiveSha256Commitment": receipt["recoveryArchiveSha256"],
        "ciphertextBytes": sizes,
        "privateDirectoryMode": "0700",
        "sealedMaterialInspectedByStatOnly": True,
    }


def _read_recovery(path, receipt, gate_sha):
    from release_gate import verify_gate
    from scheduler import UNSEAL, require_worker

    verify_gate(gate_sha)
    require_worker(gate_sha, UNSEAL)
    _private_path(path.parent, 0o700, directory=True)
    before = _private_path(path, 0)
    expected_size = receipt["recoveryArchiveBytes"]
    if before.st_size != expected_size or not 0 < expected_size <= 8 * 1024 * 1024:
        raise ValueError("recovery archive size differs")
    # Block ordinary termination until the original mode is restored. Read the already-open FD only afterwards.
    previous_signals = signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGTERM, signal.SIGINT, signal.SIGHUP})
    fd = None
    try:
        try:
            path.chmod(0o400, follow_symlinks=False)
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        finally:
            if fd is None:
                path.chmod(0, follow_symlinks=False)
            else:
                os.fchmod(fd, 0)
    finally:
        signal.pthread_sigmask(signal.SIG_SETMASK, previous_signals)
    with os.fdopen(fd, "rb") as stream:
        if not os.path.samestat(before, _private_path(path, 0)) or not os.path.samestat(before, os.fstat(fd)):
            raise ValueError("recovery archive identity changed during access")
        raw = stream.read(expected_size + 1)
    if len(raw) != expected_size or hashlib.sha256(raw).hexdigest() != receipt["recoveryArchiveSha256"]:
        raise ValueError("recovery archive digest differs")
    return raw


def _identity(archive_raw):
    # The sealed package may nest the identity. No member is ever extracted to the filesystem.
    with zipfile.ZipFile(io.BytesIO(archive_raw)) as bundle:
        members = bundle.infolist()
        if len(members) > 64 or len({m.filename for m in members}) != len(members):
            raise ValueError("ambiguous recovery archive")
        if sum(m.file_size for m in members) > 8 * 1024 * 1024:
            raise ValueError("recovery archive exceeds the sealed format bounds")
        keys = []
        for member in members:
            if member.is_dir() or member.file_size > 8192:
                continue
            keys.extend(re.findall(rb"^AGE-SECRET-KEY-1[0-9A-Z]+\r?$", bundle.read(member), flags=re.MULTILINE))
    if len(keys) != 1:
        raise ValueError("recovery archive must contain exactly one age identity")
    return keys[0].strip() + b"\n"


def _decrypt(cipher, key, task, commitments):
    if hashlib.sha256(cipher).hexdigest() != commitments["encryptedFileSha256"]:
        raise ValueError("sealed ciphertext digest differs")
    read_fd, write_fd = os.pipe()
    try:
        with os.fdopen(write_fd, "wb") as writer:
            writer.write(key)
        result = subprocess.run(
            [AGE, "--decrypt", "--identity", f"/dev/fd/{read_fd}"],
            input=cipher,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            pass_fds=(read_fd,),
            timeout=15,
            check=False,
        )
    finally:
        os.close(read_fd)
    if result.returncode:
        raise ValueError("sealed payload could not be decrypted")
    envelope = json.loads(result.stdout)
    if (
        set(envelope) != {"saltHex", "testRows", "task"}
        or envelope["task"] != task
        or not hash_ok(envelope["saltHex"])
        or not isinstance(envelope["testRows"], list)
    ):
        raise ValueError("decrypted envelope identity differs")
    items = envelope["testRows"]
    raw = encode_json(items)
    if hashlib.sha256(raw).hexdigest() != commitments["plaintextFileSha256"]:
        raise ValueError("test plaintext digest differs")
    if split_commit(items) != commitments["testFingerprint"]:
        raise ValueError("ordered test split commitment differs")
    return raw, items, envelope["saltHex"]


def _write_private(path, raw):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())


def _experiment():
    return json.loads(checked_bytes(STUDY / "experiment/manifest.json", MANIFEST_SHA))


def _verify_rows(public, task, items, policy, exclusions, frozen_proof):
    manifest = public.manifest
    approved = policy["perCell"][task]
    if manifest["cells"] != approved["cells"] or manifest["splits"]["test"]["count"] != len(items):
        raise ValueError("approved test membership or strata differ")
    rows = {split: public.samples(split) for split in ("train", "validation")}
    rows["test"] = tuple(_row(item) for item in items)
    proof = _verify(
        task,
        rows,
        approved["cells"],
        approved["totals"],
        set(exclusions[task]),
        set(exclusions["addUnorderedGroupIds"]) if task == "add" else set(),
        TaskDataV2(task, CONTEXT),
    )
    if any(frozen_proof[name] != value for name, value in proof.items()):
        raise ValueError("three-split verification differs from the original freezing record")
    hashes = data_fingerprints(manifest)
    if {**hashes, "evalFingerprint": eval_fingerprint(task, hashes)} != frozen_proof["hashes"]:
        raise ValueError("data, manifest, tokenizer, split or evaluation fingerprint differs")
    return rows["test"], proof


def _verified_payloads(stage, gate_sha):
    experiment = _experiment()
    receipt = json.loads(checked_bytes(STUDY / "gates/custody.json", RECEIPT_SHA))
    frozen = json.loads(checked_bytes(STUDY / "data/verification.json", experiment["dataVerificationFileSha256"]))
    inputs = ROOT / "inputs/data"
    policy = json.loads((inputs / "research-profile-draft.json").read_bytes())
    exclusions = json.loads((inputs / "archived-prompt-exclusion-ids.json").read_bytes())
    if fingerprint(policy) != POLICY_SHA or fingerprint(exclusions) != EXCLUSION_SHA:
        raise ValueError("original policy or historical exclusion set differs")
    key = _identity(_read_recovery(ARCHIVE, receipt, gate_sha))
    previous_salt, prompt_texts, reports = None, set(), {}
    for task in TASKS:
        commitments = receipt["encryptedPayloads"][task]
        cipher = checked_bytes(CIPHERS / f"{task}.test.json.age", commitments["encryptedFileSha256"])
        raw, items, salt = _decrypt(cipher, key, task, commitments)
        if previous_salt is not None and previous_salt != salt:
            raise ValueError("sealed task envelopes have inconsistent generation salt")
        previous_salt = salt
        public = ResearchData(STUDY / "data", task, experiment["dataManifestFileSha256"][task])
        expected = public.manifest["splits"]["test"]
        if expected != {
            "count": TEST_COUNTS[task],
            "fingerprint": commitments["testFingerprint"],
            "fileSha256": commitments["plaintextFileSha256"],
        }:
            raise ValueError("custody commitments and frozen data manifest disagree")
        rows, proof = _verify_rows(public, task, items, policy, exclusions, frozen["tasks"][task])
        prompt_texts.update(row.prompt for row in rows)
        _write_private(stage / f"{task}.test.json", raw)
        reports[task] = {
            **commitments,
            "testCount": len(rows),
            "hashes": frozen["tasks"][task]["hashes"],
            "threeSplitCounts": proof["independentAnswerAndMetadataChecks"],
            "promptIntersections": proof["promptIntersections"],
            "addGroupIntersections": proof["addGroupIntersections"],
            "context": CONTEXT,
            "maxObservedContext": max(len(row.prompt + row.answer) for row in rows),
            "independentAnswerChecks": len(rows),
            "historicalExclusionsVerified": True,
            "strata": [
                {k: c[k] for k in ("level", "difficulty", "ood", "test")} for c in public.manifest["cells"] if c["test"]
            ],
        }
    if len(prompt_texts) != sum(TEST_COUNTS.values()):
        raise ValueError("test prompts must be unique across the full release")
    return {
        "format": "looplab-03c-verified-test-v1",
        "gateSha256": gate_sha,
        "experimentManifestSha256": MANIFEST_SHA,
        "custodyReceiptSha256": RECEIPT_SHA,
        "recoveryArchiveSha256": receipt["recoveryArchiveSha256"],
        "recoveryArchiveModeAfter": "0000",
        "uniqueTestPrompts": len(prompt_texts),
        "tasks": reports,
    }


def unseal_release(gate_sha: str) -> dict:
    from release_gate import verify_gate
    from scheduler import UNSEAL, require_worker

    verify_gate(gate_sha)
    require_worker(gate_sha, UNSEAL)
    custody_metadata()
    if os.path.lexists(VERIFIED):
        raise ValueError("test release already exists; duplicate unseal refused")
    stage = Path(tempfile.mkdtemp(prefix=".verifying-", dir=PRIVATE))
    try:
        report = _verified_payloads(stage, gate_sha)
        _private_path(ARCHIVE, 0)
        _write_private(stage / "verification.json", encode_json(report))
        stage.rename(VERIFIED)
    finally:
        if stage.exists():
            shutil.rmtree(stage)
    return report


class ReleasedTestData(TaskDataV2):
    def __init__(self, manifest, rows):
        self.context = CONTEXT
        self.tok = CharTokenizer(TASK_CHARS)
        self._manifest = manifest
        self._fingerprints = data_fingerprints(manifest)
        self._samples = {"test": rows}

    def samples(self, split):
        if split != "test":
            raise ValueError("release adapter permits only the verified test split")
        return self._samples[split]


def load_test_data(gate_sha: str, task: str) -> ReleasedTestData:
    from release_gate import verify_gate
    from scheduler import FINALIZE, require_worker

    gate = verify_gate(gate_sha)
    run = require_worker(gate_sha)
    if task not in TASKS or (
        run != FINALIZE and (run, task) not in {(e["runId"], e["task"]) for e in gate["eligible"]}
    ):
        raise ValueError("unapproved worker or evaluation task")
    _private_path(PRIVATE, 0o700, directory=True)
    _private_path(VERIFIED, 0o700, directory=True)
    record = VERIFIED / "verification.json"
    _private_path(record, 0o600)
    report = json.loads(record.read_bytes())
    if (report["format"], report["gateSha256"], report["experimentManifestSha256"], report["custodyReceiptSha256"]) != (
        "looplab-03c-verified-test-v1",
        gate_sha,
        MANIFEST_SHA,
        RECEIPT_SHA,
    ) or report["uniqueTestPrompts"] != sum(TEST_COUNTS.values()):
        raise ValueError("test release is incomplete or bound to another gate")
    manifest = json.loads(
        checked_bytes(STUDY / f"data/{task}.manifest.json", _experiment()["dataManifestFileSha256"][task])
    )
    path = VERIFIED / f"{task}.test.json"
    _private_path(path, 0o600)
    expected = manifest["splits"]["test"]
    items = json.loads(checked_bytes(path, expected["fileSha256"]))
    if not (report["tasks"][task]["testCount"] == len(items) == expected["count"] == TEST_COUNTS[task]) or (
        report["tasks"][task]["testFingerprint"] != expected["fingerprint"]
        or split_commit(items) != expected["fingerprint"]
    ):
        raise ValueError("released membership, count or order differs")
    return ReleasedTestData(manifest, tuple(_row(item) for item in items))
