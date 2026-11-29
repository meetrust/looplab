"""Day 1 练习：两层 MLP 的手写反向传播与训练步。

模型结构见 looplab.mlp.TinyMLP：z1 = x W1ᵀ + b1，h = ReLU(z1)，out = h W2ᵀ + b2，L = mean((out − y)²)。
"""

import torch
from torch import Tensor

from looplab.mlp import TinyMLP


def manual_grads(x: Tensor, y: Tensor, model: TinyMLP) -> dict[str, Tensor]:
    """不调用 backward，返回 {"fc1.weight", "fc1.bias", "fc2.weight", "fc2.bias"} 四个梯度。

    形状：x (B, D)，W1 (H, D)，W2 (O, H)。梯度必须与参数同形。
    提示：δ = ∂L/∂out = 2(out − y) / out.numel()；穿过 ReLU 乘以 (z1 > 0)。
    """
    raise NotImplementedError("TODO")


def train_step(model: TinyMLP, opt: torch.optim.Optimizer, x: Tensor, y: Tensor) -> float:
    """前向 → MSE → 清零梯度 → 反向 → 更新，返回本步损失。"""
    raise NotImplementedError("TODO")
