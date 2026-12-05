"""Offline release fixtures. No official data, keys, ledger or checkpoints are read."""

import hashlib
import json
from copy import deepcopy
from types import SimpleNamespace
from typing import ClassVar

import pytest
import scheduler
import scoring
import torch
from looplab.checkpoint import write_checkpoint
from looplab.config import TINY
from looplab.data import TaskDataV2
from looplab.model import LoopLM
from looplab.tokenizer import TASK_CHARS, CharTokenizer
from looplab.train import TrainConfig, make_optimizer


class TwoPrompts:
    tok = CharTokenizer(TASK_CHARS)
    context = 16
    manifest: ClassVar = {"task": "add", "cells": [{"level": 1, "difficulty": "fixture", "ood": False, "test": 2}]}
    fingerprints: ClassVar = {"dataFingerprint": "a" * 64, "testFingerprint": "b" * 64}
    encode_samples = TaskDataV2.encode_samples

    def samples(self, split):
        assert split == "test"
        return tuple(
            SimpleNamespace(prompt=p, answer=a, level=1, difficulty="fixture", is_ood=False, prompt_id=p)
            for p, a in (("1+2=", "3"), ("2+4=", "6"))
        )


class ThreeThenEos(torch.nn.Module):
    def __init__(self, data):
        super().__init__()
        self.scalar = torch.nn.Parameter(torch.tensor(1.0))
        self.config = SimpleNamespace(context=data.context)
        self.tok = data.tok
        self.inputs = []

    def forward(self, x):
        self.inputs.append(x.tolist())
        ids = torch.where(x == self.tok.encode("=")[0], self.tok.encode("3")[0], self.tok.eos_id)
        logits = torch.nn.functional.one_hot(ids, num_classes=64).float() * self.scalar
        return SimpleNamespace(logits=logits)


def test_real_frozen_prompt_only_and_counts():
    data = TwoPrompts()
    model = ThreeThenEos(data)
    result = scoring.evaluate(model, data, 2)
    assert (result["sampleCount"], result["successCount"], result["teacherForcedSuccessCount"]) == (2, 1, 1)
    assert [t["stopReason"] for t in result["traces"]] == ["correct_eos", "wrong_answer"]
    # One forced diagnostic batch followed by four genuine prompt/autoregressive forwards.
    starts = [x[0] for x in model.inputs[1:]]
    samples = data.samples("test")
    assert starts == [
        prefix for s in samples for prefix in (data.tok.encode(s.prompt), data.tok.encode(s.prompt + "3"))
    ]


@pytest.mark.parametrize("damage", ["count", "stratum", "duplicate-id", "missing", "teacher-as-primary"])
def test_scoring_rejects_bad_denominators_or_records(damage):
    data = TwoPrompts()
    result = scoring.evaluate(ThreeThenEos(data), data, 2)
    if damage == "count":
        result["sampleCount"] = 1
    elif damage == "stratum":
        result["groups"][0]["sampleCount"] = 0
    elif damage == "duplicate-id":
        result["traces"][1]["promptId"] = result["traces"][0]["promptId"]
    elif damage == "missing":
        result["traces"].pop()
    else:
        result["traces"][1]["exactMatch"] = True
    with pytest.raises(ValueError):
        scoring.check_evaluation(result, data, 2)


def test_nonfinite_logits_abort():
    data = TwoPrompts()
    model = ThreeThenEos(data)
    with torch.no_grad():
        model.scalar.fill_(float("nan"))
    with pytest.raises(ValueError, match="nonfinite"):
        scoring.evaluate(model, data, 2)


def test_atomic_private_no_overwrite(tmp_path):
    tmp_path.chmod(0o700)
    path = tmp_path / "synthetic.json"
    h = scoring.publish_private(path, {"result": 1})
    assert path.stat().st_mode & 0o777 == 0o600
    with pytest.raises(FileExistsError):
        scoring.publish_private(path, {"result": 2})
    assert scoring.sha(path) == h and json.loads(path.read_bytes()) == {"result": 1}


