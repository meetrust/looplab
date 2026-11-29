"""稀疏 MoE Block：按 token 分发，只计算被选中的专家。

forward() 是真实的稀疏实现：对每个专家 e，先 index_select 出选中它的 token，
只把这些 token 送进专家，再用 index_add_ 按权重 g 累加回原位置。
dense_reference() 计算全部专家再按权重求和，只用于等价性测试，不是稀疏计算。
"""

from __future__ import annotations

import torch
from torch import Tensor, nn

from .expert import SwiGLU
from .router import RouteMode, RouterOutput, TopKRouter


# region sparse_moe
class SparseMoE(nn.Module):
    def __init__(self, d: int, f: int, n_experts: int, k: int, mode: RouteMode = "renorm") -> None:
        super().__init__()
        self.router = TopKRouter(d, n_experts, k, mode)
        self.experts = nn.ModuleList(SwiGLU(d, f) for _ in range(n_experts))
        self.last: RouterOutput | None = None
        self.last_tokens_per_expert: list[int] = [0] * n_experts
        self.log: list[tuple[str, RouterOutput]] | None = None  # 由模型在前向前设置，收集每次执行的路由
        self.name = "moe"

    def forward(self, x: Tensor) -> Tensor:
        shape = x.shape
        h = x.reshape(-1, shape[-1])  # (M, d)
        r = self.router(h)
        m, k = h.shape[0], self.router.k
        out = torch.zeros_like(h)
        flat_expert = r.indices.reshape(-1)  # (M·k,)
        flat_weight = r.weights.reshape(-1)  # (M·k,)
        flat_token = torch.arange(m, device=h.device).repeat_interleave(k)  # 每个槽位属于哪个 token
        for e, expert in enumerate(self.experts):
            slots = (flat_expert == e).nonzero(as_tuple=True)[0]
            self.last_tokens_per_expert[e] = int(slots.numel())
            if slots.numel() == 0:
                continue  # 没有 token 选中：该专家本步不执行
            tokens = flat_token[slots]
            y = expert(h.index_select(0, tokens))  # 只计算被分到的 token
            out.index_add_(0, tokens, y * flat_weight[slots].unsqueeze(-1))
        self.last = r
        if self.log is not None:
            self.log.append((self.name, r))
        return out.reshape(shape)

    # endregion sparse_moe

    @torch.no_grad()
    def dense_reference(self, x: Tensor) -> Tensor:
        """全专家前向再按 g（未选中为 0）求和；仅用于测试稀疏实现的数值等价性。"""
        shape = x.shape
        h = x.reshape(-1, shape[-1])
        r = self.router(h)
        all_out = torch.stack([e(h) for e in self.experts], dim=1)  # (M, E, d)
        g = torch.zeros(h.shape[0], len(self.experts), dtype=h.dtype, device=h.device)
        g.scatter_(1, r.indices, r.weights)
        return (g.unsqueeze(-1) * all_out).sum(dim=1).reshape(shape)
