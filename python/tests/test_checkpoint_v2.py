from __future__ import annotations

import datetime as dt
import math
import pickle
import random
import struct
import zipfile
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest
import torch

from looplab import checkpoint as checkpoint_module
from looplab.checkpoint import (
    CHECKPOINT_VERSION,
    MAX_CHECKPOINT_BYTES,
    CheckpointError,
    read_checkpoint,
    read_trusted_legacy_checkpoint,
    restore_checkpoint,
    restore_model,
    write_checkpoint,
)
from looplab.config import TINY
from looplab.data import TaskData
from looplab.model import LoopLM
from looplab.router import TopKRouter
from looplab.train import TrainConfig, make_optimizer, train

CONFIG = TINY.with_(context=16, d=8, heads=2, prelude=0, core=1, coda=0, T=1, f=16, gate="fixed", ffn="dense")
TRAIN = TrainConfig(steps=12, batch_size=2, warmup=2, eval_every=3, device="cpu")
DATA = {
    "protocol": "task-data-v2",
    "dataFingerprint": "a" * 64,
    "manifestFingerprint": "b" * 64,
    "tokenizerFingerprint": "c" * 64,
    "trainFingerprint": "d" * 64,
    "validationFingerprint": "e" * 64,
    "testFingerprint": "f" * 64,
}


@pytest.fixture
def saved(tmp_path):
    model = LoopLM(CONFIG)
    optimizer = make_optimizer(model, TRAIN)
    batch = torch.tensor([[2, 4], [3, 5]])
    model(batch, batch).loss.backward()
    optimizer.step()
    path = tmp_path / "checkpoint.pt"
    streams = dict(train_rng=torch.Generator().manual_seed(7), validation_rng=torch.Generator().manual_seed(9))
    identity = dict(plan=TRAIN.checkpoint_plan(), data_identity=DATA)
    write_checkpoint(path, model, optimizer, step=1, history={"step": [1]}, **identity, **streams)
    return path, model, optimizer, identity, streams


def _draw(streams):
    return (
        random.random(),
        random.gauss(0, 1),
        float(np.random.random()),
        float(np.random.standard_normal()),
        torch.rand(()).item(),
        torch.rand((), generator=streams["train_rng"]).item(),
        torch.rand((), generator=streams["validation_rng"]).item(),
    )


def test_restores_all_cpu_rng_and_state_without_model_load_rng_effect(saved):
    path, model, optimizer, identity, streams = saved
    expected_rng_values = _draw(streams)
    torch_rng = torch.random.get_rng_state()
    with patch("torch.load", wraps=torch.load) as loader:
        loaded = restore_model(path)
        assert loader.call_count == 1
        assert loader.call_args.kwargs == {"weights_only": True, "map_location": "cpu"}
    assert torch.equal(torch_rng, torch.random.get_rng_state())
    reconstructed = LoopLM(CONFIG)
    restored_optimizer = make_optimizer(reconstructed, TRAIN)
    returned = restore_checkpoint(path, reconstructed, restored_optimizer, **identity, **streams)
    assert returned == (1, {"step": [1]})
    assert _draw(streams) == expected_rng_values
    for name, value in model.state_dict().items():
        assert torch.equal(loaded.state_dict()[name], value)
        assert torch.equal(reconstructed.state_dict()[name], value)
    expected_optimizer = optimizer.state_dict()
    supplied_optimizer = restored_optimizer.state_dict()
    assert supplied_optimizer["param_groups"] == expected_optimizer["param_groups"]
    for param_id, values in expected_optimizer["state"].items():
        for key, tensor in values.items():
            assert torch.equal(tensor, supplied_optimizer["state"][param_id][key])


@pytest.mark.parametrize(
    ("identity_key", "key", "changed", "diagnostic"),
    [
        ("plan", "steps", 6, "training plan mismatch"),
        ("plan", "warmup", 1, "training plan mismatch"),
        ("data_identity", "dataFingerprint", "0" * 64, "identity mismatch"),
        ("data_identity", "tokenizerFingerprint", "0" * 64, "identity mismatch"),
        ("data_identity", "manifestFingerprint", "0" * 64, "identity mismatch"),
        ("data_identity", "testFingerprint", "0" * 64, "identity mismatch"),
    ],
)
def test_incompatible_resume_preserves_caller_state(saved, identity_key, key, changed, diagnostic):
    path, _, _, identity, streams = saved
    model = LoopLM(CONFIG)
    optimizer = make_optimizer(model, TRAIN)
    identity[identity_key] = {**identity[identity_key], key: changed}
    saved_embed = model.embed.weight.detach().clone()
    saved_rng = torch.random.get_rng_state()
    with pytest.raises(CheckpointError, match=diagnostic):
        restore_checkpoint(path, model, optimizer, **identity, **streams)
    assert torch.equal(model.embed.weight, saved_embed)
    assert torch.equal(torch.random.get_rng_state(), saved_rng)
    assert not optimizer.state


def test_rejects_mismatched_model_config(saved):
    path, _, _, identity, streams = saved
    model = LoopLM(CONFIG.with_(balance_coef=0.11))
    with pytest.raises(CheckpointError, match="model configuration mismatch"):
        restore_checkpoint(path, model, make_optimizer(model, TRAIN), **identity, **streams)


