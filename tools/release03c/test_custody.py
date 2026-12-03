"""Exercise custody only with temporary age identities and deliberately nonformal split memberships."""

import hashlib
import io
import stat
import subprocess
import sys
import types
import zipfile
from collections import defaultdict

import custody as c
import pytest
from looplab import research_data as research
from looplab.data import TaskDataV2
from looplab.task_protocol import SPLITS, TASK_DATA_PROTOCOL, fingerprint

GATE = "4" * 64


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def write(path, value):
    raw = c.encode_json(value)
    c._write_private(path, raw)
    return digest(raw)


def get_rows(task):
    old = TaskDataV2(task, c.CONTEXT)
    by_stratum = defaultdict(list)
    seen = set()
    for row in old.samples("train"):
        group = research.row_group(row) if task == "add" else row.prompt_id
        if group not in seen:
            by_stratum[row.level, row.difficulty, row.answer if task == "parens" else "*"].append(row)
        seen.add(group)
    for (level, difficulty, _), source in by_stratum.items():
        if task == "parens":
            positive = by_stratum.get((level, difficulty, "Y"), [])
            negative = by_stratum.get((level, difficulty, "N"), [])
            batches = list(zip(positive, negative, strict=False))
        else:
            batches = [(row,) for row in source]
        if len(batches) >= 3:
            return old, {split: tuple(rows) for split, rows in zip(SPLITS, batches[:3], strict=True)}
    raise AssertionError("technical fixture has insufficient historical train rows")


