"""Day 3 练习：因果注意力、多头注意力与 Pre-Norm Block。

允许使用：looplab.rope（rope_angles / apply_rope）、looplab.norm.RMSNorm、looplab.expert.SwiGLU。
不允许使用：torch.nn.MultiheadAttention、F.scaled_dot_product_attention。
"""

import torch
from torch import Tensor, nn


def causal_attention(q: Tensor, k: Tensor, v: Tensor) -> tuple[Tensor, Tensor]:
    """q, k: (..., N, d_k)；v: (..., N, d_v)。返回 (输出 (..., N, d_v), 权重 (..., N, N))。

    1. scores = q kᵀ / √d_k
    2. j > i 的位置设为 −inf（在 softmax 之前）
    3. softmax 沿最后一维
    4. 加权求和
    """
    raise NotImplementedError("TODO")


class MultiHeadAttention(nn.Module):
    """Q / K / V / O 四个 nn.Linear(d, d, bias=False)；RoPE 只作用于 q、k。"""

    def __init__(self, d: int, heads: int) -> None:
        super().__init__()
        raise NotImplementedError("TODO")

    def forward(self, x: Tensor) -> Tensor:
        """x: (B, N, d) → 拆头 (B, h, N, d_h) → RoPE → 注意力 → 拼接 (B, N, d) → 输出投影。"""
        raise NotImplementedError("TODO")


class Block(nn.Module):
    """x ← x + Attn(RMSNorm(x))；x ← x + SwiGLU(RMSNorm(x))。"""

    def __init__(self, d: int, heads: int, f: int) -> None:
        super().__init__()
        raise NotImplementedError("TODO")

    def forward(self, x: Tensor) -> Tensor:
        raise NotImplementedError("TODO")
