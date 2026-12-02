"""训练循环、评估与 checkpoint 保存 / 恢复。

记录：train loss、val loss（每 eval_every 步）、梯度范数、成功更新的计数与预算。
checkpoint 包含模型、优化器、步数、配置与数据采样器状态，恢复后可以继续得到同样的批次序列。
"""

from __future__ import annotations

import math
import re
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Protocol, TypedDict

import torch
from torch import Tensor

from . import checkpoint as checkpoints
from .config import (
    CAUSAL_MATMUL_ESTIMATOR,
    DENSE_MATMUL_ESTIMATOR,
    MAX_SAFE_INTEGER,
    SCIENCE_CONTRACT_VERSION,
    ModelConfig,
    estimate_budget,
)
from .data import TrainingBatch
from .evaluation import Nll, evaluate_nll
from .model import IGNORE_INDEX, LoopLM
from .task_protocol import fingerprint
from .utils import grad_norm, pick_device, seed_everything


class Batcher(Protocol):
    """可选 training_batch() 提供有效输入 mask；旧 batch() 二元组表示无填充。"""

    def batch(self, split: str, batch_size: int, g: torch.Generator) -> tuple[Tensor, Tensor]: ...


@dataclass
class TrainConfig:
    steps: int = 300
    batch_size: int = 32
    lr: float = 3e-3
    min_lr_ratio: float = 0.1
    warmup: int = 20
    weight_decay: float = 0.01
    grad_clip: float = 1.0
    eval_every: int = 50
    eval_batches: int = 4
    seed: int = 0
    device: str = "auto"

    def __post_init__(self) -> None:
        for key in ("steps", "batch_size", "warmup", "eval_every", "eval_batches"):
            value = getattr(self, key)
            minimum = 0 if key in {"steps", "warmup"} else 1
            if type(value) is not int or not minimum <= value <= MAX_SAFE_INTEGER:
                raise ValueError(f"{key} 必须为大于等于 {minimum} 的整数")
        for key in ("lr", "min_lr_ratio", "weight_decay", "grad_clip"):
            value = getattr(self, key)
            if type(value) not in (int, float) or not 0 <= value <= sys.float_info.max:
                raise ValueError(f"{key} 必须为有限非负数")
        if self.min_lr_ratio > 1 or type(self.seed) is not int or not 0 <= self.seed < 2**32:
            raise ValueError("min_lr_ratio 与 seed 超出允许范围")

    def checkpoint_plan(self) -> dict:
        return {
            **asdict(self),
            "scheduleHorizon": self.steps,
            "schedule": "linear-warmup-cosine-v1",
            "optimizer": {"name": "adamw", "betas": [0.9, 0.95], "epsilon": 1e-8},
        }


class BudgetCounts(TypedDict):
    processedPositions: int
    nonPadPositions: int
    supervisedPositions: int
    paddingPositions: int
    examples: int
    optimizerUpdates: int
    trainDenseMatmulEstimate: int
    trainIdealCausalMatmulEstimate: int


class StepBudget(BudgetCounts):
    step: int
    B: int
    N: int


class BudgetSummary(TypedDict):
    totals: BudgetCounts
    trainDurationSec: float | None
    processedPositionsPerSec: float | None
    supervisedPositionsPerSec: float | None
    timingUnavailableReason: str | None


class TrainingBudget(TypedDict):
    ledgerVersion: int
    scienceContract: str
    denseEstimator: str
    idealCausalEstimator: str
    trainDurationScope: str
    runWallScope: str
    runWallSec: float
    segment: BudgetSummary
    cumulative: BudgetSummary | None
    knownSuffix: BudgetSummary | None
    priorUnknownCompletedUpdates: int
    steps: list[StepBudget]