def _change(state, key):
    match key:
        case "version":
            state["version"] = CHECKPOINT_VERSION + ".unknown"
        case "runtime":
            state["runtime"]["torch"] = "0.0.0"
        case "model_shape":
            state["model"]["embed.weight"] = torch.zeros((1, 1))
        case "model_nonfinite":
            state["model"]["embed.weight"][0, 0] = float("nan")
        case "tied_weights":
            state["model"]["embed.weight"] = state["model"]["embed.weight"].clone() + 1
        case "plan":
            state["plan"].pop("weight_decay")
        case "horizon":
            state["plan"]["scheduleHorizon"] = 6
        case "optimizer_lr":
            state["optimizer"]["param_groups"][0]["lr"] = 1.0
        case "step":
            state["step"] = 13
        case "rng":
            state["rng"]["numpy"][1][50] = -1
        case "optimizer_options":
            state["optimizer"]["param_groups"][0]["eps"] = 0.1
        case "optimizer_count":
            next(iter(state["optimizer"]["state"].values()))["step"] = torch.tensor(5.0)
        case "optimizer_missing":
            embedding_id = state["optimizer"]["param_groups"][0]["params"][0]
            del state["optimizer"]["state"][embedding_id]
        case "optimizer_lagging":
            state["step"] = 2
        case "optimizer_shape":
            next(iter(state["optimizer"]["state"].values()))["exp_avg"] = torch.zeros((1, 1))
        case "unapproved_pickle":
            state["history"]["unexpected"] = dt.date(2026, 12, 2)
        case "storage_extent":
            state["model"]["embed.weight"] = torch.zeros((2, CONFIG.d))[:1]
        case _:
            raise AssertionError(key)


@pytest.mark.parametrize(
    ("key", "diagnostic"),
    [
        ("version", "version"),
        ("runtime", "runtime mismatch"),
        ("model_shape", "model Tensor"),
        ("model_nonfinite", "non-finite checkpoint Tensor"),
        ("tied_weights", "tied embedding"),
        ("plan", "training plan fields"),
        ("horizon", "schedule horizon"),
        ("optimizer_lr", "optimizer learning rate"),
        ("step", "checkpoint step"),
        ("rng", "invalid checkpoint RNG"),
        ("optimizer_options", "optimizer group"),
        ("optimizer_count", "AdamW step"),
        ("optimizer_missing", "AdamW missing state for embed.weight"),
        ("optimizer_lagging", "AdamW step does not match the global step for embed.weight"),
        ("optimizer_shape", "AdamW exp_avg"),
        ("unapproved_pickle", "unsupported pickle type"),
        ("storage_extent", "Tensor extent"),
    ],
)
def test_rejects_invalid_checkpoint_state(saved, key, diagnostic):
    path, _, _, identity, streams = saved
    state = read_checkpoint(path)
    _change(state, key)
    torch.save(state, path, pickle_protocol=2)
    model = LoopLM(CONFIG)
    optimizer = make_optimizer(model, TRAIN)
    with pytest.raises(CheckpointError, match=diagnostic):
        restore_checkpoint(path, model, optimizer, **identity, **streams)


def test_archive_corruption_and_resource_limits_are_rejected_before_torch_load(saved, tmp_path):
    path, *_ = saved
    truncated = tmp_path / "truncated.pt"
    truncated.write_bytes(path.read_bytes()[:64])
    oversize = tmp_path / "oversize.pt"
    with oversize.open("wb") as stream:
        stream.truncate(MAX_CHECKPOINT_BYTES + 1)
    with zipfile.ZipFile(path) as archive:
        tensor_record = next(member for member in archive.infolist() if "/data/" in member.filename)
    with path.open("r+b") as stream:
        stream.seek(tensor_record.header_offset + 26)
        name_bytes, extra_bytes = struct.unpack("<HH", stream.read(4))
        stream.seek(tensor_record.header_offset + 30 + name_bytes + extra_bytes)
        position = stream.tell()
        byte = stream.read(1)
        stream.seek(position)
        stream.write(bytes([byte[0] ^ 1]))
    with patch("torch.load", side_effect=AssertionError("invalid input reached torch.load")):
        for invalid, message in [(truncated, "cannot load"), (oversize, "size limit"), (path, "CRC")]:
            with pytest.raises(CheckpointError, match=message):
                read_checkpoint(invalid)


def test_safe_loader_error_is_not_retried(saved):
    path, *_ = saved
    with (
        patch("torch.load", side_effect=pickle.UnpicklingError("not allowed")) as loader,
        pytest.raises(CheckpointError, match="not allowed"),
    ):
        read_checkpoint(path)
    assert loader.call_count == 1
    assert loader.call_args.kwargs == {"weights_only": True, "map_location": "cpu"}


