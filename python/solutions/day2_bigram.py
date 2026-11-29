"""Day 2 参考答案。"""

import torch
import torch.nn.functional as F
from torch import Tensor, nn


def build_vocab(text: str) -> tuple[dict[str, int], list[str]]:
    itos = sorted(set(text))
    return {c: i for i, c in enumerate(itos)}, itos


def encode(s: str, stoi: dict[str, int]) -> list[int]:
    return [stoi[c] for c in s]


def decode(ids: list[int], itos: list[str]) -> str:
    return "".join(itos[i] for i in ids)


def get_batch(data: Tensor, B: int, N: int, g: torch.Generator) -> tuple[Tensor, Tensor]:
    starts = torch.randint(0, len(data) - N - 1, (B,), generator=g)
    x = torch.stack([data[s : s + N] for s in starts.tolist()])
    y = torch.stack([data[s + 1 : s + N + 1] for s in starts.tolist()])
    return x, y


class BigramLM(nn.Module):
    def __init__(self, vocab: int) -> None:
        super().__init__()
        self.table = nn.Embedding(vocab, vocab)

    def forward(self, idx: Tensor, targets: Tensor | None = None) -> tuple[Tensor, Tensor | None]:
        logits = self.table(idx)
        if targets is None:
            return logits, None
        return logits, F.cross_entropy(logits.reshape(-1, logits.size(-1)), targets.reshape(-1))

    @torch.no_grad()
    def generate(self, idx: Tensor, n: int, g: torch.Generator | None = None) -> Tensor:
        for _ in range(n):
            logits, _ = self(idx[:, -1:])
            nxt = torch.multinomial(torch.softmax(logits[:, -1], -1), 1, generator=g)
            idx = torch.cat([idx, nxt], 1)
        return idx
