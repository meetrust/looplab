"""模型配置与参数计数公式（与 packages/core/src/params.ts 一致）。

P_block = 4d² + 2d + (3Edf + dE  若 MoE，否则 3df)
P       = Vd (+Vd 若不共享) + (Prelude + Core + Coda)·P_block + T(2d+1)·[可训练门控] + d
L_eff   = Prelude + Core·T + Coda
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field, replace
from typing import Literal

FfnKind = Literal["moe", "dense"]
GateKind = Literal["learned", "fixed"]


@dataclass(frozen=True)
class ModelConfig:
    vocab: int = 4096
    context: int = 512
    d: int = 256
    heads: int = 4
    prelude: int = 1
    core: int = 2
    coda: int = 1
    T: int = 2
    ffn: FfnKind = "moe"
    E: int = 4
    k: int = 2
    f: int = 512
    gate: GateKind = "learned"
    fixed_beta: float = 1.0
    route_mode: Literal["renorm", "raw"] = "renorm"
    tie_embeddings: bool = True
    balance_coef: float = 0.01
    rope_base: float = 10000.0
    extra: dict = field(default_factory=dict, compare=False)

    def __post_init__(self) -> None:
        if self.d % self.heads != 0:
            raise ValueError(f"d = {self.d} 不能被 heads = {self.heads} 整除")
        if (self.d // self.heads) % 2 != 0:
            raise ValueError("每头维度必须为偶数（RoPE 成对旋转）")
        if self.ffn == "moe" and not 1 <= self.k <= self.E:
            raise ValueError(f"需要 1 ≤ k ≤ E，当前 k = {self.k}，E = {self.E}")
        if self.T < 1 or self.core < 1:
            raise ValueError("T 与 core 至少为 1")
        if not 0.0 <= self.fixed_beta <= 1.0:
            raise ValueError("fixed_beta 必须在 [0, 1] 内")

    @property
    def effective_depth(self) -> int:
        return self.prelude + self.core * self.T + self.coda

    def to_dict(self) -> dict:
        d = asdict(self)
        d.pop("extra", None)
        return d

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), ensure_ascii=False)

    @classmethod
    def from_dict(cls, d: dict) -> ModelConfig:
        known = {k: v for k, v in d.items() if k in cls.__dataclass_fields__ and k != "extra"}
        return cls(**known)

    def with_(self, **kw) -> ModelConfig:
        return replace(self, **kw)


# region count_formula
def block_params(c: ModelConfig) -> int:
    attn = 4 * c.d * c.d
    norms = 2 * c.d
    ffn = 3 * c.E * c.d * c.f + c.d * c.E if c.ffn == "moe" else 3 * c.d * c.f
    return attn + norms + ffn


def count_parameters(c: ModelConfig) -> int:
    """公式计数：共享参数只计一次（与轮数 T 无关），门控为 T 组独立参数。"""
    emb = c.vocab * c.d * (1 if c.tie_embeddings else 2)
    blocks = (c.prelude + c.core + c.coda) * block_params(c)
    gates = c.T * (2 * c.d + 1) if c.gate == "learned" else 0
    return emb + blocks + gates + c.d


# endregion count_formula


def executed_params_per_token(c: ModelConfig) -> int:
    """一次前向按执行次数累计的参数量（共享参数每轮重复计入，MoE 只计 k 个专家）。"""
    active_ffn = 3 * c.k * c.d * c.f + c.d * c.E if c.ffn == "moe" else 3 * c.d * c.f
    per_exec = 4 * c.d * c.d + 2 * c.d + active_ffn
    gates = c.T * (2 * c.d + 1) if c.gate == "learned" else 0
    return c.effective_depth * per_exec + gates + c.d + c.vocab * c.d


def train_flops_per_token(c: ModelConfig) -> float:
    """训练 FLOPs/token ≈ 3 × 前向；只计矩阵乘法（与 params.ts 的 estimateBudget 同一口径）。"""
    per_exec = 8 * c.d * c.d + 2 * c.d * c.E + c.k * 6 * c.d * c.f if c.ffn == "moe" else 8 * c.d * c.d + 6 * c.d * c.f
    attn = 4 * c.d * (c.context + 1) / 2
    gates = c.T * 2 * c.d if c.gate == "learned" else 0
    fwd = c.effective_depth * (per_exec + attn) + gates + 2 * c.vocab * c.d
    return 3 * fwd


FLOPS_FORMULA = (
    "train ≈ 3 × [L_eff·(8d² + 2dE + 6kdf + 2d(N+1)) + 2Vd]（MoE；稠密时 6df 代替 6kdf + 2dE），只计矩阵乘法"
)

REFERENCE = ModelConfig()
REFERENCE_TOTAL = 8_396_034

# CPU smoke test 用的小配置（d=64，短上下文）
TINY = ModelConfig(vocab=64, context=64, d=64, heads=4, prelude=1, core=2, coda=1, T=2, ffn="moe", E=4, k=2, f=128)
SMALL = ModelConfig(vocab=128, context=128, d=128, heads=4, prelude=1, core=2, coda=1, T=2, ffn="moe", E=4, k=2, f=256)