def test_sparse_adamw_allows_unused_experts_and_rejects_partially_missing_expert(tmp_path):
    config = CONFIG.with_(ffn="moe", E=2, k=1)
    model = LoopLM(config)
    optimizer = make_optimizer(model, TRAIN)
    with torch.no_grad():
        for module in model.modules():
            if isinstance(module, TopKRouter):
                module.proj.weight.zero_()
    batch = torch.tensor([[2, 4], [3, 5]])
    model(batch, batch).loss.backward()
    optimizer.step()
    path = tmp_path / "sparse.pt"
    streams = dict(train_rng=torch.Generator(), validation_rng=torch.Generator())
    identity = dict(plan=TRAIN.checkpoint_plan(), data_identity=DATA)
    write_checkpoint(path, model, optimizer, step=1, history={"step": [1]}, **identity, **streams)
    state = read_checkpoint(path)
    restored = LoopLM(config)
    opt = make_optimizer(restored, TRAIN)
    assert restore_checkpoint(path, restored, opt, **identity, **streams)[0] == 1
    names = {param: name for name, param in model.named_parameters()}
    expert_ids = {
        index: names[param]
        for group, live in zip(state["optimizer"]["param_groups"], optimizer.param_groups, strict=True)
        for index, param in zip(group["params"], live["params"], strict=True)
        if ".experts." in names[param]
    }
    active = [index for index in expert_ids if index in state["optimizer"]["state"]]
    inactive = [index for index in expert_ids if index not in state["optimizer"]["state"]]
    assert len(active) == len(inactive) == 3
    del state["optimizer"]["state"][active[0]]
    torch.save(state, path)
    with pytest.raises(CheckpointError, match="AdamW incomplete or inconsistent state"):
        restore_checkpoint(path, restored, opt, **identity, **streams)


def test_zero_step_training_preserves_measured_terminal_nll(tmp_path):
    config = CONFIG.with_(context=48)
    plan = TrainConfig(steps=0, batch_size=2, warmup=2, eval_batches=1, device="cpu")
    path = tmp_path / "untrained.pt"
    result = train(config, TaskData("parens", 48), plan, checkpoint=path)
    state = read_checkpoint(path)
    assert state["step"] == 0
    assert state["optimizer"]["state"] == {}
    assert state["metrics"] == {**result.final_validation.record(), "batchIds": []}


def test_terminal_metrics_are_nullable_and_math_validated(saved):
    path, model, optimizer, identity, streams = saved
    assert read_checkpoint(path)["metrics"] is None
    metrics = {
        "nllTotal": 10.0,
        "supervisedPositions": 8,
        "loss": 1.25,
        "perplexity": math.exp(1.25),
        "batchIds": ["0" * 64],
    }
    with pytest.raises(CheckpointError, match="terminal metrics"):
        write_checkpoint(path, model, optimizer, step=1, history={"step": [1]}, metrics=metrics, **identity, **streams)
    identity["plan"] = TrainConfig(steps=1, batch_size=2, warmup=2, eval_every=3, device="cpu").checkpoint_plan()
    write_checkpoint(path, model, optimizer, step=1, history={"step": [1]}, metrics=metrics, **identity, **streams)
    state = read_checkpoint(path)
    assert state["metrics"] == metrics
    torch.save({**state, "metrics": None}, path)
    with pytest.raises(CheckpointError, match="terminal metrics are required"):
        read_checkpoint(path)
    for changes, diagnostic in (
        ({"supervisedPositions": 0}, "supervised positions"),
        ({"loss": 1.5}, "NLL and perplexity"),
        ({"perplexity": 0}, "NLL and perplexity"),
        ({"batchIds": []}, "batch IDs"),
    ):
        torch.save({**state, "metrics": {**metrics, **changes}}, path, pickle_protocol=2)
        with pytest.raises(CheckpointError, match=diagnostic):
            read_checkpoint(path)


def test_atomic_replace_failure_preserves_previous_checkpoint(saved):
    path, model, optimizer, identity, streams = saved
    original = path.read_bytes()
    with (
        patch.object(checkpoint_module.os, "replace", side_effect=OSError("interrupted publication")),
        pytest.raises(CheckpointError, match="interrupted publication"),
    ):
        write_checkpoint(path, model, optimizer, step=1, history={"step": [1], "replaced": True}, **identity, **streams)
    assert path.read_bytes() == original
    assert list(path.parent.iterdir()) == [path]


def test_legacy_requires_explicit_trust_and_still_uses_restricted_loader(saved, tmp_path):
    _, model, optimizer, _, streams = saved
    path = Path(tmp_path) / "legacy.pt"
    torch.save(
        {
            "model": model.state_dict(),
            "optimizer": optimizer.state_dict(),
            "step": 1,
            "config": CONFIG.to_dict(),
            "train_config": TRAIN.checkpoint_plan(),
            "history": {"step": [1]},
            "data_rng": streams["train_rng"].get_state(),
            "torch_rng": torch.get_rng_state(),
        },
        path,
    )
    with pytest.raises(CheckpointError):
        read_checkpoint(path)
    with patch("torch.load", wraps=torch.load) as loader:
        legacy = read_trusted_legacy_checkpoint(path)
        assert legacy["step"] == 1
        assert loader.call_count == 1
        assert loader.call_args.kwargs == {"weights_only": True, "map_location": "cpu"}
