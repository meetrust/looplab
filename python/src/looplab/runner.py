"""Frozen V2 task experiment runner. Each export retains the measured run and its evidence."""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import platform
import subprocess
import time
from dataclasses import asdict, replace
from pathlib import Path

import torch

from .ablation import VARIANT_ORDER, match_variants
from .config import ModelConfig, count_parameters, executed_params_per_token
from .data import TaskDataV2
from .evaluation import MAX_NEW_TOKENS, PROMPT_EVALUATION_PROTOCOL, evaluate_prompts, evaluation_mode
from .exchange import (
    MAX_BUNDLE_ARRAY,
    MAX_RUNS,
    export_bundle,
    fill_matching,
    model_config_record,
    scale_for,
    version_record,
)
from .model import LoopLM
from .task_protocol import fingerprint
from .train import History, TrainConfig, TrainResult, summarize_budget, train
from .utils import device_label, pick_device


def _write_json(path: Path, value: dict) -> str:
    payload = (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False) + "\n").encode()
    path.write_bytes(payload)
    return hashlib.sha256(payload).hexdigest()


def _sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _source() -> dict:
    root = Path(__file__).resolve().parents[3]

    def git(*args: str) -> str:
        return subprocess.check_output(["git", "-C", str(root), *args], text=True).strip()

    return {"commit": git("rev-parse", "HEAD"), "dirty": bool(git("status", "--porcelain"))}


def _routing_diagnostic(model: LoopLM, data: TaskDataV2) -> tuple[dict | None, dict | None]:
    device = next(model.parameters()).device
    batch = data.encode_samples(data.samples("validation")[:32])
    x = batch.x.to(device)
    valid = batch.valid_input_mask.to(device)
    previous = model.loop.record
    with evaluation_mode(model, device):
        try:
            model.loop.record = True
            output = model(x)
        finally:
            model.loop.record = previous
        route_rows, uses = [], {}
        for name, route in output.routes:
            count, mean, balance = route.valid_statistics(valid)
            uses[name] = uses.get(name, -1) + 1
            route_rows.append(
                {
                    "layer": f"{name}@r{uses[name]}",
                    "processedCounts": route.counts.tolist(),
                    "validCounts": count.tolist(),
                    "validMeanProbability": mean.tolist(),
                    "validBalanceLoss": float(balance),
                }
            )
        valid_positions = int(valid.sum())
        routing = (
            {"processedPositions": x.numel(), "validPositions": valid_positions, "rows": route_rows}
            if route_rows
            else None
        )
        gates = None
        if model.loop.gates is not None:
            values = [beta.squeeze(-1)[valid] for beta in model.loop.betas]
            gates = {
                "validPositions": valid_positions,
                "meanBeta": [float(x.mean()) for x in values],
                "histogram": [torch.histc(x.float(), bins=10, min=0, max=1).long().tolist() for x in values],
            }
    return routing, gates


def _exact_tensors(a, b) -> bool:
    if isinstance(a, torch.Tensor):
        return isinstance(b, torch.Tensor) and a.dtype == b.dtype and torch.equal(a, b)
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_exact_tensors(value, b[key]) for key, value in a.items())
    if isinstance(a, (list, tuple)):
        return len(a) == len(b) and all(_exact_tensors(x, y) for x, y in zip(a, b, strict=True))
    return a == b


def _tensor_comparison(a: dict, b: dict) -> dict:
    tensors = 0
    exact = _exact_tensors(a, b)
    max_delta = 0.0

    def visit(before, after):
        nonlocal tensors, max_delta
        if isinstance(before, torch.Tensor):
            tensors += 1
            max_delta = max(max_delta, float((before.double() - after.double()).abs().max()))
        elif isinstance(before, dict):
            for key, value in before.items():
                visit(value, after[key])
        elif isinstance(before, (list, tuple)):
            for x, y in zip(before, after, strict=True):
                visit(x, y)

    if exact:
        visit(a, b)
    return {"exact": exact, "tensorCount": tensors, "maximumAbsoluteDelta": max_delta if exact else None}


