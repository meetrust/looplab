"""Day 4 练习：Top-K 路由与按 token 稀疏分发的 MoE。

公式：p = softmax(W_r h)，A = TopK(p, k)，g_e = p_e / Σ_{j∈A} p_j（renorm）或 g_e = p_e（raw），
MoE(h) = Σ_{e∈A} g_e E_e(h)；f_e = 选中 e 的槽位数 / (M·k)，L_balance = E Σ f_e p̄_e。
Top-K 按概率降序，精确平局时专家 ID 从小到大。
"""

import torch
from torch import Tensor, nn

from looplab.expert import SwiGLU


class TopKRouter(nn.Module):
    def __init__(self, d: int, E: int, k: int, mode: str = "renorm") -> None:
        super().__init__()
        raise NotImplementedError("TODO：proj = nn.Linear(d, E, bias=False)")

    def forward(self, h: Tensor):
        """h: (M, d) → (probs (M, E), indices (M, k), weights (M, k), counts (E,), balance_loss 标量)。"""
        raise NotImplementedError("TODO")


class SparseMoE(nn.Module):
    def __init__(self, d: int, f: int, E: int, k: int, mode: str = "renorm") -> None:
        super().__init__()
        raise NotImplementedError("TODO：router + E 个 SwiGLU 专家")

    def forward(self, x: Tensor) -> Tensor:
        """只对被选中的 (token, 专家) 计算：index_select 取 token，index_add_ 按权重写回。

        不允许“先算全部专家再乘掩码”。
        """
        raise NotImplementedError("TODO")
