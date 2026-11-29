"""RMSNorm：只做缩放、不减均值的归一化，参数为长度 d 的增益向量。"""

from __future__ import annotations

import torch
from torch import Tensor, nn


# region rmsnorm
class RMSNorm(nn.Module):
    """RMSNorm(x) = x / sqrt(mean(x²) + ε) ⊙ g，作用于最后一维，参数量 d。"""

    def __init__(self, d: int, eps: float = 1e-6) -> None:
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(d))

    def forward(self, x: Tensor) -> Tensor:
        rms_inv = torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + self.eps)
        return x * rms_inv * self.weight


# endregion rmsnorm