def _resume_measurement(full: TrainResult, resumed: TrainResult) -> dict:
    a, b = asdict(full.history), asdict(resumed.history)
    a.pop("budget_train_duration_sec")
    b.pop("budget_train_duration_sec")
    return {
        "batchAndSampleIdsExact": a["batch_ids"] == b["batch_ids"] and a["sample_ids"] == b["sample_ids"],
        "validationBatchIdsExact": (
            a["validation_batch_ids"] == b["validation_batch_ids"]
            and full.final_validation_batch_ids == resumed.final_validation_batch_ids
        ),
        "learningRatesExact": a["lr"] == b["lr"],
        "lmLossExact": a["train_loss"] == b["train_loss"],
        "auxiliaryLossExact": a["aux_loss"] == b["aux_loss"],
        "objectiveExact": a["objective"] == b["objective"],
        "scientificHistoryExact": a == b,
        "cumulativeCountsExact": (
            full.training_budget["cumulative"]["totals"] == resumed.training_budget["cumulative"]["totals"]
        ),
        "validationResultExact": full.final_validation == resumed.final_validation,
        "model": _tensor_comparison(full.model.state_dict(), resumed.model.state_dict()),
        "optimizer": _tensor_comparison(full.optimizer_state, resumed.optimizer_state),
    }


def _run_plan(config: ModelConfig, t: TrainConfig) -> dict:
    return {
        "steps": t.steps,
        "batchSize": t.batch_size,
        "actualN": config.context,
        "warmup": t.warmup,
        "evalEvery": t.eval_every,
        "evalBatches": t.eval_batches,
        "lr": t.lr,
        "minLrRatio": t.min_lr_ratio,
        "weightDecay": t.weight_decay,
        "gradClip": t.grad_clip,
        "optimizer": "adamw",
        "betas": [0.9, 0.95],
        "epsilon": 1e-8,
    }


def _data_record(data: TaskDataV2) -> dict:
    fingerprints = data.fingerprints
    return {
        "fingerprint": fingerprints["dataFingerprint"],
        **{name: value for name, value in fingerprints.items() if name != "dataFingerprint"},
        "evalFingerprint": fingerprint(
            [
                PROMPT_EVALUATION_PROTOCOL,
                MAX_NEW_TOKENS,
                data.manifest["task"],
                fingerprints["tokenizerFingerprint"],
                fingerprints["validationFingerprint"],
                fingerprints["testFingerprint"],
            ]
        ),
        **{
            f"{split}Levels": sorted({row.level for row in data.samples(split)})
            for split in ("train", "validation", "test")
        },
    }