@pytest.fixture
def fake(tmp_path, monkeypatch):
    root = tmp_path / "synthetic"
    study, inputs = root / "study", root / "inputs/data"
    private, ciphers, recovery = root / "release/private", root / "cipher", root / "recovery"
    for path in (study / "data", study / "gates", study / "experiment", inputs, private, ciphers, recovery):
        path.mkdir(mode=0o700, parents=True)
    archive = recovery / "fixture.zip"
    for k, v in {
        "ROOT": root,
        "STUDY": study,
        "PRIVATE": private,
        "VERIFIED": private / "verified-test",
        "ARCHIVE": archive,
        "CIPHERS": ciphers,
    }.items():
        monkeypatch.setattr(c, k, v)

    def auth(sha):
        if sha != GATE:
            raise ValueError("synthetic wrong gate")
        return {"eligible": [{"task": task, "runId": f"fixture-{task}"} for task in c.TASKS]}

    active = {"runId": "fixture-unseal"}

    def worker(sha, expected=None):
        auth(sha)
        if expected is not None and active["runId"] != expected:
            raise ValueError("synthetic wrong supervisor state")
        return active["runId"]

    monkeypatch.setitem(sys.modules, "release_gate", types.SimpleNamespace(verify_gate=auth))
    monkeypatch.setitem(
        sys.modules,
        "scheduler",
        types.SimpleNamespace(require_worker=worker, UNSEAL="fixture-unseal", FINALIZE="fixture-finalize"),
    )
    snapshots = {task: get_rows(task) for task in c.TASKS}
    policy = {"perCell": {}}
    excludes = {**{task: [] for task in c.TASKS}, "addUnorderedGroupIds": []}
    for task, (_old, rows) in snapshots.items():
        row = rows["train"][0]
        totals = {split: len(items) for split, items in rows.items()}
        cell = {"level": row.level, "difficulty": row.difficulty, "ood": row.is_ood, **totals}
        policy["perCell"][task] = {"cells": [cell], "totals": totals}
    for module in (c, research):
        monkeypatch.setattr(module, "POLICY_SHA", fingerprint(policy))
        monkeypatch.setattr(module, "EXCLUSION_SHA", fingerprint(excludes))
    counts = {task: len(rows["test"]) for task, (_, rows) in snapshots.items()}
    monkeypatch.setattr(c, "TEST_COUNTS", counts)
    write(inputs / "research-profile-draft.json", policy)
    write(inputs / "archived-prompt-exclusion-ids.json", excludes)
    # Keep every temporary secret in memory, and never print outputs from the key generator.
    key = subprocess.run([c.AGE_KEYGEN], capture_output=True, check=True).stdout
    recipient = subprocess.run([c.AGE_KEYGEN, "-y"], input=key, capture_output=True, check=True).stdout.strip()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("nested/identity.agekey", key)
    archive.write_bytes(buf.getvalue())
    archive.chmod(0)
    receipt = {
        "method": "synthetic local mode-0000 recovery",
        "recoveryArchiveBytes": len(buf.getvalue()),
        "recoveryArchiveSha256": digest(buf.getvalue()),
        "encryptedPayloads": {},
    }
    experiment, frozen = {"dataManifestFileSha256": {}}, {"tasks": {}}
    for task, (old, rows) in snapshots.items():
        approved = policy["perCell"][task]
        m = {
            "profile": research.PROFILE,
            "generator": research.GENERATOR,
            "protocol": TASK_DATA_PROTOCOL,
            "task": task,
            "context": c.CONTEXT,
            "policySha256": c.POLICY_SHA,
            "exclusionSha256": c.EXCLUSION_SHA,
            "tokenizer": old.manifest["tokenizer"],
            "cells": approved["cells"],
            "splits": {},
        }
        for split, selected in rows.items():
            records = [row.to_dict() for row in selected]
            raw = c.encode_json(records)
            m["splits"][split] = {
                "fileSha256": digest(raw),
                "count": len(records),
                "fingerprint": c.split_commit(records),
            }
            if split != "test":
                c._write_private(study / f"data/{task}.{split}.json", raw)
                continue
            envelope = c.encode_json({"saltHex": "33" * 32, "testRows": records, "task": task})
            cipher = subprocess.run(
                [c.AGE, "-e", "-r", recipient], input=envelope, capture_output=True, check=True
            ).stdout
            c._write_private(ciphers / f"{task}.test.json.age", cipher)
            receipt["encryptedPayloads"][task] = {
                "plaintextFileSha256": digest(raw),
                "encryptedFileSha256": digest(cipher),
                "testFingerprint": c.split_commit(records),
            }
        manifest_sha = write(study / f"data/{task}.manifest.json", m)
        experiment["dataManifestFileSha256"][task] = manifest_sha
        hashes = c.data_fingerprints(m)
        proof = c._verify(task, rows, approved["cells"], approved["totals"], set(), set(), old)
        frozen["tasks"][task] = {
            **proof,
            "manifestFileSha256": manifest_sha,
            "hashes": {**hashes, "evalFingerprint": c.eval_fingerprint(task, hashes)},
        }
    monkeypatch.setattr(c, "RECEIPT_SHA", write(study / "gates/custody.json", receipt))
    experiment["dataVerificationFileSha256"] = write(study / "data/verification.json", frozen)
    monkeypatch.setattr(c, "MANIFEST_SHA", write(study / "experiment/manifest.json", experiment))
    return active, snapshots, receipt, policy, excludes, frozen, experiment


def test_guarded_full_release_and_scoring_adapter(fake):
    active, snapshots, *_ = fake
    assert c.custody_metadata()["archiveMode"] == "0000"
    with pytest.raises(ValueError, match="wrong gate"):
        c.unseal_release("0" * 64)
    assert not c.VERIFIED.exists()
    active["runId"] = "fixture-other"
    with pytest.raises(ValueError, match="wrong supervisor"):
        c.unseal_release(GATE)
    active["runId"] = "fixture-unseal"
    report = c.unseal_release(GATE)
    assert report["uniqueTestPrompts"] == 4
    assert stat.S_IMODE(c.ARCHIVE.stat().st_mode) == 0
    assert stat.S_IMODE(c.VERIFIED.stat().st_mode) == 0o700
    assert all(stat.S_IMODE(path.stat().st_mode) == 0o600 for path in c.VERIFIED.iterdir())
    assert set(report["tasks"]) == set(c.TASKS)
    with pytest.raises(ValueError, match="duplicate unseal"):
        c.unseal_release(GATE)
    raw_report = c.encode_json(report)
    assert b"AGE-SECRET" not in raw_report and b'"answer"' not in raw_report and b"saltHex" not in raw_report
    for task in c.TASKS:
        active["runId"] = f"fixture-{task}"
        dataset = c.load_test_data(GATE, task)
        assert [r.to_dict() for r in dataset.samples("test")] == [r.to_dict() for r in snapshots[task][1]["test"]]
        assert next(dataset.evaluation_batches("test", 32)).x.shape[1] == c.CONTEXT
        with pytest.raises(ValueError, match="only the verified test split"):
            dataset.samples("train")
    active["runId"] = "fixture-add"
    with pytest.raises(ValueError, match="unapproved worker"):
        c.load_test_data(GATE, "vartrack")
    with pytest.raises(ValueError, match="wrong gate"):
        c.load_test_data("0" * 64, "add")
    active["runId"] = "fixture-finalize"
    assert c.load_test_data(GATE, "add").samples("test")
    path = c.VERIFIED / "add.test.json"
    path.write_bytes(b"[]\n")
    with pytest.raises(ValueError, match="SHA-256 differs"):
        c.load_test_data(GATE, "add")


