"""RoPE（RoFormer 原式）：相邻两维成对旋转，θ_i = base^(-2i/d)。

与 Web 端 packages/core/src/nn.ts 的 rope() 定义一致（fixtures/rope.json 交叉核验）。
注意：一些开源实现（如 GPT-NeoX 风格的 rotate_half）把前后两半配对，数值不同但同样保持相对位置性质。
"""

from __future__ import annotations

import torch
from torch import Tensor


# region rope
def rope_angles(
    n: int,
    d: int,
    base: float = 10000.0,
    offset: int = 0,
    device: torch.device | None = None,
    dtype: torch.dtype = torch.float32,
) -> tuple[Tensor, Tensor]:
    """返回 cos, sin，形状 (N, d/2)：第 m 个位置、第 i 对的角度 m·θ_i。"""
    if d % 2 != 0:
        raise ValueError(f"RoPE 要求维度为偶数，当前 d = {d}")
    i = torch.arange(d // 2, device=device, dtype=torch.float64)
    theta = base ** (-2.0 * i / d)  # (d/2,)
    m = torch.arange(offset, offset + n, device=device, dtype=torch.float64)
    ang = torch.outer(m, theta)  # (N, d/2)
    return ang.cos().to(dtype), ang.sin().to(dtype)


def apply_rope(x: Tensor, cos: Tensor, sin: Tensor) -> Tensor:
    """x: (..., N, d)；把 (x_{2i}, x_{2i+1}) 旋转 m·θ_i。"""
    x_even, x_odd = x[..., 0::2], x[..., 1::2]  # (..., N, d/2)
    out = torch.empty_like(x)
    out[..., 0::2] = x_even * cos - x_odd * sin
    out[..., 1::2] = x_even * sin + x_odd * cos
    return out


# endregion rope
