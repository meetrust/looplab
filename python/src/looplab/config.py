"""模型配置与参数计数公式（与 packages/core/src/params.ts 一致）。

P_block = 4d² + 2d + (3Edf + dE  若 MoE，否则 3df)
P       = Vd (+Vd 若不共享) + (Prelude + Core + Coda)·P_block + T(2d+1)·[可训练门控] + d
L_eff   = Prelude + Core·T + Coda
"""

from __future__ import annotations

import json
import sys
from dataclasses import asdict, dataclass, field, replace
from typing import Literal

FfnKind = Literal["moe", "dense"]
GateKind = Literal["learned", "fixed"]

SCIENCE_CONTRACT_VERSION = "science-contract-v2"
DENSE_MATMUL_ESTIMATOR = "dense-matmul-v2"
CAUSAL_MATMUL_ESTIMATOR = "causal-triangular-v2"
MAX_SAFE_INTEGER = 2**53 - 1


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
        for name, minimum in (
            ("vocab", 2),
            ("context", 1),
            ("d", 1),
            ("heads", 1),
            ("prelude", 0),
            ("core", 1),
            ("coda", 0),
            ("T", 1),
            ("E", 1),
            ("k", 1),
            ("f", 1),
        ):
            value = getattr(self, name)
            if type(value) is not int or not minimum <= value <= MAX_SAFE_INTEGER:
                raise ValueError(f"{name} 必须是 ≥ {minimum} 的安全整数，当前为 {value!r}")
        if self.d % self.heads != 0:
            raise ValueError(f"d = {self.d} 不能被 heads = {self.heads} 整除")
        if (self.d // self.heads) % 2 != 0:
            raise ValueError("d / heads 必须为偶数（RoPE 成对旋转）")
        if self.k > self.E:
            raise ValueError(f"需要 1 ≤ k ≤ E，当前 k = {self.k}，E = {self.E}")
        if self.ffn not in ("moe", "dense"):
            raise ValueError("ffn 必须是 moe 或 dense")
        if self.gate not in ("learned", "fixed"):
            raise ValueError("gate 必须是 learned 或 fixed")
        if self.route_mode not in ("renorm", "raw"):
            raise ValueError("route_mode 必须是 renorm 或 raw")
        if type(self.tie_embeddings) is not bool:
            raise ValueError("tie_embeddings 必须是布尔值")
        for name in ("fixed_beta", "balance_coef", "rope_base"):
            value = getattr(self, name)
            if type(value) not in (int, float) or not abs(value) <= sys.float_info.max:
                raise ValueError(f"{name} 必须是有限数，当前为 {value!r}")
        if not 0.0 <= self.fixed_beta <= 1.0:
            raise ValueError("fixed_beta 必须在 [0, 1] 内")
        if self.balance_coef < 0:
            raise ValueError("balance_coef 必须 ≥ 0")
        if self.rope_base <= 0:
            raise ValueError("rope_base 必须 > 0")

    @property
    def independent_depth(self) -> int:
        return self.prelude + self.core + self.coda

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
    return _safe_estimate(attn + norms + ffn)


def count_parameters(c: ModelConfig) -> int:
    """公式计数：共享参数只计一次（与轮数 T 无关），门控为 T 组独立参数。"""
    emb = c.vocab * c.d * (1 if c.tie_embeddings else 2)
    blocks = c.independent_depth * block_params(c)
    gates = c.T * (2 * c.d + 1) if c.gate == "learned" else 0
    return _safe_estimate(emb + blocks + gates + c.d)


# endregion count_formula


def executed_params_per_token(c: ModelConfig) -> int:
    """一次前向按执行次数累计的参数量（共享参数每轮重复计入，MoE 只计 k 个专家）。"""
    active_ffn = 3 * c.k * c.d * c.f + c.d * c.E if c.ffn == "moe" else 3 * c.d * c.f
    per_exec = 4 * c.d * c.d + 2 * c.d + active_ffn
    gates = c.T * (2 * c.d + 1) if c.gate == "learned" else 0
    return _safe_estimate(c.effective_depth * per_exec + gates + c.d + c.vocab * c.d)


@dataclass(frozen=True)
class BudgetEstimate:
    actual_n: int
    linear_flops_per_block_per_position: int
    dense_attention_flops_per_block_per_position: int
    causal_attention_flops_per_block_per_position: int
    learned_gate_flops_per_position: int
    head_flops_per_position: int
    dense_forward_flops_per_position: int
    causal_forward_flops_per_position: int
    dense_train_flops_per_position: int
    causal_train_flops_per_position: int
    weight_bytes_fp32: int
    weight_bytes_bf16: int
    train_state_bytes_fp32: int
    kv_cache_bytes_per_position_bf16: int


def _safe_estimate(value: int) -> int:
    if value > MAX_SAFE_INTEGER:
        raise ValueError("估算超出跨语言安全整数范围")
    return value


def estimate_budget(c: ModelConfig, actual_n: int) -> BudgetEstimate:
    """根据实际形状估算矩阵乘法 FLOPs，训练近似为前向的 3 倍。

    dense 对应当前完整注意力矩阵。causal 对应理想三角计算。
    字节数表示理论容量，当前推理没有实现 KV Cache。
    """
    if type(actual_n) is not int or not 1 <= actual_n <= c.context:
        raise ValueError(f"actual_n 必须是 [1, {c.context}] 内的整数，当前为 {actual_n!r}")
    ffn = 2 * c.d * c.E + c.k * 6 * c.d * c.f if c.ffn == "moe" else 6 * c.d * c.f
    linear = 8 * c.d * c.d + ffn
    dense_attn = 4 * c.d * actual_n
    causal_attn = 2 * c.d * (actual_n + 1)
    gates = c.T * 2 * c.d if c.gate == "learned" else 0
    head = 2 * c.vocab * c.d
    dense_forward = c.effective_depth * (linear + dense_attn) + gates + head
    causal_forward = c.effective_depth * (linear + causal_attn) + gates + head
    params = count_parameters(c)
    return BudgetEstimate(
        actual_n=actual_n,
        linear_flops_per_block_per_position=linear,
        dense_attention_flops_per_block_per_position=dense_attn,
        causal_attention_flops_per_block_per_position=causal_attn,
        learned_gate_flops_per_position=gates,
        head_flops_per_position=head,
        dense_forward_flops_per_position=dense_forward,
        causal_forward_flops_per_position=causal_forward,
        dense_train_flops_per_position=_safe_estimate(3 * dense_forward),
        causal_train_flops_per_position=3 * causal_forward,
        weight_bytes_fp32=params * 4,
        weight_bytes_bf16=params * 2,
        train_state_bytes_fp32=_safe_estimate(params * 16),
        kv_cache_bytes_per_position_bf16=4 * c.d * c.effective_depth,
    )


def train_flops_per_token(c: ModelConfig) -> float:
    """旧兼容接口：按配置最大上下文返回理想因果三角估算。"""
    return float(estimate_budget(c, c.context).causal_train_flops_per_position)


FLOPS_FORMULA = (
    "train ≈ 3 × [L_eff·(8d² + F_ffn + A(N)) + I_learned·2dT + 2Vd] / 处理位置。"
    " F_ffn = 2dE + 6kdf（MoE）或 6df（Dense）。"
    " A(N) = 4dN（完整矩阵）或 2d(N+1)（理想因果三角），N 为实际输入长度。只计矩阵乘法。"
)

REFERENCE = ModelConfig()
REFERENCE_TOTAL = 8_396_034

# CPU smoke test 用的小配置（d=64，短上下文）
TINY = ModelConfig(vocab=64, context=64, d=64, heads=4, prelude=1, core=2, coda=1, T=2, ffn="moe", E=4, k=2, f=128)
SMALL = ModelConfig(vocab=128, context=128, d=128, heads=4, prelude=1, core=2, coda=1, T=2, ffn="moe", E=4, k=2, f=256)