def eligibility_fixture():
    items = [{"runId": f"{t}-{j}", "task": t, "seed": j} for t, n in scoring.ELIGIBLE_TASKS.items() for j in range(n)]
    order = [x["runId"] for x in items]
    order.insert(80, scoring.MISSING)
    return (
        {"eligible": items, "missingRunId": scoring.MISSING},
        {
            "runOrder": order,
            "runs": {x["runId"]: {"cohort": x["task"], "seed": x["seed"]} for x in items},
            "cohorts": [{"task": t, "id": t} for t in scoring.ELIGIBLE_TASKS],
        },
    )


def test_qualified_missing_and_identity():
    gate, manifest = eligibility_fixture()
    assert len(scoring.eligible_items(gate, manifest)) == 89
    assert sum(scoring.DENOMINATORS[x["task"]] for x in gate["eligible"]) == 79_616
    for tamper in ("missing", "reordered", "late-add", "task", "seed"):
        altered = deepcopy(gate)
        rows = altered["eligible"]
        if tamper == "missing":
            rows.pop()
        elif tamper == "reordered":
            rows[1], rows[2] = rows[2], rows[1]
        elif tamper == "late-add":
            rows[80]["runId"] = scoring.MISSING
        elif tamper == "task":
            rows[0]["task"] = "add"
        else:
            rows[0]["seed"] = -1
        with pytest.raises(ValueError):
            scoring.eligible_items(altered, manifest)


def test_wrong_hash_and_model_rejected_by_real_v2_loader(tmp_path):
    cfg = TINY.with_(context=16, d=8, heads=2, prelude=0, core=1, coda=0, T=1, f=16, gate="fixed", ffn="dense")
    model = LoopLM(cfg)
    train = TrainConfig(steps=300, batch_size=2, warmup=2, eval_every=50, device="cpu")
    cp = tmp_path / "experiment/runs/mock/attempt-0001/checkpoint-a.pt"
    write_checkpoint(
        cp,
        model,
        make_optimizer(model, train),
        step=0,
        history={"step": []},
        plan=train.checkpoint_plan(),
        data_identity={
            "protocol": "task-data-v2",
            **{
                k: "b" * 64
                for k in (
                    "dataFingerprint",
                    "manifestFingerprint",
                    "tokenizerFingerprint",
                    "trainFingerprint",
                    "validationFingerprint",
                    "testFingerprint",
                )
            },
        },
        train_rng=torch.Generator(),
        validation_rng=torch.Generator(),
    )
    digest = scoring.sha(cp)
    (cp.parent / "progress.json").write_text(
        json.dumps(
            {
                "checkpoint": {"file": cp.name, "sha256": digest},
                "status": "validation-complete",
                "committedUpdates": 300,
            }
        )
    )
    item = {"checkpointPath": str(cp), "checkpointSha256": "a" * 64, "runId": "mock", "seed": 0}
    manifest = {"runs": {"mock": {"config": cfg.with_(heads=1).to_dict()}}}
    with pytest.raises(ValueError, match="digest"):
        scoring.endpoint(item, manifest, tmp_path)
    item["checkpointSha256"] = digest
    with pytest.raises(ValueError, match="model configuration"):
        scoring.endpoint(item, manifest, tmp_path)
    manifest["runs"]["mock"]["config"] = cfg.to_dict()
    with pytest.raises(ValueError, match="checkpoint step"):
        scoring.endpoint(item, manifest, tmp_path)


def ledger_fixture():
    base = {"binding": scheduler.MANIFEST, "invocations": [{"id": "case", "chargedWallSec": 230}]}
    h = hashlib.sha256((json.dumps(base, sort_keys=True, indent=2) + "\n").encode()).hexdigest()
    gate = "e" * 64
    order = ["case", "next"]

    def entry(unit, number):
        return {
            "id": unit,
            "command": scheduler.command(gate, unit),
            "state": "finished",
            "exitCode": 0,
            "stopReason": None,
            "reservedWallSec": 10,
            "chargedWallSec": 2,
            "log": f"{number:04d}-{unit}.log",
        }

    return base, h, gate, order, entry