def _record_run(
    directory: Path,
    config: ModelConfig,
    data: TaskDataV2,
    t: TrainConfig,
    variant: str,
    command: str,
    interrupt_after: int | None,
) -> dict:
    directory.mkdir()
    history = History()
    result = prefix = None
    diagnostics_duration = None
    final, routing, gates, reason = None, None, None, None
    status = "completed"
    device = pick_device(t.device)
    checkpoint_path = directory / "final.pt"
    blocked = (device.type == "cuda" and not torch.cuda.is_available()) or (
        device.type == "mps" and not torch.backends.mps.is_available()
    )
    if blocked:
        status, reason = "blocked", f"requested device unavailable: {device}"
    else:
        try:
            if interrupt_after is not None:
                pause = directory / "paused.pt"
                full = train(config, data, t)
                prefix = train(config, data, t, checkpoint=pause, stop_after=interrupt_after)
                result = train(config, data, t, checkpoint=checkpoint_path, resume=pause, history=history)
                comparison = _resume_measurement(full, result)
                _write_json(
                    directory / "resume.json",
                    {
                        "plan": t.checkpoint_plan(),
                        "pausedStep": interrupt_after,
                        "pausedCheckpointSha256": _sha256(pause),
                        "finalCheckpointSha256": _sha256(checkpoint_path),
                        "uninterruptedHistory": asdict(full.history),
                        "resumedHistory": asdict(result.history),
                        "uninterruptedValidation": full.final_validation.record(),
                        "resumedValidation": result.final_validation.record(),
                        "segmentBudgets": [prefix.training_budget, result.training_budget],
                        "comparison": comparison,
                    },
                )
                if any(not (check if isinstance(check, bool) else check["exact"]) for check in comparison.values()):
                    raise ValueError("uninterrupted and resumed CPU measurements differ")
            else:
                result = train(config, data, t, checkpoint=checkpoint_path, history=history)
            diagnostics_start = time.perf_counter()
            routing, gates = _routing_diagnostic(result.model, data)
            traces = [evaluate_prompts(result.model, data, split) for split in ("validation", "test")]
            final = {
                "validation": result.final_validation.record(),
                "evaluation": [row for trace in traces for row in trace["groups"]],
                "traceFingerprint": _write_json(directory / "evaluation.json", {"splits": traces}),
            }
            diagnostics_duration = time.perf_counter() - diagnostics_start
        except (RuntimeError, ValueError, OSError) as error:
            status = "failed"
            reason = f"{type(error).__name__}: {error}"[:4096]
    summary = summarize_budget(history.budget_steps, history.budget_train_duration_sec)
    if result:
        _write_json(
            directory / "budget.json",
            {
                "lastTrainingCall": result.training_budget,
                "validationDurationSec": result.validation_duration_sec
                + (prefix.validation_duration_sec if prefix else 0),
                "checkpointDurationSec": result.checkpoint_duration_sec
                + (prefix.checkpoint_duration_sec if prefix else 0),
                "checkpointSha256": _sha256(checkpoint_path),
                "routingAndPromptEvaluationSec": diagnostics_duration,
                "routingDiagnostic": "first up to 32 ordered validation samples, full padded width",
            },
        )
    _write_json(directory / "history.json", asdict(history))
    return {
        "id": directory.name,
        "variant": variant,
        "seed": t.seed,
        "task": data.manifest["task"],
        "scale": scale_for(config, config.context),
        "status": status,
        "reason": reason,
        "config": model_config_record(config),
        "plan": _run_plan(config, t),
        "data": _data_record(data),
        "runtime": {
            "command": command,
            "device": str(device),
            "deviceName": str(device) if blocked else device_label(device),
            "dtype": str(next(result.model.parameters()).dtype).removeprefix("torch.") if result else "float32",
            "torchVersion": str(torch.__version__),
            "pythonVersion": platform.python_version(),
            "platform": platform.platform(),
            "threads": torch.get_num_threads(),
            "trainDurationScope": "batch preparation/transfer, training forward/backward/update and training metrics",
            "runWallScope": (
                "sum of train() segments including validation and checkpoint; "
                "excludes verification and final prompt evaluation"
            ),
            "trainDurationSec": summary["trainDurationSec"],
            "runWallSec": (
                result.training_budget["runWallSec"] + (prefix.training_budget["runWallSec"] if prefix else 0)
                if result
                else None
            ),
            "processedPositionsPerSec": summary["processedPositionsPerSec"],
            "supervisedPositionsPerSec": summary["supervisedPositionsPerSec"],
        },
        "params": {
            "total": result.model.num_parameters() if result else count_parameters(config),
            "executedPerToken": executed_params_per_token(config),
        },
        "budget": {
            "steps": [
                {**row, "batchFingerprint": batch_id}
                for row, batch_id in zip(history.budget_steps, history.batch_ids, strict=True)
            ],
            "totals": summary["totals"],
        },
        "matching": None,
        "curve": [
            {
                "step": step,
                "lmLoss": lm,
                "auxLoss": aux if aux is not None else 0.0,
                "objective": objective,
                "gradNorm": norm,
                "lr": lr,
                "valLoss": val,
            }
            for step, lm, aux, objective, norm, lr, val in zip(
                history.step,
                history.train_loss,
                history.aux_loss,
                history.objective,
                history.grad_norm,
                history.lr,
                history.val_loss,
                strict=True,
            )
        ],
        "final": final,
        "routing": routing,
        "gates": gates,
        "notes": "Full unique validation cohort; test and prompt-only diagnostics at the locked endpoint.",
    }


