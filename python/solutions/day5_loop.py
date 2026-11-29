"""Day 5 参考答案。"""

from collections.abc import Callable

import torch
from torch import Tensor, nn

from looplab.norm import RMSNorm


class Gate(nn.Module):
    def __init__(self, d: int) -> None:
        super().__init__()
        self.norm, self.proj = RMSNorm(d), nn.Linear(d, 1)

    def forward(self, s: Tensor) -> Tensor:
        return torch.sigmoid(self.proj(self.norm(s)))


class LoopCore(nn.Module):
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
        self.T, self.fixed_beta = T, fixed_beta
        self.core = nn.ModuleList(make_block() for _ in range(n_core))
        self.gates = nn.ModuleList(Gate(d) for _ in range(T)) if gate == "learned" else None

    def forward(self, s: Tensor) -> Tensor:
        for r in range(self.T):
            cand = s
            for blk in self.core:
                cand = blk(cand)
            beta = self.gates[r](s) if self.gates is not None else torch.full_like(s[..., :1], self.fixed_beta)
            s = s + beta * (cand - s)
        return s