@pytest.mark.parametrize(
    "case",
    [
        "valid",
        "run-limit",
        "global-limit",
        "duplicate",
        "swapped",
        "prior-change",
        "wrong-hash",
        "bad-charge",
        "failed",
        "interrupted",
        "wrong-worker",
    ],
)
def test_ledger_admission(case):
    base, h, gate, order, entry = ledger_fixture()
    if case == "global-limit":
        base["invocations"].append({"id": "other", "chargedWallSec": 14_166})
        h = hashlib.sha256((json.dumps(base, sort_keys=True, indent=2) + "\n").encode()).hexdigest()
    count = len(base["invocations"])
    row = entry("case", count + 1)
    base["invocations"].append(row)
    if case == "run-limit":
        row["reservedWallSec"] = 11
    elif case == "duplicate":
        base["invocations"].append(entry("case", count + 2))
    elif case == "swapped":
        row["id"] = "next"
    elif case == "prior-change":
        base["invocations"][0]["chargedWallSec"] -= 1
    elif case == "wrong-hash":
        gate = "0" * 64
    elif case == "bad-charge":
        row["chargedWallSec"] = 10.1
    elif case == "failed":
        row["exitCode"] = 2
    elif case == "interrupted":
        row["state"] = "interrupted-reservation"
    elif case == "wrong-worker":
        row["command"] = ["mock"]

    def check():
        return scheduler.inspect_ledger(base, gate, order, original_count=count, original_sha=h)

    if case == "valid":
        assert check() == [row]
    else:
        with pytest.raises((ValueError, scheduler.resources.ResourceStop)):
            check()


def test_second_scoring_retry_rejected():
    base, h, gate, order, entry = ledger_fixture()
    for i in range(2, 4):
        row = entry("case", i)
        row.update(exitCode=75, reservedWallSec=10 if i == 2 else 8)
        base["invocations"].append(row)
    with pytest.raises(scheduler.resources.ResourceStop, match="retry limit"):
        scheduler.inspect_ledger(base, gate, order, original_count=1, original_sha=h)


def test_unsupervised_worker_refused_without_formal_io(monkeypatch, tmp_path):
    monkeypatch.setattr(scheduler, "STUDY", tmp_path)
    monkeypatch.delenv("LOOPLAB_WORKER_LOCK_FD", raising=False)
    with pytest.raises(scheduler.resources.ResourceStop, match="inherited"):
        scheduler.require_worker("e" * 64, "fixture")


