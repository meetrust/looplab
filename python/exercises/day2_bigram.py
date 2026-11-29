"""Day 2 练习：字符级 Tokenizer、批次采样与 Bigram 语言模型。"""

import torch
from torch import Tensor, nn


def build_vocab(text: str) -> tuple[dict[str, int], list[str]]:
    """返回 (stoi, itos)：按字符排序的可逆映射。"""
    raise NotImplementedError("TODO")


def encode(s: str, stoi: dict[str, int]) -> list[int]:
    raise NotImplementedError("TODO")


def decode(ids: list[int], itos: list[str]) -> str:
    raise NotImplementedError("TODO")


def get_batch(data: Tensor, B: int, N: int, g: torch.Generator) -> tuple[Tensor, Tensor]:
    """从一维 token 张量随机取 B 个长度 N 的窗口：x (B, N)，y 为 x 右移一位。"""
    raise NotImplementedError("TODO")


class BigramLM(nn.Module):
    """logits[b, t] = table[idx[b, t]]，table 为 nn.Embedding(V, V)。"""

    def __init__(self, vocab: int) -> None:
        super().__init__()
        raise NotImplementedError("TODO：创建 V × V 的查表")

    def forward(self, idx: Tensor, targets: Tensor | None = None) -> tuple[Tensor, Tensor | None]:
        """返回 (logits (B, N, V), loss 或 None)。提示：F.cross_entropy 需要 (B·N, V) 与 (B·N,)。"""
        raise NotImplementedError("TODO")

    @torch.no_grad()
    def generate(self, idx: Tensor, n: int, g: torch.Generator | None = None) -> Tensor:
        """每步只取最后一个位置的分布并采样，拼接到 idx 后面，共 n 步。"""
        raise NotImplementedError("TODO")