def test_archive_digest_mode_restoration_and_ciphertext_tamper(fake):
    _active, _snapshots, receipt, *_ = fake
    with pytest.raises(ValueError, match="archive digest differs"):
        c._read_recovery(c.ARCHIVE, {**receipt, "recoveryArchiveSha256": "0" * 64}, GATE)
    assert stat.S_IMODE(c.ARCHIVE.stat().st_mode) == 0
    path = c.CIPHERS / "parens.test.json.age"
    path.write_bytes(b"tamper")
    with pytest.raises(ValueError, match="SHA-256 differs"):
        c.unseal_release(GATE)
    assert not list(c.PRIVATE.iterdir()) and stat.S_IMODE(c.ARCHIVE.stat().st_mode) == 0


def test_identity_exclusions_membership_and_quota_rejections(fake):
    _active, snapshots, _receipt, policy, excludes, frozen, experiment = fake
    task = "add"
    public = research.ResearchData(c.STUDY / "data", task, experiment["dataManifestFileSha256"][task])
    rows = [r.to_dict() for r in snapshots[task][1]["test"]]
    params = task, rows, policy, excludes, frozen["tasks"][task]
    assert c._verify_rows(public, *params)[0]
    with pytest.raises(ValueError, match="oracle disagrees"):
        c._verify_rows(public, task, [{**rows[0], "answer": "0"}], policy, excludes, frozen["tasks"][task])
    with pytest.raises(ValueError, match="overlaps archived exposure"):
        c._verify_rows(public, task, rows, policy, {**excludes, "add": [rows[0]["id"]]}, frozen["tasks"][task])
    group = research.row_group(snapshots[task][1]["test"][0])
    with pytest.raises(ValueError, match="overlaps archived exposure"):
        c._verify_rows(public, task, rows, policy, {**excludes, "addUnorderedGroupIds": [group]}, frozen["tasks"][task])
    with pytest.raises(ValueError, match="overlap"):
        c._verify_rows(public, task, [public.samples("train")[0].to_dict()], policy, excludes, frozen["tasks"][task])
    with pytest.raises(ValueError, match="stratum quotas"):
        c._verify_rows(public, task, [{**rows[0], "isOod": True}], policy, excludes, frozen["tasks"][task])


def test_original_key_plaintext_and_ordered_commitments(fake):
    _active, _snapshots, receipt, *_ = fake
    with pytest.raises(ValueError, match="wrong gate"):
        c._read_recovery(c.ARCHIVE, receipt, "0" * 64)
    cipher = (c.CIPHERS / "add.test.json.age").read_bytes()
    commitments = receipt["encryptedPayloads"]["add"]
    wrong_key = subprocess.run([c.AGE_KEYGEN], capture_output=True, check=True).stdout
    with pytest.raises(ValueError, match="could not be decrypted"):
        c._decrypt(cipher, wrong_key, "add", commitments)
    key = c._identity(c._read_recovery(c.ARCHIVE, receipt, GATE))
    with pytest.raises(ValueError, match="plaintext digest differs"):
        c._decrypt(cipher, key, "add", {**commitments, "plaintextFileSha256": "0" * 64})
    with pytest.raises(ValueError, match="ordered test split commitment differs"):
        c._decrypt(cipher, key, "add", {**commitments, "testFingerprint": "0" * 64})
    with pytest.raises(ValueError, match="envelope identity differs"):
        c._decrypt(cipher, key, "parens", commitments)