@pytest.mark.parametrize("transient", [False, True])
def test_repeated_scheduler_with_real_worker_process(tmp_path, monkeypatch, transient):
    """Run the actual scheduler and frozen supervisor twice against a temporary ledger."""
    import os
    import sys
    from pathlib import Path

    root = tmp_path.resolve()
    study = root / "study"
    release = root / "release"
    (study / "ledger").mkdir(parents=True)
    (study / "experiment/runs/fixture-score/attempt-0001").mkdir(parents=True)
    (release / "evidence").mkdir(parents=True)
    (study / "ledger/.worker.lock").touch()
    base = {"binding": scheduler.MANIFEST, "invocations": [{"id": "fixture-score", "chargedWallSec": 220}]}
    ledger_path = study / "ledger/resources.json"
    scheduler.resources.write_json(ledger_path, base)
    h = scoring.sha(ledger_path)
    (release / "evidence/training-ledger.json").write_bytes(ledger_path.read_bytes())
    gate = "e" * 64
    order = [scheduler.UNSEAL, "fixture-score", "fixture-next", scheduler.FINALIZE]
    source_pkgs = Path(__file__).resolve().parents[2] / "python/src"
    fixture = str(Path(__file__).resolve())
    for name, value in (
        ("ROOT", root),
        ("RELEASE", release),
        ("STUDY", study),
        ("FROZEN", root),
        ("HISTORY", 1),
        ("BASELINE", h),
        ("EXTERNAL", ()),
    ):
        monkeypatch.setattr(scheduler, name, value)
    monkeypatch.setattr(scheduler, "approved", lambda arg: ({"fixture": True}, order) if arg == gate else pytest.fail())
    monkeypatch.setattr(
        scheduler,
        "command",
        lambda g, u: [sys.executable, "-B", "-u", fixture, "worker", "--gate-sha256", g, "--unit", u],
    )
    inspector = scheduler.inspect_ledger
    monkeypatch.setattr(
        scheduler, "inspect_ledger", lambda l, g, o: inspector(l, g, o, original_count=1, original_sha=h)
    )
    from execute import worker_env

    monkeypatch.setitem(worker_env.__globals__, "SOURCE", source_pkgs.parents[1])
    import execute

    monkeypatch.setattr(
        execute,
        "worker_env",
        lambda: {
            **worker_env(),
            "PYTHONPATH": str(source_pkgs),
            "TMPDIR": str(root.parent),
            "SYNTHETIC_TRANSIENT": str(transient),
            "SYNTHETIC_RELEASE_FIXTURE": str(root),
        },
    )
    # Hardware instrumentation itself is covered by the frozen host gates. The fixture
    # uses fixed readings, and really spawns, waits, inherits the lock and publishes.
    monkeypatch.setattr(scheduler.resources, "host_snapshot", lambda root, limits: {"researchBytes": 0})
    monkeypatch.setattr(scheduler.resources, "_rss", lambda proc: 1024)
    previous = Path.cwd()
    mask = os.umask(0o077)
    try:
        scheduler.schedule(gate, "unseal")
        supervise = scheduler.resources.supervise

        def stop_between(ledger, path, lock, unit, *args, **kwargs):
            if unit == "fixture-next":
                raise KeyboardInterrupt
            return supervise(ledger, path, lock, unit, *args, **kwargs)

        monkeypatch.setattr(scheduler.resources, "supervise", stop_between)
        with pytest.raises(KeyboardInterrupt):
            scheduler.schedule(gate, "score")
        preserved = json.loads(ledger_path.read_bytes())["invocations"]
        first_sha = scoring.sha(scheduler.artifact("fixture-score"))
        monkeypatch.setattr(scheduler.resources, "supervise", supervise)
        scheduler.schedule(gate, "score")
        assert json.loads(ledger_path.read_bytes())["invocations"][: len(preserved)] == preserved
        assert scoring.sha(scheduler.artifact("fixture-score")) == first_sha
        before = ledger_path.read_bytes()
        scheduler.schedule(gate, "score")
        assert ledger_path.read_bytes() == before
        # Damage during an independent reload prevents counters or outputs being reused.
        score = scheduler.artifact("fixture-score")
        old = score.read_bytes()
        score.write_bytes(b"{}")
        with pytest.raises(ValueError, match="receipt"):
            scheduler.schedule(gate, "finalize")
        assert ledger_path.read_bytes() == before
        score.write_bytes(old)
        altered = json.loads(before)
        altered["invocations"][-1]["chargedWallSec"] /= 2
        scheduler.resources.write_json(ledger_path, altered)
        with pytest.raises(ValueError, match="receipt"):
            scheduler.schedule(gate, "finalize")
        ledger_path.write_bytes(before)
        scheduler.schedule(gate, "finalize")
    finally:
        os.chdir(previous)
        os.umask(mask)
    entries = json.loads(ledger_path.read_bytes())["invocations"]
    successes = [r for r in entries[1:] if r["exitCode"] == 0]
    assert [r["id"] for r in successes] == order
    assert all(0 < r["chargedWallSec"] <= r["reservedWallSec"] for r in entries[1:])
    assert entries[2]["reservedWallSec"] == 20
    if transient:
        assert len(entries) == 6 and entries[2]["exitCode"] == 75
        assert entries[2]["id"] == entries[3]["id"]
        assert entries[3]["reservedWallSec"] == pytest.approx(20 - entries[2]["chargedWallSec"])
        diag = release / "private/worker-logs/0003-fixture-score.failure.json"
        assert json.loads(diag.read_bytes())["exceptionClass"] == "TechnicalScoreError"
    assert json.loads(score.read_bytes())["evaluation"]["sampleCount"] == 2


