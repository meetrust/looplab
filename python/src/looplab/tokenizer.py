"""字符级 Tokenizer：第一阶段的教学选择，词表小、可完全读懂。

真实 LLM 使用 BPE / Unigram 等子词切分；这里只需要“文本 ↔ 整数序列”的可逆映射。
"""

from __future__ import annotations

import json
from pathlib import Path

PAD, EOS = "_", "\n"


# region char_tokenizer
class CharTokenizer:
    def __init__(self, chars: list[str]) -> None:
        if len(set(chars)) != len(chars):
            raise ValueError("字符表有重复")
        self.itos = list(chars)
        self.stoi = {c: i for i, c in enumerate(self.itos)}

    @classmethod
    def fit(cls, text: str, specials: tuple[str, ...] = (PAD, EOS)) -> CharTokenizer:
        rest = sorted(set(text) - set(specials))
        return cls([*specials, *rest])

    @property
    def vocab_size(self) -> int:
        return len(self.itos)

    def encode(self, s: str) -> list[int]:
        try:
            return [self.stoi[c] for c in s]
        except KeyError as e:
            raise ValueError(f"字符 {e.args[0]!r} 不在词表中") from None

    def decode(self, ids: list[int]) -> str:
        return "".join(self.itos[i] for i in ids)

    # endregion char_tokenizer

    @property
    def pad_id(self) -> int:
        return self.stoi[PAD]

    @property
    def eos_id(self) -> int:
        return self.stoi[EOS]

    def save(self, path: str | Path) -> None:
        Path(path).write_text(json.dumps({"itos": self.itos}, ensure_ascii=False), encoding="utf-8")

    @classmethod
    def load(cls, path: str | Path) -> CharTokenizer:
        return cls(json.loads(Path(path).read_text(encoding="utf-8"))["itos"])


# 合成任务共用的固定字符表（64 以内，便于 TINY 配置 vocab=64）
TASK_CHARS = [PAD, EOS, *"()=+;?YN", *"0123456789", *"abcdefghijklmnopqrstuvwxyz"]
