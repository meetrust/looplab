"""Top-K 路由与负载均衡损失。与 packages/core/src/moe.ts 同一定义。

p = softmax(W_r h)；A = TopK(p, k)
renorm：g_e = p_e / Σ_{j∈A} p_j        （默认，k ≥ 2）
raw：   g_e = p_e                       （保留原始 Softmax 权重；可训练 Top-1 的替代策略）

注意：TopK 的索引选择本身不可微。router 的梯度只经由被选中专家的权重 g 回传，
以及负载均衡损失里的 p̄。Top-1 + renorm 时 g ≡ 1，LM 损失对 router 的梯度恒为 0。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import torch
from torch import Tensor, nn

RouteMode = Literal["renorm", "raw"]


@dataclass
class RouterOutput:
    probs: Tensor  # (M, E)，全专家 Softmax 概率
    indices: Tensor  # (M, k)，选中专家（按概率降序）
    weights: Tensor  # (M, k)，组合权重 g
    counts: Tensor  # (E,)，每个专家收到的 (token, 槽位) 数
    balance_loss: Tensor  # 标量 L_balance = E Σ f_e p̄_e


# region router
class TopKRouter(nn.Module):
    def __init__(self, d: int, n_experts: int, k: int, mode: RouteMode = "renorm") -> None:
        super().__init__()
        if not 1 <= k <= n_experts:
            raise ValueError(f"需要 1 ≤ k ≤ E，当前 k = {k}，E = {n_experts}")
        self.E, self.k, self.mode = n_experts, k, mode
        self.proj = nn.Linear(d, n_experts, bias=False)  # W_r: (E, d)，参数量 dE

    def forward(self, h: Tensor) -> RouterOutput:
        """h: (M, d)，M = B·N 个 token 展平后统一路由。"""
        probs = torch.softmax(self.proj(h), dim=-1)  # (M, E)
        top_p, indices = probs.topk(self.k, dim=-1)  # 索引不可微
        weights = top_p / top_p.sum(dim=-1, keepdim=True) if self.mode == "renorm" else top_p
        m = h.shape[0]
        counts = torch.bincount(indices.reshape(-1), minlength=self.E)  # (E,)
        f = counts.to(probs.dtype) / (m * self.k)  # 按 N·k 归一化的选中份额（无梯度）
        p_bar = probs.mean(dim=0)  # (E,)，有梯度
        balance_loss = self.E * (f * p_bar).sum()
        return RouterOutput(probs, indices, weights, counts, balance_loss)


# endregion router
