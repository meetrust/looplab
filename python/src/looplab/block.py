"""Pre-Norm Transformer Block：注意力子层 + FFN（MoE 或稠密 SwiGLU）子层，各带残差。"""

from __future__ import annotations

from torch import Tensor, nn

from .attention import CausalSelfAttention
from .config import ModelConfig
from .expert import SwiGLU
from .moe import SparseMoE
from .norm import RMSNorm


# region block
class Block(nn.Module):
    def __init__(self, c: ModelConfig) -> None:
        super().__init__()
        self.norm1 = RMSNorm(c.d)
        self.attn = CausalSelfAttention(c.d, c.heads, c.rope_base)
        self.norm2 = RMSNorm(c.d)
        self.ffn: nn.Module = SparseMoE(c.d, c.f, c.E, c.k, c.route_mode) if c.ffn == "moe" else SwiGLU(c.d, c.f)

    def forward(self, x: Tensor) -> Tensor:
        x = x + self.attn(self.norm1(x))  # 残差：x + Attn(RMSNorm(x))
        return x + self.ffn(self.norm2(x))  # 残差：x + FFN(RMSNorm(x))


# endregion block
