"""Day 6 练习：训练步、checkpoint 保存 / 恢复与自回归生成。

模型使用 looplab.model.LoopLM（也可以换成你在 Day 3–5 写的模块组装的版本）。
"""

from pathlib import Path

import torch
from torch import Tensor

from looplab.config import ModelConfig
from looplab.model import LoopLM


def train_step(model: LoopLM, opt: torch.optim.Optimizer, x: Tensor, y: Tensor, clip: float = 1.0) -> float:
    """前向（out.loss 已含负载均衡项）→ 清零 → 反向 → 梯度裁剪 → 更新；返回损失。"""
    raise NotImplementedError("TODO")


def save(model: LoopLM, opt: torch.optim.Optimizer, step: int, path: Path) -> None:
    """至少保存模型、优化器、步数与配置（ModelConfig.to_dict()）。"""
    raise NotImplementedError("TODO")


def load(path: Path) -> tuple[LoopLM, dict]:
    """返回 (按保存的配置重建并加载权重的模型, checkpoint 字典)。"""
    raise NotImplementedError("TODO")


@torch.no_grad()
def generate(
    model: LoopLM,
    idx: Tensor,
    n: int,
    temperature: float = 1.0,
    top_k: int | None = None,
    g: torch.Generator | None = None,
) -> Tensor:
    """自回归采样 n 步：截断到最近 context 个 token，只用最后位置的 logits，温度缩放，可选 Top-K。"""
    raise NotImplementedError("TODO")
