import json

import pytest
import torch

from looplab.config import REFERENCE, TINY
from looplab.exchange import load_bundle
from looplab.runner import run_experiment
from looplab.train import TrainConfig


def test_four_architectures_train_resume_evaluate_and_export(tmp_path):
    base = TINY.with_(context=18, d=8, heads=2, f=16)
    plan = TrainConfig(steps=4, warmup=1, eval_every=2, batch_size=2, device="cpu")
    root = tmp_path / "pilot"
    bundle = run_experiment(root, "checkpoint-smoke", "parens", base, plan, [3], "data", "pytest", interrupt_after=2)
    assert load_bundle(root / "experiment-v2.json") == bundle
    assert bundle["comparison"]["status"] == "complete"
    assert len(bundle["runs"]) == 4
    run_batch_ids = []
    for row in bundle["runs"]:
        out = root / row["id"]
        assert row["status"] == "completed"
        assert {group["split"] for group in row["final"]["evaluation"]} == {"validation", "test"}
        assert row["budget"]["totals"]["optimizerUpdates"] == 4
        evidence = json.loads((out / "resume.json").read_text())
        assert evidence["pausedStep"] == 2
        comparison = evidence["comparison"]
        assert all(value for value in comparison.values())
        assert comparison["model"]["exact"] and comparison["optimizer"]["exact"]
        run_batch_ids.append([step["batchFingerprint"] for step in row["budget"]["steps"]])
        assert (out / "paused.pt").exists()
        assert (out / "final.pt").exists()
    assert all(identities == run_batch_ids[0] for identities in run_batch_ids)


def test_runner_unavailable_device_writes_explicit_blocked(tmp_path, monkeypatch):
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    base = TINY.with_(context=18, d=8, heads=2, f=16)
    plan = TrainConfig(steps=2, warmup=1, eval_every=2, batch_size=2, device="cuda")
    bundle = run_experiment(tmp_path, "blocked-smoke", "parens", base, plan, [3], "data", "pytest")
    assert bundle["comparison"]["status"] == "partial"
    for row in bundle["runs"]:
        assert row["status"] == "blocked"
        assert row["final"] is None
        assert row["runtime"]["trainDurationSec"] is None
        assert row["budget"]["totals"]["optimizerUpdates"] == 0


def test_reference_mixed_scale_rejected_before_training(tmp_path):
    with pytest.raises(ValueError, match="mixes model scales"):
        run_experiment(
            tmp_path, "mixed", "parens", REFERENCE, TrainConfig(steps=1, warmup=0, device="cpu"), [3], "data", "pytest"
        )
    assert not list(tmp_path.iterdir())


def test_runner_standalone_keeps_unmodified_reference_identity_without_training(tmp_path, monkeypatch):
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    plan = TrainConfig(steps=1, warmup=0, eval_every=1, batch_size=1, device="cuda")
    bundle = run_experiment(tmp_path, "reference", "parens", REFERENCE, plan, [3], "standalone", "pytest")
    (run,) = bundle["runs"]
    assert bundle["comparison"]["mode"] == "standalone"
    assert run["variant"] == "D_loop_moe"
    assert run["config"]["vocab"] == 4096 and run["plan"]["actualN"] == 512
    assert run["params"]["total"] == 8_396_034 and run["scale"] == "reference"
    assert run["status"] == "blocked" and run["final"] is None
