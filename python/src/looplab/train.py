"""训练循环、评估与 checkpoint 保存 / 恢复。

记录：train loss、val loss（每 eval_every 步）、梯度范数、tokens/s。
checkpoint 包含模型、优化器、步数、配置与数据采样器状态，恢复后可以继续得到同样的批次序列。
"""

from __future__ import annotations

import math
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Protocol

import torch
from torch import Tensor

from .config import ModelConfig
from .model import IGNORE_INDEX, LoopLM
from .utils import grad_norm, pick_device, seed_everything


class Batcher(Protocol):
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


@dataclass
class History:
    step: list[int] = field(default_factory=list)
    train_loss: list[float | None] = field(default_factory=list)
    val_loss: list[float | None] = field(default_factory=list)
    grad_norm: list[float | None] = field(default_factory=list)


@dataclass
class TrainResult:
    model: LoopLM
    history: History
    final_val_loss: float
    tokens_seen: int
    duration_sec: float
    tokens_per_sec: float
    device: str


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
        losses.append(float(out.lm_loss))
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
    data_g = seed_everything(t.seed)
    val_g = torch.Generator().manual_seed(t.seed + 10_000)  # 验证批次与训练批次独立
    device = pick_device(t.device)
    model = LoopLM(c).to(device)
    opt = make_optimizer(model, t)
    hist, start = History(), 0
    if resume is not None:
        start, hist = load_checkpoint(resume, model, opt, data_g)
    tokens, t0 = 0, time.perf_counter()
    for step in range(start, t.steps):
        for group in opt.param_groups:
            group["lr"] = lr_at(step, t)
        x, y = data.batch("train", t.batch_size, data_g)
        x, y = x.to(device), y.to(device)
        out = model(x, y)  # 1 前向：logits 与损失（含负载均衡项）
        opt.zero_grad(set_to_none=True)
        out.loss.backward()  # 2 反向：共享参数的梯度在各轮间自动累加
        gn = grad_norm(model.parameters())
        torch.nn.utils.clip_grad_norm_(model.parameters(), t.grad_clip)
        opt.step()  # 3 更新
        tokens += int((y != IGNORE_INDEX).sum())
        val = evaluate(model, data, t, val_g, device) if (step + 1) % t.eval_every == 0 else None
        hist.step.append(step + 1)
        hist.train_loss.append(float(out.lm_loss.detach()))
        hist.val_loss.append(val)
        hist.grad_norm.append(gn)
        if log and val is not None:
            print(f"step {step + 1:5d}  train {float(out.lm_loss.detach()):.4f}  val {val:.4f}  |g| {gn:.3f}")
    duration = time.perf_counter() - t0
    final = evaluate(model, data, t, val_g, device)
    if checkpoint is not None:
        save_checkpoint(checkpoint, model, opt, t.steps, hist, data_g, t)
    return TrainResult(model, hist, final, tokens, duration, tokens / max(duration, 1e-9), str(device))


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
    return ck["step"], History(**ck["history"])


def load_model(path: Path, device: str = "cpu") -> LoopLM:
    ck = torch.load(path, map_location=device, weights_only=False)
    model = LoopLM(ModelConfig.from_dict(ck["config"]))
    model.load_state_dict(ck["model"])
    return model.to(device).eval()
