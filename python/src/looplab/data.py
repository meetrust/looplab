"""数据集：tiny 语料的下一个 token 预测，以及合成任务的带掩码样本。

所有采样都由显式的 torch.Generator 驱动，相同种子得到相同批次。
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from pathlib import Path

import torch
from torch import Tensor

from .model import IGNORE_INDEX
from .tasks import TASKS, TaskSpec
from .tokenizer import TASK_CHARS, CharTokenizer

CORPUS_PATH = Path(__file__).resolve().parents[2] / "data" / "tiny_corpus.txt"


@dataclass(frozen=True)
class TrainingBatch:
    x: Tensor
    y: Tensor
    # None declares all input positions valid, including any literal corpus special characters.
    valid_input_mask: Tensor | None = None


# region corpus_dataset
class CorpusData:
    """字符级语言建模：在连续文本上随机截取长度 N+1 的窗口，x = w[:-1]，y = w[1:]。"""

    def __init__(self, text: str, context: int, val_fraction: float = 0.1) -> None:
        self.tok = CharTokenizer.fit(text)
        ids = torch.tensor(self.tok.encode(text), dtype=torch.long)
        cut = int(len(ids) * (1 - val_fraction))  # 按位置切分，验证集不与训练集重叠
        self.splits = {"train": ids[:cut], "val": ids[cut:]}
        self.context = context
        if len(self.splits["val"]) <= context + 1:
            raise ValueError("语料太短：验证集长度必须大于上下文长度")

    def batch(self, split: str, batch_size: int, g: torch.Generator) -> tuple[Tensor, Tensor]:
        data = self.splits[split]
        starts = torch.randint(0, len(data) - self.context - 1, (batch_size,), generator=g)
        x = torch.stack([data[s : s + self.context] for s in starts.tolist()])
        y = torch.stack([data[s + 1 : s + self.context + 1] for s in starts.tolist()])
        return x, y

    # endregion corpus_dataset

    @classmethod
    def default(cls, context: int) -> CorpusData:
        return cls(CORPUS_PATH.read_text(encoding="utf-8"), context)

    def training_batch(self, batch_size: int, g: torch.Generator) -> TrainingBatch:
        return TrainingBatch(*self.batch("train", batch_size, g))


class TaskData:
    """合成任务：右侧补 PAD；prompt 与 PAD 位置的目标为 IGNORE_INDEX，只训练答案部分。"""

    def __init__(self, task: str | TaskSpec, context: int) -> None:
        self.spec = TASKS[task] if isinstance(task, str) else task
        self.tok = CharTokenizer(TASK_CHARS)
        self.context = context

    def encode(self, prompt: str, answer: str) -> tuple[list[int], list[int]]:
        x, y, _ = self._encode(prompt, answer)
        return x, y

    def _encode(self, prompt: str, answer: str) -> tuple[list[int], list[int], int]:
        ids = [*self.tok.encode(prompt + answer), self.tok.eos_id]
        if len(ids) - 1 > self.context:
            raise ValueError(f"样本长度 {len(ids) - 1} 超过上下文 {self.context}")
        x, y = ids[:-1], ids[1:]
        p = len(prompt)
        y = [IGNORE_INDEX] * (p - 1) + y[p - 1 :]  # 目标从“预测答案第 1 个字符”开始
        pad = self.context - len(x)
        return x + [self.tok.pad_id] * pad, y + [IGNORE_INDEX] * pad, len(x)

    def sample(self, levels: tuple[int, ...], n: int, g: torch.Generator) -> tuple[Tensor, Tensor]:
        x, y, _ = self._sample(levels, n, g)
        return x, y

    def _sample(self, levels: tuple[int, ...], n: int, g: torch.Generator) -> tuple[Tensor, Tensor, list[int]]:
        rng = random.Random(int(torch.randint(0, 2**31 - 1, (1,), generator=g)))
        xs, ys, lengths = [], [], []
        for _ in range(n):
            prompt, answer = self.spec.make(rng, rng.choice(levels))
            x, y, length = self._encode(prompt, answer)
            xs.append(x)
            ys.append(y)
            lengths.append(length)
        return torch.tensor(xs), torch.tensor(ys), lengths

    def batch(self, split: str, batch_size: int, g: torch.Generator) -> tuple[Tensor, Tensor]:
        return self.sample(self.spec.train_levels, batch_size, g)

    def training_batch(self, batch_size: int, g: torch.Generator) -> TrainingBatch:
        x, y, lengths = self._sample(self.spec.train_levels, batch_size, g)
        valid = torch.arange(x.size(1)) < torch.tensor(lengths).unsqueeze(1)
        return TrainingBatch(x, y, valid)
