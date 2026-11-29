"""与 Web 端 @looplab/core 共享定义的纯函数（教学参考，均可对照 fixtures 核验）。

约定：
- Softmax 先减最大值再取指数，保证极端 logits 下仍为有限值。
- 因果掩码用 -inf：exp(-inf) = 0，被遮罩位置的权重严格为 0。
- 注意力的教学函数使用行向量写法：Q = X W_Q，W_Q 形状为 (d, d_k)。
  模块实现（attention.py）使用 nn.Linear，其 weight 形状为 (out, in)，即 W_Q = weight.T。
"""

from __future__ import annotations

import math

import torch
from torch import Tensor


# region stable_softmax
def stable_softmax(z: Tensor, dim: int = -1) -> Tensor:
    """softmax(z)_i = exp(z_i - max z) / Σ_j exp(z_j - max z)。"""
    z_max = z.amax(dim=dim, keepdim=True)
    exps = torch.exp(z - z_max)
    return exps / exps.sum(dim=dim, keepdim=True)


def cross_entropy_from_logits(z: Tensor, y: Tensor) -> Tensor:
    """CE = logsumexp(z) - z_y，对 batch 取平均。z: (B, V)，y: (B,)。"""
    lse = torch.logsumexp(z, dim=-1)
    z_y = z.gather(-1, y.unsqueeze(-1)).squeeze(-1)
    return (lse - z_y).mean()


# endregion stable_softmax


# region causal_attention
def causal_mask(n: int, device: torch.device | None = None) -> Tensor:
    """M[i, j] = 0（j ≤ i）或 -inf（j > i），形状 (N, N)。"""
    upper = torch.triu(torch.ones(n, n, dtype=torch.bool, device=device), diagonal=1)
    return torch.zeros(n, n, device=device).masked_fill(upper, float("-inf"))


def causal_attention(q: Tensor, k: Tensor, v: Tensor) -> tuple[Tensor, Tensor]:
    """单头缩放点积因果注意力。

    q, k: (..., N, d_k)；v: (..., N, d_v)。返回 (输出 (..., N, d_v), 权重 (..., N, N))。
    Softmax 沿最后一维：每个查询位置 i 对所有键位置 j 归一化。
    """
    n, d_k = q.shape[-2], q.shape[-1]
    scores = q @ k.transpose(-2, -1) / math.sqrt(d_k)  # (..., N, N)
    scores = scores + causal_mask(n, q.device).to(scores.dtype)
    weights = torch.softmax(scores, dim=-1)  # 行和为 1，j > i 处为 0
    return weights @ v, weights


# endregion causal_attention


def rmsnorm(x: Tensor, gain: Tensor | None = None, eps: float = 1e-6) -> Tensor:
    y = x * torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + eps)
    return y if gain is None else y * gain
