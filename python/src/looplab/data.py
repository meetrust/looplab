"""数据集：tiny 语料的下一个 token 预测，以及合成任务的带掩码样本。

所有采样都由显式的 torch.Generator 驱动，相同种子得到相同批次。
"""

from __future__ import annotations

import hashlib
import math
import random
from collections.abc import Iterator, Sequence
from copy import deepcopy
from dataclasses import dataclass
from pathlib import Path

import torch
from torch import Tensor

from .model import IGNORE_INDEX
from .task_protocol import SPLITS, TASK_DATA_PROTOCOL, TaskSample, build_task_splits, fingerprint
from .tasks import TASKS, TaskSpec
from .tokenizer import EOS, PAD, TASK_CHARS, CharTokenizer

CORPUS_DATA_PROTOCOL = "corpus-data-v2"
CORPUS_UNK = "<UNK>"
CORPUS_PATH = Path(__file__).resolve().parents[2] / "data" / "tiny_corpus.txt"


@dataclass(frozen=True)
class TrainingBatch:
    x: Tensor
    y: Tensor
    # None declares all input positions valid, including any literal corpus special characters.
    valid_input_mask: Tensor | None = None
    sample_ids: tuple[str, ...] = ()
    batch_id: str | None = None


# region corpus_dataset
class CorpusData:
    """字符级语言建模：在连续文本上随机截取长度 N+1 的窗口，x = w[:-1]，y = w[1:]。"""

    protocol = CORPUS_DATA_PROTOCOL

    def __init__(self, text: str, context: int, val_fraction: float = 0.1, test_fraction: float = 0.0) -> None:
        if type(context) is not int or context < 1:
            raise ValueError("context must be a positive integer")
        if not 0 < val_fraction < 1 or not 0 <= test_fraction < 1 or not 0 < val_fraction + test_fraction < 1:
            raise ValueError("corpus split fractions must leave room for train and validation")
        train_end = math.floor(len(text) * (1 - (val_fraction + test_fraction)))
        val_end = math.floor(len(text) * (1 - test_fraction))
        spans = {"train": (0, train_end), "validation": (train_end, val_end), "test": (val_end, len(text))}
        self.tok = CharTokenizer.fit(text[:train_end], specials=(PAD, EOS, CORPUS_UNK))
        unk_id = self.tok.stoi[CORPUS_UNK]
        self.context = context
        self.splits = {}
        self._window_ids = {}
        source = hashlib.sha256(text.encode("utf-8")).hexdigest()
        split_records = {}
        for split, (start, end) in spans.items():
            tokens = [self.tok.stoi.get(char, unk_id) for char in text[start:end]]
            windows = len(tokens) - context
            required = split != "test" or test_fraction > 0
            if required and windows < 1:
                raise ValueError(f"{split} needs at least context + 1 corpus characters")
            self.splits[split] = torch.tensor(tokens, dtype=torch.long)
            self._window_ids[split] = tuple(
                fingerprint([self.protocol, source, start + offset, context]) for offset in range(windows)
            )
            split_records[split] = {
                "positions": [start, end],
                "windowCount": len(self._window_ids[split]),
                "unknownPositions": tokens.count(unk_id),
                "enabled": required,
            }
        tokenizer = {
            "version": "corpus-char-v2",
            "vocabulary": self.tok.itos.copy(),
            "fitPositions": [0, train_end],
            "unknownId": unk_id,
            "padding": "none; literal underscore and newline are valid corpus inputs",
        }
        self._manifest = {
            "generatorVersion": self.protocol,
            "task": "corpus",
            "sourceFingerprint": source,
            "context": context,
            "tokenizer": tokenizer,
            "positionUnit": "Unicode code points, half-open split spans",
            "windowStartPolicy": "local offsets 0 through split length minus context minus 1 inclusive",
            "splits": split_records,
        }
        self._fingerprints = {
            "dataFingerprint": fingerprint([self.protocol, source, context, spans]),
            "manifestFingerprint": fingerprint(self._manifest),
            "tokenizerFingerprint": fingerprint(tokenizer),
            **{f"{split}Fingerprint": fingerprint([self.protocol, source, spans[split], context]) for split in SPLITS},
        }

    @property
    def manifest(self) -> dict:
        return deepcopy(self._manifest)

    @property
    def fingerprints(self) -> dict[str, str]:
        return self._fingerprints.copy()

    def _record(self, split: str, starts: Sequence[int]) -> TrainingBatch:
        data = self.splits[split]
        x = torch.stack([data[s : s + self.context] for s in starts])
        y = torch.stack([data[s + 1 : s + self.context + 1] for s in starts])
        ids = tuple(self._window_ids[split][s] for s in starts)
        return TrainingBatch(x, y, torch.ones_like(x, dtype=torch.bool), ids, fingerprint(ids))

    def batch_record(self, split: str, batch_size: int, g: torch.Generator) -> TrainingBatch:
        split = "validation" if split == "val" else split
        if type(batch_size) is not int or batch_size < 1:
            raise ValueError("batch size must be a positive integer")
        count = len(self._window_ids[split])
        if not count:
            raise ValueError(f"corpus split {split} is disabled")
        starts = torch.randint(0, count, (batch_size,), generator=g).tolist()
        return self._record(split, starts)

    def batch(self, split: str, batch_size: int, g: torch.Generator) -> tuple[Tensor, Tensor]:
        record = self.batch_record(split, batch_size, g)
        return record.x, record.y

    def evaluation_batches(self, split: str, batch_size: int) -> Iterator[TrainingBatch]:
        if split not in ("validation", "test") or type(batch_size) is not int or batch_size < 1:
            raise ValueError("evaluation requires validation/test and a positive batch size")
        count = len(self._window_ids[split])
        if not count:
            raise ValueError(f"corpus split {split} is disabled")
        for start in range(0, count, batch_size):
            yield self._record(split, range(start, min(start + batch_size, count)))

    # endregion corpus_dataset

    @classmethod
    def default(cls, context: int) -> CorpusData:
        return cls(CORPUS_PATH.read_text(encoding="utf-8"), context, test_fraction=0.1)

    def training_batch(self, batch_size: int, g: torch.Generator) -> TrainingBatch:
        return self.batch_record("train", batch_size, g)