def estimate_step(c: ModelConfig, batch: TrainingBatch, step: int) -> StepBudget:
    x, y, valid = batch.x, batch.y, batch.valid_input_mask
    if x.ndim != 2 or not x.numel() or x.shape != y.shape:
        raise ValueError("训练批次要求非空且形状相同的 x 与 y 张量 (B, N)")
    B, N = x.shape
    budget = estimate_budget(c, N)
    supervised = y != IGNORE_INDEX
    supervised_positions = int(supervised.sum())
    if supervised_positions == 0:
        raise ValueError("训练批次必须至少有一个监督位置")
    non_pad = x.numel()
    if valid is not None:
        if valid.shape != x.shape or valid.dtype != torch.bool or valid.device != y.device:
            raise ValueError("有效输入 mask 须为与批次对齐且和目标同设备的布尔张量")
        if not valid[:, 0].all() or (~valid[:, :-1] & valid[:, 1:]).any():
            raise ValueError("有效输入 mask 须描述非空输入前缀及右侧填充")
        if (supervised & ~valid).any():
            raise ValueError("监督位置必须处于有效输入前缀内")
        non_pad = int(valid.sum())
    dense_estimate = budget.dense_train_flops_per_position * x.numel()
    if dense_estimate > MAX_SAFE_INTEGER:
        raise ValueError("单步训练矩阵 FLOPs 估算超过跨语言安全整数范围")
    return {
        "step": step,
        "B": B,
        "N": N,
        "processedPositions": x.numel(),
        "nonPadPositions": non_pad,
        "supervisedPositions": supervised_positions,
        "paddingPositions": x.numel() - non_pad,
        "examples": B,
        "optimizerUpdates": 1,
        "trainDenseMatmulEstimate": dense_estimate,
        "trainIdealCausalMatmulEstimate": budget.causal_train_flops_per_position * x.numel(),
    }


def summarize_budget(steps: list[StepBudget], seconds: float | None) -> BudgetSummary:
    totals: BudgetCounts = {
        "processedPositions": sum(s["processedPositions"] for s in steps),
        "nonPadPositions": sum(s["nonPadPositions"] for s in steps),
        "supervisedPositions": sum(s["supervisedPositions"] for s in steps),
        "paddingPositions": sum(s["paddingPositions"] for s in steps),
        "examples": sum(s["examples"] for s in steps),
        "optimizerUpdates": len(steps),
        "trainDenseMatmulEstimate": sum(s["trainDenseMatmulEstimate"] for s in steps),
        "trainIdealCausalMatmulEstimate": sum(s["trainIdealCausalMatmulEstimate"] for s in steps),
    }
    if totals["trainDenseMatmulEstimate"] > MAX_SAFE_INTEGER:
        raise ValueError("累计训练矩阵 FLOPs 估算超过跨语言安全整数范围")
    valid_time = steps and seconds is not None and math.isfinite(seconds) and seconds > 0
    return {
        "totals": totals,
        "trainDurationSec": seconds if valid_time else None,
        "processedPositionsPerSec": totals["processedPositions"] / seconds if valid_time else None,
        "supervisedPositionsPerSec": totals["supervisedPositions"] / seconds if valid_time else None,
        "timingUnavailableReason": None if valid_time else "no successful updates or positive measured duration",
    }


@dataclass
class History:
    step: list[int] = field(default_factory=list)
    train_loss: list[float | None] = field(default_factory=list)
    val_loss: list[float | None] = field(default_factory=list)
    grad_norm: list[float | None] = field(default_factory=list)
    aux_loss: list[float | None] = field(default_factory=list)
    objective: list[float] = field(default_factory=list)
    lr: list[float] = field(default_factory=list)
    batch_ids: list[str | None] = field(default_factory=list)
    sample_ids: list[list[str]] = field(default_factory=list)
    validation_batch_ids: list[list[str]] = field(default_factory=list)
    budget_steps: list[StepBudget] = field(default_factory=list)
    budget_train_duration_sec: float = 0.0
    budget_prior_unknown_updates: int = 0


