"""SwiGLU 前馈网络：MoE 的每个专家与稠密 FFN 使用同一结构。

E(h) = W_d [SiLU(W_g h) ⊙ W_u h]，参数量 3·d·f（无 bias）。
"""

from __future__ import annotations

import torch.nn.functional as F
from torch import Tensor, nn


# region swiglu
class SwiGLU(nn.Module):
    def __init__(self, d: int, f: int) -> None:
        super().__init__()
        self.gate = nn.Linear(d, f, bias=False)  # W_g: (f, d)
        self.up = nn.Linear(d, f, bias=False)  # W_u: (f, d)
        self.down = nn.Linear(f, d, bias=False)  # W_d: (d, f)

    def forward(self, h: Tensor) -> Tensor:
        return self.down(F.silu(self.gate(h)) * self.up(h))


# endregion swiglu