def _encode_task(tok: CharTokenizer, context: int, prompt: str, answer: str) -> tuple[list[int], list[int], int]:
    ids = [*tok.encode(prompt + answer), tok.eos_id]
    if len(ids) - 1 > context:
        raise ValueError(f"样本长度 {len(ids) - 1} 超过上下文 {context}")
    x, y = ids[:-1], ids[1:]
    p = len(prompt)
    y = [IGNORE_INDEX] * (p - 1) + y[p - 1 :]  # 目标从“预测答案第 1 个字符”开始
    pad = context - len(x)
    return x + [tok.pad_id] * pad, y + [IGNORE_INDEX] * pad, len(x)


class TaskData:
    """历史合成任务：保留原生成、抽样和答案掩码语义。"""

    protocol = "legacy-batcher-v1"

    def __init__(self, task: str | TaskSpec, context: int) -> None:
        self.spec = TASKS[task] if isinstance(task, str) else task
        self.tok = CharTokenizer(TASK_CHARS)
        self.context = context

    def encode(self, prompt: str, answer: str) -> tuple[list[int], list[int]]:
        x, y, _ = self._encode(prompt, answer)
        return x, y

    def _encode(self, prompt: str, answer: str) -> tuple[list[int], list[int], int]:
        return _encode_task(self.tok, self.context, prompt, answer)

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


class TaskDataV2:
    """Fixed unique prompts and disjoint train, validation and test cohorts."""

    protocol = TASK_DATA_PROTOCOL

    def __init__(self, task: str, context: int) -> None:
        self.context = context
        self.tok = CharTokenizer(TASK_CHARS)
        self._samples, self._manifest = build_task_splits(task, context)
        tokenizer = {
            "version": "task-char-v1",
            "vocabulary": self.tok.itos.copy(),
            "padId": self.tok.pad_id,
            "eosId": self.tok.eos_id,
        }
        self._manifest["tokenizer"] = tokenizer
        splits = {split: fingerprint([self.protocol, rows["rows"]]) for split, rows in self._manifest["splits"].items()}
        self._fingerprints = {
            "dataFingerprint": fingerprint([self.protocol, task, context, splits, tokenizer]),
            "manifestFingerprint": fingerprint(self._manifest),
            "tokenizerFingerprint": fingerprint(tokenizer),
            **{f"{split}Fingerprint": checksum for split, checksum in splits.items()},
        }

    @property
    def manifest(self) -> dict:
        return deepcopy(self._manifest)

    @property
    def fingerprints(self) -> dict[str, str]:
        return self._fingerprints.copy()

    def samples(self, split: str) -> tuple[TaskSample, ...]:
        return self._samples["validation" if split == "val" else split]

    def encode_samples(self, rows: Sequence[TaskSample]) -> TrainingBatch:
        if not rows:
            raise ValueError("cannot encode an empty sample batch")
        encoded = [_encode_task(self.tok, self.context, row.prompt, row.answer) for row in rows]
        xs, ys, lengths = zip(*encoded, strict=True)
        valid = torch.arange(self.context) < torch.tensor(lengths).unsqueeze(1)
        ids = tuple(row.prompt_id for row in rows)
        return TrainingBatch(torch.tensor(xs), torch.tensor(ys), valid, ids, fingerprint(ids))

    def batch_record(self, split: str, batch_size: int, g: torch.Generator) -> TrainingBatch:
        rows = self.samples(split)
        if type(batch_size) is not int or not 1 <= batch_size <= len(rows):
            raise ValueError(f"batch size must be between 1 and the {len(rows)} distinct {split} prompts")
        indices = torch.randperm(len(rows), generator=g)[:batch_size].tolist()
        return self.encode_samples([rows[index] for index in indices])

    def batch(self, split: str, batch_size: int, g: torch.Generator) -> tuple[Tensor, Tensor]:
        record = self.batch_record(split, batch_size, g)
        return record.x, record.y

    def training_batch(self, batch_size: int, g: torch.Generator) -> TrainingBatch:
        return self.batch_record("train", batch_size, g)

    def evaluation_batches(self, split: str, batch_size: int) -> Iterator[TrainingBatch]:
        if split not in ("validation", "test") or type(batch_size) is not int or batch_size < 1:
            raise ValueError("evaluation requires validation/test and a positive batch size")
        rows = self.samples(split)
        for start in range(0, len(rows), batch_size):
            yield self.encode_samples(rows[start : start + batch_size])
