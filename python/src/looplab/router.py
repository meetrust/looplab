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
    indices: Tensor  # (M, k)，按概率降序，精确平局按专家 ID 升序
    weights: Tensor  # (M, k)，组合权重 g
    counts: Tensor  # (E,)，每个专家收到的 (token, 槽位) 数
    balance_loss: Tensor  # 标量 L_balance = E Σ f_e p̄_e

    def valid_statistics(self, keep: Tensor) -> tuple[Tensor, Tensor, Tensor]:
        """统计有效输入上的分发数、平均概率和辅助损失，保留原始执行计数。"""
        probs = self.probs[keep.reshape(-1)]
        if not probs.shape[0]:
            raise ValueError("路由统计至少需要一个有效位置")
        indices = self.indices[keep.reshape(-1)]
        counts = torch.bincount(indices.reshape(-1), minlength=probs.shape[1])
        mean = probs.mean(dim=0)
        balance = probs.shape[1] * (counts.to(probs.dtype) * mean).sum() / indices.numel()
        return counts, mean, balance


# region router
class TopKRouter(nn.Module):
    def __init__(self, d: int, n_experts: int, k: int, mode: RouteMode = "renorm") -> None:
        super().__init__()
        if type(n_experts) is not int or type(k) is not int or not 1 <= k <= n_experts:
            raise ValueError(f"需要 1 ≤ k ≤ E，当前 k = {k}，E = {n_experts}")
        if mode not in ("renorm", "raw"):
            raise ValueError("mode 必须是 renorm 或 raw")
        self.E, self.k, self.mode = n_experts, k, mode
        self.proj = nn.Linear(d, n_experts, bias=False)  # W_r: (E, d)，参数量 dE

    def forward(self, h: Tensor) -> RouterOutput:
        """h: (M, d)，M = B·N 个 token 展平后统一路由。"""
        if h.ndim != 2 or h.shape[0] == 0 or h.shape[1] != self.proj.in_features:
            raise ValueError("路由输入必须是非空的 (M, d) 张量")
        logits = self.proj(h)
        if not bool(torch.isfinite(logits).all()):
            raise ValueError("路由 logits 必须为有限数")
        probs = torch.softmax(logits, dim=-1)  # (M, E)
        # 输入列按专家 ID 排列，稳定排序保留精确平局的顺序。
        indices = probs.argsort(dim=-1, descending=True, stable=True)[:, : self.k]
        top_p = probs.gather(-1, indices)
        weights = top_p / top_p.sum(dim=-1, keepdim=True) if self.mode == "renorm" else top_p
        m = h.shape[0]
        counts = torch.bincount(indices.reshape(-1), minlength=self.E)  # (E,)
        f = counts.to(probs.dtype) / (m * self.k)  # 按 N·k 归一化的选中份额（无梯度）
        p_bar = probs.mean(dim=0)  # (E,)，有梯度
        balance_loss = self.E * (f * p_bar).sum()
        return RouterOutput(probs, indices, weights, counts, balance_loss)


# endregion router
