"""Day 4 参考答案。"""

import torch
from torch import Tensor, nn

from looplab.expert import SwiGLU


class TopKRouter(nn.Module):
    def __init__(self, d: int, E: int, k: int, mode: str = "renorm") -> None:
        super().__init__()
        self.E, self.k, self.mode = E, k, mode
        self.proj = nn.Linear(d, E, bias=False)

    def forward(self, h: Tensor):
        probs = torch.softmax(self.proj(h), dim=-1)
        idx = probs.argsort(dim=-1, descending=True, stable=True)[:, : self.k]
        top_p = probs.gather(-1, idx)
        w = top_p / top_p.sum(-1, keepdim=True) if self.mode == "renorm" else top_p
        counts = torch.bincount(idx.reshape(-1), minlength=self.E)
        f = counts.to(probs.dtype) / (h.shape[0] * self.k)
        return probs, idx, w, counts, self.E * (f * probs.mean(0)).sum()


class SparseMoE(nn.Module):
    def __init__(self, d: int, f: int, E: int, k: int, mode: str = "renorm") -> None:
        super().__init__()
        self.router = TopKRouter(d, E, k, mode)
        self.experts = nn.ModuleList(SwiGLU(d, f) for _ in range(E))

    def forward(self, x: Tensor) -> Tensor:
        h = x.reshape(-1, x.shape[-1])
        _, idx, w, _, _ = self.router(h)
        out = torch.zeros_like(h)
        flat_e, flat_w = idx.reshape(-1), w.reshape(-1)
        flat_t = torch.arange(h.shape[0], device=h.device).repeat_interleave(self.router.k)
        for e, expert in enumerate(self.experts):
            slots = (flat_e == e).nonzero(as_tuple=True)[0]
            if slots.numel():
                t = flat_t[slots]
                out.index_add_(0, t, expert(h.index_select(0, t)) * flat_w[slots].unsqueeze(-1))
        return out.reshape(x.shape)
