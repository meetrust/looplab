"""Day 3 参考答案。"""

import math

import torch
from torch import Tensor, nn

from looplab.expert import SwiGLU
from looplab.norm import RMSNorm
from looplab.rope import apply_rope, rope_angles


def causal_attention(q: Tensor, k: Tensor, v: Tensor) -> tuple[Tensor, Tensor]:
    n = q.shape[-2]
    scores = q @ k.transpose(-2, -1) / math.sqrt(q.shape[-1])
    mask = torch.triu(torch.ones(n, n, dtype=torch.bool, device=q.device), 1)
    weights = torch.softmax(scores.masked_fill(mask, float("-inf")), dim=-1)
    return weights @ v, weights


class MultiHeadAttention(nn.Module):
    def __init__(self, d: int, heads: int) -> None:
        super().__init__()
        self.h, self.dh = heads, d // heads
        self.q, self.k, self.v, self.o = (nn.Linear(d, d, bias=False) for _ in range(4))

    def forward(self, x: Tensor) -> Tensor:
        B, N, d = x.shape
        split = lambda t: t.view(B, N, self.h, self.dh).transpose(1, 2)  # noqa: E731
        q, k, v = split(self.q(x)), split(self.k(x)), split(self.v(x))
        cos, sin = rope_angles(N, self.dh, device=x.device, dtype=x.dtype)
        out, _ = causal_attention(apply_rope(q, cos, sin), apply_rope(k, cos, sin), v)
        return self.o(out.transpose(1, 2).reshape(B, N, d))


class Block(nn.Module):
    def __init__(self, d: int, heads: int, f: int) -> None:
        super().__init__()
        self.norm1, self.attn = RMSNorm(d), MultiHeadAttention(d, heads)
        self.norm2, self.ffn = RMSNorm(d), SwiGLU(d, f)

    def forward(self, x: Tensor) -> Tensor:
        x = x + self.attn(self.norm1(x))
        return x + self.ffn(self.norm2(x))