@dataclass
class TrainResult:
    model: LoopLM
    history: History
    final_validation: Nll | None
    training_budget: TrainingBudget
    device: str
    final_validation_batch_ids: list[str]
    validation_duration_sec: float
    checkpoint_duration_sec: float
    optimizer_state: dict

    @property
    def final_val_loss(self) -> float | None:
        return self.final_validation.loss if self.final_validation else None

    @property
    def tokens_seen(self) -> int:
        """兼容名称，指本段监督位置。"""
        return self.training_budget["segment"]["totals"]["supervisedPositions"]

    @property
    def duration_sec(self) -> float | None:
        """本段训练操作时间。"""
        return self.training_budget["segment"]["trainDurationSec"]

    @property
    def tokens_per_sec(self) -> float | None:
        """兼容名称，指本段每秒监督位置。"""
        return self.training_budget["segment"]["supervisedPositionsPerSec"]


def _synchronize(device: torch.device) -> None:
    if device.type == "cuda":
        torch.cuda.synchronize(device)
    elif device.type == "mps":
        torch.mps.synchronize()


def lr_at(step: int, t: TrainConfig) -> float:
    """线性预热 + 余弦衰减到 min_lr_ratio·lr。"""
    if step < t.warmup:
        return t.lr * (step + 1) / t.warmup
    progress = (step - t.warmup) / max(1, t.steps - t.warmup)
    return t.lr * (t.min_lr_ratio + (1 - t.min_lr_ratio) * 0.5 * (1 + math.cos(math.pi * progress)))


def _validation(
    model: LoopLM, data: Batcher, t: TrainConfig, g: torch.Generator, device: torch.device
) -> tuple[Nll, list[str]]:
    fixed_cohort = getattr(data, "evaluation_batches", None)
    record_batch = getattr(data, "batch_record", None)
    identities: list[str] = []

    def batches():
        if fixed_cohort is not None:
            cohort = list(fixed_cohort("validation", t.batch_size))
            yield from (cohort[index] for index in torch.randperm(len(cohort), generator=g).tolist())
        else:
            for _ in range(t.eval_batches):
                if record_batch is not None:
                    yield record_batch("validation", t.batch_size, g)
                else:
                    yield TrainingBatch(*data.batch("val", t.batch_size, g))

    def traced_batches():
        for batch in batches():
            if batch.batch_id is not None:
                identities.append(batch.batch_id)
            yield batch

    return evaluate_nll(model, traced_batches(), device), identities


def evaluate(model: LoopLM, data: Batcher, t: TrainConfig, g: torch.Generator, device: torch.device) -> float:
    return _validation(model, data, t, g, device)[0].loss


def make_optimizer(model: LoopLM, t: TrainConfig) -> torch.optim.Optimizer:
    decay, no_decay = [], []
    for p in model.parameters():  # parameters() 已对共享参数去重
        (decay if p.dim() >= 2 else no_decay).append(p)
    return torch.optim.AdamW(
        [{"params": decay, "weight_decay": t.weight_decay}, {"params": no_decay, "weight_decay": 0.0}],
        lr=t.lr,
        betas=(0.9, 0.95),
        eps=1e-8,
    )


