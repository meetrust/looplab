"""训练循环、评估与 checkpoint 保存 / 恢复。

记录：train loss、val loss（每 eval_every 步）、梯度范数、成功更新的计数与预算。
checkpoint 包含模型、优化器、步数、配置与数据采样器状态，恢复后可以继续得到同样的批次序列。
"""

from __future__ import annotations

import math
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Protocol, TypedDict

import torch
from torch import Tensor

from .config import (
    CAUSAL_MATMUL_ESTIMATOR,
    DENSE_MATMUL_ESTIMATOR,
    MAX_SAFE_INTEGER,
    SCIENCE_CONTRACT_VERSION,
    ModelConfig,
    estimate_budget,
)
from .data import TrainingBatch
from .model import IGNORE_INDEX, LoopLM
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
            if type(value) is not int or value < minimum:
                raise ValueError(f"{key} 必须为大于等于 {minimum} 的整数")
        for key in ("lr", "min_lr_ratio", "weight_decay", "grad_clip"):
            value = getattr(self, key)
            if type(value) not in (int, float) or not 0 <= value <= sys.float_info.max:
                raise ValueError(f"{key} 必须为有限非负数")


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
    budget_steps: list[StepBudget] = field(default_factory=list)
    budget_train_duration_sec: float = 0.0
    budget_prior_unknown_updates: int = 0


@dataclass
class TrainResult:
    model: LoopLM
    history: History
    final_val_loss: float
    training_budget: TrainingBudget
    device: str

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


@torch.no_grad()
def evaluate(model: LoopLM, data: Batcher, t: TrainConfig, g: torch.Generator, device: torch.device) -> float:
    model.eval()
    losses = []
    for _ in range(t.eval_batches):
        x, y = data.batch("val", t.batch_size, g)
        out = model(x.to(device), y.to(device))
        loss = float(out.lm_loss)
        if not math.isfinite(loss):
            raise ValueError("验证损失必须为有限数")
        losses.append(loss)
    model.train()
    return sum(losses) / len(losses)


def make_optimizer(model: LoopLM, t: TrainConfig) -> torch.optim.Optimizer:
    decay, no_decay = [], []
    for p in model.parameters():  # parameters() 已对共享参数去重
        (decay if p.dim() >= 2 else no_decay).append(p)
    return torch.optim.AdamW(
        [{"params": decay, "weight_decay": t.weight_decay}, {"params": no_decay, "weight_decay": 0.0}],
        lr=t.lr,
        betas=(0.9, 0.95),
    )


