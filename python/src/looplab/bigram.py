"""Day 2 教学模块：Bigram 语言模型——只看前一个 token 的条件概率表。"""

from __future__ import annotations

import torch
import torch.nn.functional as F
from torch import Tensor, nn


# region bigram
class BigramLM(nn.Module):
    """logits[t] = table[x_t]：一张 V × V 的可学习表，第 i 行是“前一个 token 为 i”时的下一个 token logits。"""

    def __init__(self, vocab: int) -> None:
        super().__init__()
        self.table = nn.Embedding(vocab, vocab)

    def forward(self, idx: Tensor, targets: Tensor | None = None) -> tuple[Tensor, Tensor | None]:
        logits = self.table(idx)  # (B, N, V)
        if targets is None:
            return logits, None
        B, N, V = logits.shape
        loss = F.cross_entropy(logits.view(B * N, V), targets.view(B * N))  # 平均每个位置的 −log p
        return logits, loss

    @torch.no_grad()
    def generate(self, idx: Tensor, max_new_tokens: int, generator: torch.Generator | None = None) -> Tensor:
        for _ in range(max_new_tokens):
            logits, _ = self(idx[:, -1:])  # 只需要最后一个 token
            probs = torch.softmax(logits[:, -1, :], dim=-1)
            nxt = torch.multinomial(probs, 1, generator=generator)
            idx = torch.cat([idx, nxt], dim=1)
        return idx


# endregion bigram
