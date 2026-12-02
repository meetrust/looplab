import hashlib
from pathlib import Path
from zipfile import ZipFile

import pytest
import torch

from looplab import experiment_plan as study
from looplab.checkpoint import read_checkpoint
from looplab.config import TINY
from looplab.data import TaskDataV2
from looplab.runner import _exact_tensors
from looplab.train import TrainConfig, train


def _draft():
    return {
        "experimentId": "control-smoke",
        "purpose": "technical-smoke",
        "dataProfile": "task-data-v2-default",
        "threads": 1,
        "checkpointEvery": 1,
        "cohorts": [
            {
                "id": "parens-data",
                "task": "parens",
                "mode": "data",
                "base": TINY.with_(context=18, d=8, heads=2, f=16).to_dict(),
                "training": {"steps": 3, "warmup": 1, "eval_every": 2, "batch_size": 2, "device": "cpu"},
                "seeds": [3],
                "controlSeeds": [3],
            }
        ],
    }


def test_control_validation_resume_and_archival(tmp_path, monkeypatch):
    root = tmp_path / "plan"
    draft = _draft()
    sha = study.freeze(root, draft)
    manifest = study.read_json(root / "manifest.json")
    fixed, unshared = [f"parens-data-{variant}-s3" for variant in study.CONTROLS]
    comparisons = manifest["v2BundleLayout"]["shards"]
    assert comparisons[0]["variants"] == ["A_dense", "B_moe", "C_loop_dense", "D_loop_moe"]
    assert comparisons[1]["variants"] == ["D_loop_moe", "D_fixed", "depth_matched_moe"]
    assert len(manifest["runOrder"]) == len(manifest["runs"]) == 6
    assert study.status(root, sha)["runs"][fixed][0]["status"] == "pending"
    with pytest.raises(ValueError, match="requires a new or empty"):
        study.freeze(root, draft)
    with pytest.raises(ValueError, match="SHA-256 differs"):
        study.advance(root, "0" * 64, [fixed])
    with pytest.raises(ValueError, match="unique and declared"):
        study.advance(root, sha, [fixed, fixed])
    assert study.advance(root, sha, [fixed])[fixed]["committedUpdates"] == 1
    control = manifest["runs"][fixed]
    config = TINY.from_dict(control["config"])
    plan = TrainConfig(**control["training"])
    assert config.gate == "fixed" and config.fixed_beta == 1 and config.T == 2
    assert manifest["runs"][unshared]["config"] == config.with_(prelude=0, core=6, coda=0, T=1).to_dict()

    original_eval = study.evaluate_prompts

    def validation_only(model, data, split):
        assert split == "validation"
        return original_eval(model, data, split)

    with monkeypatch.context() as context:
        context.setattr(study, "evaluate_prompts", validation_only)
        state = study.advance(root, sha, [fixed, unshared], max_segments=3)
    assert {row["status"] for row in state.values()} == {"completed"}
    for run_id, progress in state.items():
        directory = root / "runs" / run_id / "attempt-0001"
        trace = study.read_json(directory / "validation.json")
        assert trace["gates"] is None and len(trace["routing"]["rows"]) == 6
        assert all(row["split"] == "validation" for row in trace["evaluation"]["groups"])
        checkpoint = read_checkpoint(directory / progress["checkpoint"]["file"])
        config = TINY.from_dict(manifest["runs"][run_id]["config"])
        full = train(config, TaskDataV2("parens", 18), plan)
        assert _exact_tensors(checkpoint["model"], dict(full.model.state_dict()))
        assert _exact_tensors(checkpoint["optimizer"], full.optimizer_state)
        assert checkpoint["history"]["batch_ids"] == full.history.batch_ids
        assert checkpoint["history"]["lr"] == full.history.lr
    assert study.advance(root, sha, [fixed])[fixed] == state[fixed]
    archive = tmp_path / "partial.zip"
    study.archive(root, sha, archive)
    with ZipFile(archive) as bundle:
        for row in bundle.read("SHA256SUMS").decode().splitlines():
            digest, name = row.split("  ", 1)
            assert hashlib.sha256(bundle.read(name)).hexdigest() == digest
        assert len([name for name in bundle.namelist() if name.endswith("/validation.json")]) == 2


def test_failure_and_interruption_preserve_checkpoint_and_technical_attempt(tmp_path, monkeypatch):
    sha = study.freeze(tmp_path, _draft())
    run_id = "parens-data-D_loop_moe-s3"
    before = study.advance(tmp_path, sha, [run_id])[run_id]

    def interrupted(*args, **kwargs):
        raise KeyboardInterrupt

    with monkeypatch.context() as context:
        context.setattr(study, "train", interrupted)
        with pytest.raises(KeyboardInterrupt):
            study.advance(tmp_path, sha, [run_id])
    paused = study.status(tmp_path, sha)["runs"][run_id][0]
    assert paused["status"] == "paused" and paused["checkpoint"] == before["checkpoint"]
    assert paused["committedUpdates"] == 1
    state = study.advance(tmp_path, sha, [run_id], min_free_bytes=2**52)[run_id]
    assert state["status"] == "blocked" and state["checkpoint"] == before["checkpoint"]

    def failed(*args, **kwargs):
        raise RuntimeError("synthetic technical failure")

    with monkeypatch.context() as context:
        context.setattr(study, "train", failed)
        assert study.advance(tmp_path, sha, [run_id])[run_id]["status"] == "failed"
        with pytest.raises(ValueError, match="requires --retry-reason"):
            study.advance(tmp_path, sha, [run_id])
    state = study.advance(tmp_path, sha, [run_id], retry_reason="test technical retry", max_segments=3)[run_id]
    assert state["status"] == "completed"
    attempts = study.status(tmp_path, sha)["runs"][run_id]
    assert [row["status"] for row in attempts] == ["failed", "completed"]
    assert attempts[0]["checkpoint"] == before["checkpoint"]
    assert attempts[1]["technicalRetryReason"] == "test technical retry"
    assert Path(tmp_path / "runs" / run_id / "attempt-0001" / before["checkpoint"]["file"]).exists()


def test_formal_profile_stays_blocked_and_explicit_device_does_not_fall_back(tmp_path, monkeypatch):
    draft = _draft()
    draft.update(purpose="study", dataProfile="research-03c-v1")
    with pytest.raises(ValueError, match="requires an approved study data profile"):
        study.freeze(tmp_path, draft)
    draft = _draft()
    draft["cohorts"][0]["training"]["device"] = "cuda"
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    sha = study.freeze(tmp_path, draft)
    run_id = "parens-data-D_loop_moe-s3"
    state = study.advance(tmp_path, sha, [run_id])[run_id]
    assert state["status"] == "blocked" and state["checkpoint"] is None and state["committedUpdates"] == 0