def _validate_history(
    step: int, state: dict, *, c: ModelConfig | None = None, t: TrainConfig | None = None, protocol: str = "legacy"
) -> None:
    if set(state) != set(History.__dataclass_fields__):
        raise ValueError("checkpoint history 字段不兼容")
    prefix = state["budget_prior_unknown_updates"]
    duration = state["budget_train_duration_sec"]
    if (
        type(prefix) is not int
        or not 0 <= prefix <= step
        or type(duration) not in (int, float)
        or not math.isfinite(duration)
        or duration < 0
    ):
        raise ValueError("checkpoint history 前缀或时间非法")
    if state["step"] != list(range(1, step + 1)) or any(type(value) is not int for value in state["step"]):
        raise ValueError("checkpoint history 步数非法")
    for key in ("train_loss", "val_loss", "grad_norm", "aux_loss", "objective", "lr"):
        values = state[key]
        if (
            not isinstance(values, list)
            or len(values) != step
            or any(x is not None and (type(x) not in (int, float) or not math.isfinite(x) or x < 0) for x in values)
        ):
            raise ValueError(f"checkpoint history {key} 非法")
    for key in ("batch_ids", "sample_ids", "validation_batch_ids"):
        if not isinstance(state[key], list) or len(state[key]) != step:
            raise ValueError(f"checkpoint history {key} 非法")
    rows = state["budget_steps"]
    if (
        not isinstance(rows, list)
        or any(type(row) is not dict for row in rows)
        or [row.get("step") for row in rows] != list(range(prefix + 1, step + 1))
    ):
        raise ValueError("checkpoint history 更新计数非法")
    for row in rows:
        if set(row) != StepBudget.__required_keys__ or any(
            type(value) is not int or not 0 <= value <= MAX_SAFE_INTEGER for value in row.values()
        ):
            raise ValueError("checkpoint history 预算字段非法")
        if (
            row["optimizerUpdates"] != 1
            or row["examples"] != row["B"]
            or row["processedPositions"] != row["B"] * row["N"]
            or row["processedPositions"] != row["nonPadPositions"] + row["paddingPositions"]
            or not 0 < row["supervisedPositions"] <= row["nonPadPositions"]
        ):
            raise ValueError("checkpoint history 预算分母非法")
    summarize_budget(rows, duration)
    if protocol not in {"task-data-v2", "corpus-data-v2"}:
        return
    if prefix or c is None or t is None:
        raise ValueError("V2 checkpoint 须包含完整计划与计数")

    def is_fingerprint(value) -> bool:
        return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None

    for i, row in enumerate(rows):
        B, N = row["B"], row["N"]
        if t.batch_size != B or not 1 <= N <= c.context:
            raise ValueError("checkpoint 批次维度与计划不符")
        budget = estimate_budget(c, N)
        if (
            row["trainDenseMatmulEstimate"] != budget.dense_train_flops_per_position * B * N
            or row["trainIdealCausalMatmulEstimate"] != budget.causal_train_flops_per_position * B * N
        ):
            raise ValueError("checkpoint 矩阵预算与配置不符")
        ids = state["sample_ids"][i]
        if not isinstance(ids, list) or len(ids) != B or not all(is_fingerprint(value) for value in ids):
            raise ValueError("checkpoint 样本 ID 非法")
        if (protocol == "task-data-v2" and len(set(ids)) != B) or fingerprint(ids) != state["batch_ids"][i]:
            raise ValueError("checkpoint 批次指纹不符")
        val_ids = state["validation_batch_ids"][i]
        scheduled = (i + 1) % t.eval_every == 0
        if (
            not isinstance(val_ids, list)
            or not all(is_fingerprint(value) for value in val_ids)
            or bool(val_ids) != scheduled
            or (state["val_loss"][i] is not None) != scheduled
        ):
            raise ValueError("checkpoint 验证记录与计划不符")
        lm, aux, objective = (state[key][i] for key in ("train_loss", "aux_loss", "objective"))
        if (
            lm is None
            or objective is None
            or state["grad_norm"][i] is None
            or state["lr"][i] != lr_at(i, t)
            or (aux is not None) != (c.ffn == "moe")
            or not math.isclose(objective, lm + c.balance_coef * (aux or 0), rel_tol=1e-6, abs_tol=1e-7)
        ):
            raise ValueError("checkpoint 损失或学习率与计划不符")


def _legacy_history(checkpoint: dict) -> History:
    step, state = checkpoint["step"], checkpoint["history"]
    if type(step) is not int or not 0 <= step <= checkpoints.MAX_TRAINING_STEPS:
        raise ValueError("旧 checkpoint step 非法")
    if "budget_steps" not in state:
        state = {**state, "budget_prior_unknown_updates": step}
    # These measurements were absent in historical files.
    for key, default in {
        "batch_ids": None,
        "sample_ids": [],
        "validation_batch_ids": [],
        "aux_loss": None,
        "objective": None,
        "lr": None,
    }.items():
        state.setdefault(key, [default for _ in range(step)])
    history = History(**state)
    _validate_history(step, asdict(history))
    return history