def test_synthetic_age_to_frozen_model_evaluation(tmp_path, monkeypatch):
    import custody
    import test_custody

    active, snapshots, *_ = test_custody.fake.__wrapped__(tmp_path, monkeypatch)
    report = custody.unseal_release(test_custody.GATE)
    assert report["uniqueTestPrompts"] == 4
    cfg = TINY.with_(
        context=48, vocab=64, d=8, heads=2, prelude=0, core=1, coda=0, T=1, f=16, gate="fixed", ffn="dense"
    )
    with torch.random.fork_rng(devices=[]):
        torch.manual_seed(10)
        for task in custody.TASKS:
            active["runId"] = "fixture-" + task
            data = custody.load_test_data(test_custody.GATE, task)
            result = scoring.evaluate(LoopLM(cfg).eval(), data, len(snapshots[task][1]["test"]))
            assert len(result["traces"]) == result["sampleCount"] == report["tasks"][task]["testCount"]


def test_external_disk_and_admin_reservation(tmp_path, monkeypatch):
    file = tmp_path / "synthetic-archive"
    file.write_bytes(b"x" * 8192)
    file.chmod(0)
    monkeypatch.setattr(scheduler, "EXTERNAL", (tmp_path.resolve(),))
    limits, extra = scheduler.remaining_disk_limits(scheduler.UNSEAL)
    assert extra >= 8192 and limits.disk == scheduler.resources.FORMAL.disk - extra
    assert limits.per_run == 240
    monkeypatch.setattr(scheduler.shutil, "disk_usage", lambda _: SimpleNamespace(free=1))
    with pytest.raises(ValueError, match="free disk"):
        scheduler.remaining_disk_limits("fixture")


def test_failure_frames_exclude_private_text(tmp_path, monkeypatch, capsys):
    logs = tmp_path / "private/worker-logs"
    logs.mkdir(parents=True, mode=0o700)
    monkeypatch.setattr(scheduler, "RELEASE", tmp_path)
    monkeypatch.setattr(scheduler, "STUDY", tmp_path)
    (tmp_path / "ledger").mkdir()
    (tmp_path / "ledger/resources.json").write_text(json.dumps({"invocations": [{"log": "0123-fixture.log"}]}))
    monkeypatch.setattr(scheduler, "require_worker", lambda g, u: u)
    try:
        raise ValueError("private-example-target")
    except ValueError as exc:
        scheduler.record_worker_error(exc, "e" * 64, "fixture")
    p = logs / "0123-fixture.failure.json"
    assert p.stat().st_mode & 0o777 == 0o600
    captured = capsys.readouterr().err
    assert "private-example-target" not in p.read_text() + captured
    assert "ValueError" in captured and json.loads(p.read_bytes())["frames"][-1]["module"] == "test_scoring.py"


def fixture_subprocess():
    import os
    import sys
    from pathlib import Path

    # This synthetic child has no production entry point and can only use a pytest temp root.
    from tempfile import gettempdir

    root = Path(os.environ["SYNTHETIC_RELEASE_FIXTURE"]).resolve()
    assert root.is_relative_to(Path(gettempdir()).resolve()) and any("pytest" in p for p in root.parts)
    scheduler.RELEASE = root / "release"
    scheduler.STUDY = root / "study"
    scheduler.command = lambda g, u: [
        sys.executable,
        "-B",
        "-u",
        str(Path(__file__).resolve()),
        "worker",
        "--gate-sha256",
        g,
        "--unit",
        u,
    ]
    gate, unit = sys.argv[3], sys.argv[5]
    assert scheduler.require_worker(gate, unit) == unit
    if (
        os.environ["SYNTHETIC_TRANSIENT"] == "True"
        and unit == "fixture-score"
        and len(json.loads((scheduler.STUDY / "ledger/resources.json").read_bytes())["invocations"]) == 3
    ):
        import errno

        try:
            raise scoring.TechnicalScoreError(errno.EAGAIN, "synthetic transient filesystem error")
        except scoring.TechnicalScoreError as exc:
            scheduler.record_worker_error(exc, gate, unit)
            raise SystemExit(75) from None
    data = TwoPrompts()
    result = (
        {"evaluation": scoring.evaluate(ThreeThenEos(data), data, 2)}
        if unit in ("fixture-score", "fixture-next")
        else {"unit": unit}
    )
    checksum = scoring.publish_private(scheduler.artifact(unit), result)
    print(json.dumps({"unit": unit, "sha256": checksum}))


if __name__ == "__main__":
    fixture_subprocess()