# region train_loop
def train(
    c: ModelConfig,
    data: Batcher,
    t: TrainConfig,
    checkpoint: Path | None = None,
    resume: Path | None = None,
    log: bool = False,
) -> TrainResult:
    wall_start = time.perf_counter()
    data_g = seed_everything(t.seed)
    val_g = torch.Generator().manual_seed(t.seed + 10_000)  # 验证批次与训练批次独立
    device = pick_device(t.device)
    model = LoopLM(c).to(device)
    opt = make_optimizer(model, t)
    hist, start = History(), 0
    if resume is not None:
        start, hist = load_checkpoint(resume, model, opt, data_g)
        if start > t.steps:
            raise ValueError("训练总步数小于 checkpoint 已完成步数")
    record_batch = getattr(data, "training_batch", None)
    segment_offset = len(hist.budget_steps)
    _synchronize(device)
    span_start, duration = time.perf_counter(), 0.0
    for step in range(start, t.steps):
        for group in opt.param_groups:
            group["lr"] = lr_at(step, t)
        if record_batch is None:
            batch = TrainingBatch(*data.batch("train", t.batch_size, data_g))
        else:
            batch = record_batch(t.batch_size, data_g)
        step_budget = estimate_step(c, batch, step + 1)
        x, y = batch.x.to(device), batch.y.to(device)
        out = model(x, y)  # 1 前向：logits 与损失（含负载均衡项）
        if not torch.isfinite(out.loss):
            raise ValueError("训练损失必须为有限数")
        opt.zero_grad(set_to_none=True)
        out.loss.backward()  # 2 反向：共享参数的梯度在各轮间自动累加
        gn = grad_norm(model.parameters())
        if not math.isfinite(gn):
            raise ValueError("训练梯度范数必须为有限数")
        torch.nn.utils.clip_grad_norm_(model.parameters(), t.grad_clip)
        opt.step()  # 3 更新
        hist.budget_steps.append(step_budget)
        hist.step.append(step + 1)
        hist.train_loss.append(float(out.lm_loss.detach()))
        hist.grad_norm.append(gn)
        evaluate_now = (step + 1) % t.eval_every == 0
        if evaluate_now or step + 1 == t.steps:
            _synchronize(device)
            duration += time.perf_counter() - span_start
        val = evaluate(model, data, t, val_g, device) if evaluate_now else None
        hist.val_loss.append(val)
        if evaluate_now:
            if log:
                print(f"step {step + 1:5d}  train {hist.train_loss[-1]:.4f}  val {val:.4f}  |g| {gn:.3f}")
            _synchronize(device)
            span_start = time.perf_counter()
    hist.budget_train_duration_sec += duration
    steps = hist.budget_steps[segment_offset:]
    segment = summarize_budget(steps, duration)
    known = summarize_budget(hist.budget_steps, hist.budget_train_duration_sec)
    has_unknown_prefix = hist.budget_prior_unknown_updates > 0
    final = evaluate(model, data, t, val_g, device)
    if checkpoint is not None:
        save_checkpoint(checkpoint, model, opt, t.steps, hist, data_g, t)
    _synchronize(device)
    wall_duration = time.perf_counter() - wall_start
    training_budget: TrainingBudget = {
        "ledgerVersion": 1,
        "scienceContract": SCIENCE_CONTRACT_VERSION,
        "denseEstimator": DENSE_MATMUL_ESTIMATOR,
        "idealCausalEstimator": CAUSAL_MATMUL_ESTIMATOR,
        "trainDurationScope": "batch preparation/transfer, training forward/backward/update and training metrics",
        "runWallScope": "train() entry through final validation and optional checkpoint write",
        "runWallSec": wall_duration,
        "segment": segment,
        "cumulative": None if has_unknown_prefix else known,
        "knownSuffix": known if has_unknown_prefix else None,
        "priorUnknownCompletedUpdates": hist.budget_prior_unknown_updates,
        "steps": steps,
    }
    return TrainResult(model, hist, final, training_budget, str(device))


# endregion train_loop


def save_checkpoint(
    path: Path,
    model: LoopLM,
    opt: torch.optim.Optimizer,
    step: int,
    hist: History,
    data_g: torch.Generator,
    t: TrainConfig,
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    torch.save(
        {
            "model": model.state_dict(),
            "optimizer": opt.state_dict(),
            "step": step,
            "config": model.config.to_dict(),
            "train_config": asdict(t),
            "history": asdict(hist),
            "data_rng": data_g.get_state(),
            "torch_rng": torch.get_rng_state(),
        },
        path,
    )


def load_checkpoint(
    path: Path, model: LoopLM, opt: torch.optim.Optimizer | None = None, data_g: torch.Generator | None = None
) -> tuple[int, History]:
    ck = torch.load(path, map_location="cpu", weights_only=False)
    model.load_state_dict(ck["model"])
    if opt is not None:
        opt.load_state_dict(ck["optimizer"])
    if data_g is not None:
        data_g.set_state(ck["data_rng"])
    torch.set_rng_state(ck["torch_rng"])
    hist = History(**ck["history"])
    if "budget_steps" not in ck["history"]:
        hist.budget_prior_unknown_updates = ck["step"]
    return ck["step"], hist


def load_model(path: Path, device: str = "cpu") -> LoopLM:
    ck = torch.load(path, map_location=device, weights_only=False)
    model = LoopLM(ModelConfig.from_dict(ck["config"]))
    model.load_state_dict(ck["model"])
    return model.to(device).eval()
