"""Decoder-only Loop-MoE 语言模型：Prelude → Loop Core × T → Coda → LM Head。

S_0 = P_α(E[X])，S_T = LoopCore(S_0)，Z = C_γ(S_T) W_out，W_out 与 Embedding 共享。
同一个类通过配置覆盖四类消融架构（见 variants()）。
"""

from __future__ import annotations

from dataclasses import dataclass

import torch
import torch.nn.functional as F
from torch import Tensor, nn

from .block import Block
from .config import ModelConfig
from .moe import SparseMoE
from .norm import RMSNorm
from .recurrent import LoopCore
from .router import RouterOutput

IGNORE_INDEX = -100


@dataclass
class ModelOutput:
    logits: Tensor
    loss: Tensor | None
    lm_loss: Tensor | None
    balance_loss: Tensor | None
    routes: list[tuple[str, RouterOutput]]


# region language_model
class LoopLM(nn.Module):
    def __init__(self, c: ModelConfig) -> None:
        super().__init__()
        self.config = c
        self.embed = nn.Embedding(c.vocab, c.d)
        self.prelude = nn.ModuleList(Block(c) for _ in range(c.prelude))  # P_α
        self.loop = LoopCore(c)  # R_θ × T + 逐轮门控
        self.coda = nn.ModuleList(Block(c) for _ in range(c.coda))  # C_γ
        self.norm = RMSNorm(c.d)
        self.head = nn.Linear(c.d, c.vocab, bias=False)
        if c.tie_embeddings:
            self.head.weight = self.embed.weight  # 同一个 Parameter，计数时只算一次
        self._name_moe()
        self.apply(self._init)

    def forward(
        self, idx: Tensor, targets: Tensor | None = None, *, valid_input_mask: Tensor | None = None
    ) -> ModelOutput:
        self._validate_tokens(idx, targets)
        if valid_input_mask is not None:
            if (
                valid_input_mask.shape != idx.shape
                or valid_input_mask.dtype != torch.bool
                or valid_input_mask.device != idx.device
            ):
                raise ValueError("有效输入 mask 须为与输入对齐的布尔张量")
            if not valid_input_mask[:, 0].all() or (~valid_input_mask[:, :-1] & valid_input_mask[:, 1:]).any():
                raise ValueError("有效输入 mask 须描述非空输入前缀及右侧填充")
            if targets is not None and ((targets != IGNORE_INDEX) & ~valid_input_mask).any():
                raise ValueError("监督位置必须处于有效输入前缀内")
        log: list[tuple[str, RouterOutput]] = []
        for m in self._moe:
            m.log = log
        try:
            s = self.embed(idx)  # (B, N, d)
            for block in self.prelude:
                s = block(s)
            s = self.loop(s)
            for block in self.coda:
                s = block(s)
            logits = self.head(self.norm(s))  # (B, N, V)
        finally:
            for m in self._moe:
                m.log = None
        if targets is None:
            return ModelOutput(logits, None, None, None, log)
        lm = F.cross_entropy(logits.reshape(-1, logits.size(-1)), targets.reshape(-1), ignore_index=IGNORE_INDEX)
        balance = [
            r.balance_loss if valid_input_mask is None else r.valid_statistics(valid_input_mask)[2] for _, r in log
        ]
        bal = torch.stack(balance).mean() if balance else None
        loss = lm + self.config.balance_coef * bal if bal is not None else lm
        return ModelOutput(logits, loss, lm, bal, log)

    # endregion language_model

    def _validate_tokens(self, idx: Tensor, targets: Tensor | None) -> None:
        if idx.ndim != 2 or idx.shape[0] == 0 or not 1 <= idx.shape[1] <= self.config.context:
            raise ValueError(f"输入必须为非空 (B, N)，其中 1 ≤ N ≤ {self.config.context}")
        if idx.dtype not in (torch.int32, torch.int64):
            raise ValueError("输入 token ID 必须是 int32 或 int64")
        if bool(((idx < 0) | (idx >= self.config.vocab)).any()):
            raise ValueError("输入 token ID 超出词表")
        if targets is None:
            return
        if targets.shape != idx.shape or targets.dtype != torch.long or targets.device != idx.device:
            raise ValueError("目标必须与输入形状和设备一致，且类型为 int64")
        supervised = targets != IGNORE_INDEX
        if not bool(supervised.any()):
            raise ValueError("目标必须包含至少一个监督位置")
        if bool((supervised & ((targets < 0) | (targets >= self.config.vocab))).any()):
            raise ValueError("目标 token ID 超出词表")

    def _name_moe(self) -> None:
        self._moe: list[SparseMoE] = []
        for name, m in self.named_modules():
            if isinstance(m, SparseMoE):
                m.name = name.replace(".ffn", "").replace("loop.core", "core")
                self._moe.append(m)

    @staticmethod
    def _init(m: nn.Module) -> None:
        if isinstance(m, nn.Linear):
            nn.init.normal_(m.weight, std=0.02)
            if m.bias is not None:
                nn.init.zeros_(m.bias)
        elif isinstance(m, nn.Embedding):
            nn.init.normal_(m.weight, std=0.02)

    def num_parameters(self) -> int:
        """PyTorch 实际计数；parameters() 对共享 Parameter 自动去重。"""
        return sum(p.numel() for p in self.parameters())

    # region generate
    @torch.no_grad()
    def generate(
        self,
        idx: Tensor,
        max_new_tokens: int,
        temperature: float = 1.0,
        top_k: int | None = None,
        generator: torch.Generator | None = None,
        stop_token: int | None = None,
    ) -> Tensor:
        """自回归采样：每步只取最后位置的 logits；temperature = 0 时贪心。"""
        for _ in range(max_new_tokens):
            ctx = idx[:, -self.config.context :]
            logits = self(ctx).logits[:, -1, :]
            if temperature == 0:
                nxt = logits.argmax(dim=-1, keepdim=True)
            else:
                logits = logits / temperature
                if top_k is not None:
                    kth = logits.topk(min(top_k, logits.size(-1))).values[:, -1:]
                    logits = logits.masked_fill(logits < kth, float("-inf"))
                nxt = torch.multinomial(torch.softmax(logits, -1), 1, generator=generator)
            idx = torch.cat([idx, nxt], dim=1)
            if stop_token is not None and bool((nxt == stop_token).all()):
                break
        return idx

    # endregion generate


def variants(base: ModelConfig) -> dict[str, ModelConfig]:
    """四类消融架构。A/B 为普通堆叠（T=1、固定 β=1 即无门控），C/D 为循环结构。

    普通堆叠的层数取 base 的独立 Block 数（同参数量起点）；预算匹配见 ablation.py。
    """
    layers = base.prelude + base.core + base.coda
    stack = dict(prelude=0, core=layers, coda=0, T=1, gate="fixed", fixed_beta=1.0)
    return {
        "A_dense": base.with_(ffn="dense", **stack),
        "B_moe": base.with_(ffn="moe", **stack),
        "C_loop_dense": base.with_(ffn="dense"),
        "D_loop_moe": base.with_(ffn="moe"),
    }