def run_experiment(
    out: Path,
    experiment_id: str,
    task: str,
    base: ModelConfig,
    t: TrainConfig,
    seeds: list[int],
    match: str,
    command: str,
    *,
    interrupt_after: int | None = None,
) -> dict:
    standalone = match == "standalone"
    variant_order = ["D_loop_moe"] if standalone else VARIANT_ORDER
    if (
        not seeds
        or (standalone and len(seeds) != 1)
        or len(seeds) * len(variant_order) > MAX_RUNS
        or any(type(seed) is not int or not 0 <= seed < 2**32 for seed in seeds)
        or len(set(seeds)) != len(seeds)
    ):
        raise ValueError("experiment seeds must be distinct and within the V2 run limit")
    if not 0 < t.steps <= MAX_BUNDLE_ARRAY or t.lr <= 0 or t.warmup > t.steps:
        raise ValueError("the V2 experiment requires positive bounded steps and LR with warmup within the plan")
    if interrupt_after is not None and (
        pick_device(t.device).type != "cpu"
        or not max(t.warmup, t.eval_every) <= interrupt_after < t.steps
        or interrupt_after <= t.warmup
    ):
        raise ValueError("resume equivalence requires CPU and interruption after warmup and at least one evaluation")
    source = _source()
    data = TaskDataV2(task, base.context)
    if base.vocab < data.tok.vocab_size:
        raise ValueError("model vocabulary does not cover the frozen tokenizer")
    t = replace(t, eval_batches=(len(data.samples("validation")) + t.batch_size - 1) // t.batch_size)
    if standalone:
        if base.ffn != "moe" or base.gate != "learned":
            raise ValueError("standalone requires a learned-gate Loop-MoE configuration")
        configs = {"D_loop_moe": base}
    else:
        configs = {name: config for name, (config, _) in match_variants(base, match).items()}
        if len({scale_for(config, config.context) for config in configs.values()}) != 1:
            raise ValueError("comparison mixes model scales; use standalone for an exact reference run")
    out.mkdir(parents=True, exist_ok=True)
    if any(out.iterdir()):
        raise ValueError("V2 experiment output directory must be empty")
    _write_json(out / "data-manifest.json", data.manifest)
    _write_json(
        out / "run-environment.json",
        {
            "command": command,
            "source": source,
            "numThreads": torch.get_num_threads(),
            "numInteropThreads": torch.get_num_interop_threads(),
            "deterministicAlgorithms": torch.are_deterministic_algorithms_enabled(),
            "torch": str(torch.__version__),
            "platform": platform.platform(),
            "requestedBaseConfig": model_config_record(base),
        },
    )
    runs = [
        _record_run(out / f"{name}-s{seed}", configs[name], data, replace(t, seed=seed), name, command, interrupt_after)
        for seed in seeds
        for name in variant_order
    ]
    bundle = {
        "schemaVersion": 2,
        "bundleId": f"{experiment_id}-bundle",
        "experimentId": experiment_id,
        "createdAt": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "generator": "looplab-python experiment-v2",
        "synthetic": False,
        "source": source,
        "versions": version_record(data.protocol, PROMPT_EVALUATION_PROTOCOL),
        "comparison": {
            "mode": match,
            "variants": variant_order,
            "seeds": seeds,
            "threshold": 0.01,
            "status": "partial",
        },
        "runs": runs,
    }
    fill_matching(bundle)
    export_bundle(out / "experiment-v2.json", bundle)
    return bundle
