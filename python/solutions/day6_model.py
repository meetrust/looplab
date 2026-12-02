"""Day 6 参考答案：训练步、checkpoint 与生成（基于 looplab.model.LoopLM）。"""

from pathlib import Path

import torch
from torch import Tensor

from looplab.config import ModelConfig
from looplab.model import LoopLM


def train_step(model: LoopLM, opt: torch.optim.Optimizer, x: Tensor, y: Tensor, clip: float = 1.0) -> float:
    out = model(x, y)  # out.loss 已包含 0.01 × 负载均衡项
    opt.zero_grad(set_to_none=True)
    out.loss.backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), clip)
    opt.step()
    return float(out.loss.detach())


def save(model: LoopLM, opt: torch.optim.Optimizer, step: int, path: Path) -> None:
    torch.save(
        {"model": model.state_dict(), "optimizer": opt.state_dict(), "step": step, "config": model.config.to_dict()},
        path,
    )


def load(path: Path) -> tuple[LoopLM, dict]:
    ck = torch.load(path, map_location="cpu", weights_only=True)
    model = LoopLM(ModelConfig.from_dict(ck["config"]))
    model.load_state_dict(ck["model"])
    return model, ck


@torch.no_grad()
def generate(
    model: LoopLM,
    idx: Tensor,
    n: int,
    temperature: float = 1.0,
    top_k: int | None = None,
    g: torch.Generator | None = None,
) -> Tensor:
    for _ in range(n):
        logits = model(idx[:, -model.config.context :]).logits[:, -1] / temperature
        if top_k is not None:
            kth = logits.topk(top_k).values[:, -1:]
            logits = logits.masked_fill(logits < kth, float("-inf"))
        idx = torch.cat([idx, torch.multinomial(torch.softmax(logits, -1), 1, generator=g)], 1)
    return idx
