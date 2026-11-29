"""Day 5 练习：Loop Core（共享核心 + 独立逐轮门控）。

Ŝ_{r+1} = R_θ(S_r)；β_r = σ(w_rᵀ RMSNorm_r(S_r) + b_r)，形状 (B, N, 1)；S_{r+1} = S_r + β_r (Ŝ_{r+1} − S_r)。
"""

from collections.abc import Callable

import torch
from torch import Tensor, nn

from looplab.norm import RMSNorm


class Gate(nn.Module):
    """一轮门控：RMSNorm(d) + Linear(d, 1, bias=True) + sigmoid，共 2d + 1 个参数。"""

    def __init__(self, d: int) -> None:
        super().__init__()
        raise NotImplementedError("TODO")

    def forward(self, s: Tensor) -> Tensor:
        raise NotImplementedError("TODO")


class LoopCore(nn.Module):
    """make_block() 每调用一次创建一个新 Block。核心只能在 __init__ 里创建一次；gate 为 "learned" 或 "fixed"。"""

    def __init__(
        self,
        make_block: Callable[[], nn.Module],
        n_core: int,
        T: int,
        d: int,
        gate: str = "learned",
        fixed_beta: float = 1.0,
    ) -> None:
        super().__init__()
        raise NotImplementedError("TODO：self.core（n_core 个 Block）与 self.gates（T 个 Gate 或 None）")

    def forward(self, s: Tensor) -> Tensor:
        """T 轮门控更新；不要 detach 中间状态。"""
        raise NotImplementedError("TODO")
