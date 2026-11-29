"""Loop Core：同一组核心 Block 每轮复用，配独立逐轮门控。

Ŝ_{r+1} = R_θ(S_r)                         R_θ = Core 个 Block 依次作用，θ 每轮相同
β_r     = σ(w_rᵀ RMSNorm_r(S_r) + b_r)     逐 token 标量 (B, N, 1)，沿 d 广播
S_{r+1} = S_r + β_r ⊙ (Ŝ_{r+1} − S_r)

- 共享参数：self.core 只实例化一次，循环里反复调用同一对象；梯度按每轮展开自动累加。
- 独立参数：self.gates 为 T 组 (RMSNorm, Linear(d, 1, bias=True))，每组 2d + 1 个参数。
- 固定门控：β ≡ fixed_beta，无参数；fixed_beta = 1 时退化为 S_{r+1} = R_θ(S_r)。
- 不 detach 隐状态：完整梯度经过全部 T 轮。门控是更新步长，不是动态停止。
"""

from __future__ import annotations

import torch
from torch import Tensor, nn

from .block import Block
from .config import ModelConfig
from .norm import RMSNorm


class RoundGate(nn.Module):
    def __init__(self, d: int) -> None:
        super().__init__()
        self.norm = RMSNorm(d)
        self.proj = nn.Linear(d, 1, bias=True)  # w_r ∈ ℝ^d，b_r ∈ ℝ

    def forward(self, s: Tensor) -> Tensor:
        return torch.sigmoid(self.proj(self.norm(s)))  # (B, N, 1)


# region loop_core
class LoopCore(nn.Module):
    def __init__(self, c: ModelConfig) -> None:
        super().__init__()
        self.T, self.gate_kind, self.fixed_beta = c.T, c.gate, c.fixed_beta
        self.core = nn.ModuleList(Block(c) for _ in range(c.core))  # 只创建一次
        self.gates = nn.ModuleList(RoundGate(c.d) for _ in range(c.T)) if c.gate == "learned" else None
        self.record = False
        self.betas: list[Tensor] = []

    def step(self, s: Tensor) -> Tensor:
        for block in self.core:  # R_θ：同一组 Block 对象
            s = block(s)
        return s

    def forward(self, s: Tensor) -> Tensor:
        self.betas = []
        for r in range(self.T):
            candidate = self.step(s)  # Ŝ_{r+1} = R_θ(S_r)
            if self.gates is not None:
                beta = self.gates[r](s)  # 第 r 轮自己的门控参数
            else:
                beta = torch.full_like(s[..., :1], self.fixed_beta)
            if self.record:
                self.betas.append(beta.detach())
            s = s + beta * (candidate - s)  # 门控更新，β 沿隐藏维度广播
        return s


# endregion loop_core