# region train_loop
def train(
    c: ModelConfig,
    data: Batcher,
    t: TrainConfig,
    checkpoint: Path | None = None,
    resume: Path | None = None,
    log: bool = False,
    *,
    stop_after: int | None = None,
    allow_trusted_legacy: bool = False,
    history: History | None = None,
) -> TrainResult:
    """steps is the schedule horizon. stop_after pauses at an absolute update boundary."""
    wall_start = time.perf_counter()
    target = t.steps if stop_after is None else stop_after
    if type(target) is not int or not 0 <= target <= t.steps or (target < t.steps and checkpoint is None):
        raise ValueError("暂停 step 须在完整计划内，且中断时须指定 checkpoint")
    data_g = seed_everything(t.seed)
    val_g = torch.Generator().manual_seed(t.seed + 10_000)
    device = pick_device(t.device)
    model = LoopLM(c).to(device)
    opt = make_optimizer(model, t)
    hist, start = history if history is not None else History(), 0
    identity = {
        "protocol": getattr(data, "protocol", "legacy-batcher-v1"),
        **dict.fromkeys(("dataFingerprint", "manifestFingerprint", "tokenizerFingerprint")),
        **getattr(data, "fingerprints", {}),
    }
    plan = t.checkpoint_plan()
    if resume is not None:
        if allow_trusted_legacy:
            old = checkpoints.read_trusted_legacy_checkpoint(resume)
            if identity["protocol"] != "legacy-batcher-v1" or old["config"] != c.to_dict():
                raise ValueError("旧 checkpoint 仅能用于同配置的 legacy 数据")
            hist.__dict__.update(vars(_legacy_history(old)))
            start = old["step"]
            model.load_state_dict(old["model"])
            opt.load_state_dict(old["optimizer"])
            data_g.set_state(old["data_rng"])
            torch.set_rng_state(old["torch_rng"])
            # The prior validation RNG and schedule are unverified in historical files.
        else:
            start, state = checkpoints.restore_checkpoint(
                resume,
                model,
                opt,
                plan=plan,
                data_identity=identity,
                train_rng=data_g,
                validation_rng=val_g,
                validate_history=lambda step, state: _validate_history(
                    step, state, c=c, t=t, protocol=identity["protocol"]
                ),
            )
            hist.__dict__.update(state)
        if start > target:
            raise ValueError("目标步数小于 checkpoint 已完成步数")
    record_batch = getattr(data, "training_batch", None)
    segment_offset = len(hist.budget_steps)
    _synchronize(device)
    span_start, duration, val_duration = time.perf_counter(), 0.0, 0.0
    for step in range(start, target):
        rate = lr_at(step, t)
        for group in opt.param_groups:
            group["lr"] = rate
        if record_batch is None:
            batch = TrainingBatch(*data.batch("train", t.batch_size, data_g))
        else:
            batch = record_batch(t.batch_size, data_g)
        step_budget = estimate_step(c, batch, step + 1)
        # Historical TaskData used processed auxiliary loss. Keep that protocol separate.
        mask = batch.valid_input_mask
        x, y = batch.x.to(device), batch.y.to(device)
        valid = mask.to(device) if mask is not None and identity["protocol"] != "legacy-batcher-v1" else None
        out = model(x, y, valid_input_mask=valid)
        lm = float(out.lm_loss.detach())
        aux = float(out.balance_loss.detach()) if out.balance_loss is not None else None
        objective = float(out.loss.detach())
        if not all(math.isfinite(value) for value in (lm, objective, 0 if aux is None else aux)):
            raise ValueError("训练损失必须为有限数")
        opt.zero_grad(set_to_none=True)
        out.loss.backward()
        gn = grad_norm(model.parameters())
        if not math.isfinite(gn):
            raise ValueError("训练梯度范数必须为有限数")
        torch.nn.utils.clip_grad_norm_(model.parameters(), t.grad_clip)
        opt.step()
        hist.budget_steps.append(step_budget)
        hist.step.append(step + 1)
        hist.train_loss.append(lm)
        hist.aux_loss.append(aux)
        hist.objective.append(objective)
        hist.grad_norm.append(gn)
        hist.lr.append(rate)
        hist.batch_ids.append(batch.batch_id)
        hist.sample_ids.append(list(batch.sample_ids))
        hist.val_loss.append(None)
        hist.validation_batch_ids.append([])
        evaluate_now = (step + 1) % t.eval_every == 0
        if evaluate_now or step + 1 == target:
            _synchronize(device)
            duration += time.perf_counter() - span_start
        if evaluate_now:
            eval_start = time.perf_counter()
            validation, ids = _validation(model, data, t, val_g, device)
            _synchronize(device)
            val_duration += time.perf_counter() - eval_start
            hist.val_loss[-1] = validation.loss
            hist.validation_batch_ids[-1] = ids
            if log:
                print(f"step {step + 1:5d}  train {lm:.4f}  val {validation.loss:.4f}  |g| {gn:.3f}")
            span_start = time.perf_counter()
    hist.budget_train_duration_sec += duration
    steps = hist.budget_steps[segment_offset:]
    segment = summarize_budget(steps, duration)
    known = summarize_budget(hist.budget_steps, hist.budget_train_duration_sec)
    has_unknown_prefix = hist.budget_prior_unknown_updates > 0
    final, final_ids = None, []
    if target == t.steps:
        eval_start = time.perf_counter()
        final_g = val_g.clone_state()
        final, final_ids = _validation(model, data, t, final_g, device)
        _synchronize(device)
        val_duration += time.perf_counter() - eval_start
    save_duration = 0.0
    if checkpoint is not None:
        save_start = time.perf_counter()
        checkpoints.write_checkpoint(
            checkpoint,
            model,
            opt,
            step=target,
            plan=plan,
            data_identity=identity,
            history=asdict(hist),
            train_rng=data_g,
            validation_rng=val_g,
            metrics={**final.record(), "batchIds": final_ids} if final else None,
        )
        _synchronize(device)
        save_duration = time.perf_counter() - save_start
    _synchronize(device)
    training_budget: TrainingBudget = {
        "ledgerVersion": 1,
        "scienceContract": SCIENCE_CONTRACT_VERSION,
        "denseEstimator": DENSE_MATMUL_ESTIMATOR,
        "idealCausalEstimator": CAUSAL_MATMUL_ESTIMATOR,
        "trainDurationScope": "batch preparation/transfer, training forward/backward/update and training metrics",
        "runWallScope": "train() entry through final validation and optional checkpoint write",
        "runWallSec": time.perf_counter() - wall_start,
        "segment": segment,
        "cumulative": None if has_unknown_prefix else known,
        "knownSuffix": known if has_unknown_prefix else None,
        "priorUnknownCompletedUpdates": hist.budget_prior_unknown_updates,
        "steps": steps,
    }
    return TrainResult(
        model, hist, final, training_budget, str(device), final_ids, val_duration, save_duration, opt.state_dict()
    )


# endregion train_loop


def load_model(path: Path, device: str = "cpu", *, allow_trusted_legacy: bool = False) -> LoopLM:
    if not allow_trusted_legacy:
        return checkpoints.restore_model(path, device)
    raw = checkpoints.read_trusted_legacy_checkpoint(path)
    with torch.random.fork_rng(devices=[]):
        model = LoopLM(ModelConfig.from_dict(raw["config"]))
    model.load_state_dict(raw["model"])
    return model.to(device).eval()
