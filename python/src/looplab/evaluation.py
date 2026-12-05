"""Token-weighted NLL and independent prompt-only greedy evaluation."""

from __future__ import annotations

import math
import random
from collections import defaultdict
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass

import numpy as np
import torch
import torch.nn.functional as F
from torch import Tensor

from .data import TrainingBatch
from .model import IGNORE_INDEX, LoopLM

PROMPT_EVALUATION_PROTOCOL = "prompt-only-greedy-v2"
CORPUS_EVALUATION_PROTOCOL = "corpus-nll-v2"
MAX_NEW_TOKENS = 8


@contextmanager
def evaluation_mode(model: LoopLM, device: torch.device) -> Iterator[None]:
    """Preserve caller mode and global RNG, including the active accelerator."""
    modes = [(module, module.training) for module in model.modules()]
    python_state, numpy_state = random.getstate(), np.random.get_state()
    mps_state = torch.mps.get_rng_state() if device.type == "mps" else None
    cuda = [device] if device.type == "cuda" else []
    try:
        with torch.random.fork_rng(devices=cuda), torch.no_grad():
            model.eval()
            yield
    finally:
        for module, mode in modes:
            module.training = mode
        random.setstate(python_state)
        np.random.set_state(numpy_state)
        if mps_state is not None:
            torch.mps.set_rng_state(mps_state)


@dataclass(frozen=True)
class Nll:
    total: float
    positions: int

    def __post_init__(self) -> None:
        if self.positions <= 0:
            raise ValueError("验证批次必须至少有一个监督位置")
        if not math.isfinite(self.total) or self.total < 0:
            raise ValueError("验证 NLL 必须为有限非负数")
        try:
            math.exp(self.loss)
        except OverflowError as error:
            raise ValueError("验证 perplexity 溢出") from error

    @property
    def loss(self) -> float:
        return self.total / self.positions

    def record(self) -> dict:
        return {
            "nllTotal": self.total,
            "supervisedPositions": self.positions,
            "loss": self.loss,
            "perplexity": math.exp(self.loss),
        }


def evaluate_nll(model: LoopLM, batches: Iterable[TrainingBatch], device: torch.device) -> Nll:
    totals, count = [], 0
    with evaluation_mode(model, device):
        for batch in batches:
            x, y = batch.x.to(device), batch.y.to(device)
            supervised = y != IGNORE_INDEX
            selected = int(supervised.sum())
            if selected == 0:
                raise ValueError("验证批次必须至少有一个监督位置")
            logits = model(x).logits[supervised]
            if not torch.isfinite(logits).all():
                raise ValueError("验证 logits 必须为有限数")
            position_nll = F.cross_entropy(logits, y[supervised], reduction="none")
            totals.append(float(position_nll.to(device="cpu", dtype=torch.float64).sum()))
            count += selected
    return Nll(math.fsum(totals), count)


def greedy_trace(
    model: LoopLM,
    prompt_ids: list[int],
    answer_ids: list[int],
    *,
    eos_id: int,
    valid_output_ids: frozenset[int],
    max_new_tokens: int,
    device: torch.device,
) -> dict:
    """Use the full prefix, bounded by the model context. EOS is a generated token."""
    if type(max_new_tokens) is not int or max_new_tokens <= 0 or not prompt_ids:
        raise ValueError("生成需要非空 prompt 和正的 token 上限")
    if (
        eos_id not in valid_output_ids
        or not answer_ids
        or any(token == eos_id or token not in valid_output_ids for token in answer_ids)
    ):
        raise ValueError("答案含非法 token")
    generated: list[int] = []
    reason = "missing_eos"
    prefix = list(prompt_ids)
    with evaluation_mode(model, device):
        for _ in range(max_new_tokens):
            if len(prefix) > model.config.context:
                reason = "context_overflow"
                break
            logits: Tensor = model(torch.tensor([prefix], device=device)).logits[0, -1]
            if not torch.isfinite(logits).all():
                reason = "non_finite_logits"
                break
            token = int(logits.argmax())
            generated.append(token)
            if token not in valid_output_ids:
                reason = "illegal_token"
                break
            if token == eos_id:
                emitted = generated[:-1]
                if emitted == answer_ids:
                    reason = "correct_eos"
                elif len(emitted) < len(answer_ids):
                    reason = "early_eos"
                elif len(emitted) > len(answer_ids):
                    reason = "extra_output"
                else:
                    reason = "wrong_answer"
                break
            prefix.append(token)
    return {
        "promptIds": prompt_ids,
        "answerIds": answer_ids,
        "generatedIds": generated,
        "stopReason": reason,
        "exactMatch": reason == "correct_eos",
    }


def evaluate_prompts(model: LoopLM, data, split: str, *, max_new_tokens: int = MAX_NEW_TOKENS) -> dict:
    if split not in {"validation", "test"}:
        raise ValueError("生成评估要求 validation 或 test split")
    device = next(model.parameters()).device
    samples = data.samples(split)
    allowed_chars = "YN" if data.manifest["task"] == "parens" else "0123456789"
    allowed = frozenset([data.tok.eos_id, *data.tok.encode(allowed_chars)])
    traces, groups = [], defaultdict(lambda: [0, 0, 0])
    with evaluation_mode(model, device):
        for offset in range(0, len(samples), 32):
            rows = samples[offset : offset + 32]
            batch = data.encode_samples(rows)
            x, y = batch.x.to(device), batch.y.to(device)
            forced_logits = model(x).logits
            finite = torch.isfinite(forced_logits).all(dim=-1)
            forced = (((forced_logits.argmax(-1) == y) & finite) | (y == IGNORE_INDEX)).all(dim=1).tolist()
            for row, teacher_forced in zip(rows, forced, strict=True):
                trace = greedy_trace(
                    model,
                    data.tok.encode(row.prompt),
                    data.tok.encode(row.answer),
                    eos_id=data.tok.eos_id,
                    valid_output_ids=allowed,
                    max_new_tokens=max_new_tokens,
                    device=device,
                )
                traces.append(
                    {
                        "promptId": row.prompt_id,
                        "prompt": row.prompt,
                        "answer": row.answer,
                        "promptLength": len(trace["promptIds"]),
                        "level": row.level,
                        "difficulty": row.difficulty,
                        "inDistribution": not row.is_ood,
                        "teacherForcedExactMatch": teacher_forced,
                        **trace,
                    }
                )
                counts = groups[(row.level, row.difficulty, not row.is_ood)]
                counts[0] += 1
                counts[1] += int(trace["exactMatch"])
                counts[2] += int(teacher_forced)
    if not traces:
        raise ValueError("生成评估 split 为空")
    summary = [
        {
            "split": split,
            "level": level,
            "difficulty": difficulty,
            "inDistribution": is_id,
            "sampleCount": counts[0],
            "successCount": counts[1],
            "teacherForcedSuccessCount": counts[2],
        }
        for (level, difficulty, is_id), counts in sorted(groups.items())
    ]
    return {
        "protocol": PROMPT_EVALUATION_PROTOCOL,
        "split": split,
        "dataFingerprint": data.fingerprints["dataFingerprint"],
        "splitFingerprint": data.fingerprints[f"{split}Fingerprint"],
        "maxNewTokens": max_new_tokens,
        "eosId": data.tok.eos_id,
        "validOutputIds": sorted(allowed),
        "sampleCount": len(traces),
        "successCount": sum(row["successCount"] for row in summary),
        "teacherForcedSuccessCount": sum(row["teacherForcedSuccessCount"] for row in summary),
        "groups": summary,
        "traces": traces,
    }
