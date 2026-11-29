"""多头因果自注意力（标准 MHA + RoPE，无线性投影 bias）。

形状约定：x (B, N, d) → 拆成 h 个头 (B, h, N, d_h)，d_h = d / h。
参数量：Q、K、V、O 四个 d×d 投影，共 4d²。
"""

from __future__ import annotations

import math

import torch
from torch import Tensor, nn

from .functional import causal_mask
from .rope import apply_rope, rope_angles


# region mha
class CausalSelfAttention(nn.Module):
    def __init__(self, d: int, heads: int, rope_base: float = 10000.0) -> None:
        super().__init__()
        if d % heads != 0:
            raise ValueError(f"d = {d} 不能被头数 {heads} 整除")
        self.d, self.heads, self.d_head = d, heads, d // heads
        if self.d_head % 2 != 0:
            raise ValueError(f"每头维度 {self.d_head} 为奇数，RoPE 需要偶数")
        self.rope_base = rope_base
        self.q = nn.Linear(d, d, bias=False)
        self.k = nn.Linear(d, d, bias=False)
        self.v = nn.Linear(d, d, bias=False)
        self.o = nn.Linear(d, d, bias=False)

    def _split(self, t: Tensor) -> Tensor:
        b, n, _ = t.shape  # (B, N, d) → (B, h, N, d_h)
        return t.view(b, n, self.heads, self.d_head).transpose(1, 2)

    def forward(self, x: Tensor) -> Tensor:
        b, n, d = x.shape
        q, k, v = self._split(self.q(x)), self._split(self.k(x)), self._split(self.v(x))
        cos, sin = rope_angles(n, self.d_head, self.rope_base, device=x.device, dtype=x.dtype)
        q, k = apply_rope(q, cos, sin), apply_rope(k, cos, sin)  # 只旋转 Q、K
        scores = q @ k.transpose(-2, -1) / math.sqrt(self.d_head)  # (B, h, N, N)
        scores = scores + causal_mask(n, x.device).to(x.dtype)
        weights = torch.softmax(scores, dim=-1)  # 沿键位置 j 归一化
        out = (weights @ v).transpose(1, 2).reshape(b, n, d)  # 拼接各头
        return self.o(out)


# endregion mha
