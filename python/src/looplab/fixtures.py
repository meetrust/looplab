"""跨语言确定性数值样例：由 PyTorch（float64）计算，写入仓库根目录 fixtures/。

Web 端的 Vitest 读取同一批文件，核对 TypeScript 数学引擎；pytest 重新计算并核对文件未过期。
矩阵约定在每个文件的 "convention" 字段写明。
"""

from __future__ import annotations

import json
from pathlib import Path

import torch

from .attention import CausalSelfAttention
from .config import REFERENCE, TINY, ModelConfig, count_parameters
from .functional import causal_attention, rmsnorm, stable_softmax
from .model import LoopLM, variants
from .moe import SparseMoE
from .recurrent import RoundGate
from .rope import apply_rope, rope_angles

FIXTURE_DIR = Path(__file__).resolve().parents[3] / "fixtures"
DT = torch.float64


def _t(x) -> torch.Tensor:
    return torch.tensor(x, dtype=DT)


def _l(t: torch.Tensor):
    return t.detach().to(DT).tolist()


def softmax_cases() -> dict:
    cases = []
    for logits, tau, label in [
        ([2.0, 1.0, 0.1], 1.0, 0),
        ([1.5, -0.3, 0.8, 2.2], 0.5, 3),
        ([1000.0, 999.0, -1000.0], 1.0, 1),
        ([-3.0, 0.0, 3.0, 0.0, -1.0], 2.0, 2),
    ]:
        z = _t(logits).requires_grad_(True)
        p = stable_softmax(z / tau)
        ce = torch.nn.functional.cross_entropy((z / tau).unsqueeze(0), torch.tensor([label]))
        ce.backward()
        cases.append(
            {
                "logits": logits,
                "temperature": tau,
                "label": label,
                "probs": _l(p),
                "loss": float(ce.detach()),
                "gradLogits": _l(z.grad),
            }
        )
    return {"convention": "CE = logsumexp(z/τ) − z_y/τ；gradLogits 为对原始 z 的梯度", "cases": cases}


def attention_case() -> dict:
    g = torch.Generator().manual_seed(3)
    n, d, dk = 4, 3, 2
    X = torch.randn(n, d, generator=g, dtype=DT)
    WQ, WK, WV = (torch.randn(d, dk, generator=g, dtype=DT) for _ in range(3))
    out, w = causal_attention(X @ WQ, X @ WK, X @ WV)
    scores = (X @ WQ) @ (X @ WK).T / dk**0.5
    X2 = X.clone()
    X2[-1] = torch.tensor([5.0, -4.0, 2.0], dtype=DT)
    out2, _ = causal_attention(X2 @ WQ, X2 @ WK, X2 @ WV)
    return {
        "convention": "行向量：Q = X W_Q，W_*: (d, d_k)",
        "X": _l(X),
        "WQ": _l(WQ),
        "WK": _l(WK),
        "WV": _l(WV),
        "scores": _l(scores),
        "weights": _l(w),
        "output": _l(out),
        "XFutureChanged": _l(X2),
        "outputFutureChanged": _l(out2),
    }


def rope_case() -> dict:
    g = torch.Generator().manual_seed(5)
    x = torch.randn(5, 6, generator=g, dtype=DT)
    cos, sin = rope_angles(5, 6, 10000.0, offset=2, dtype=DT)
    return {
        "convention": "RoFormer 相邻成对旋转，θ_i = base^(−2i/d)，第 n 行位置 = offset + n",
        "x": _l(x),
        "base": 10000.0,
        "offset": 2,
        "output": _l(apply_rope(x, cos, sin)),
    }


def moe_case() -> dict:
    torch.manual_seed(11)
    n, d, f, E = 5, 4, 6, 4
    cases = []
    for k, mode in [(2, "renorm"), (1, "raw"), (3, "renorm")]:
        moe = SparseMoE(d, f, E, k, mode).to(DT)
        h = torch.randn(n, d, dtype=DT)
        y = moe(h)
        r = moe.last
        cases.append(
            {
                "k": k,
                "mode": mode,
                "h": _l(h),
                "routerWeight": _l(moe.router.proj.weight),
                "experts": [
                    {"gate": _l(e.gate.weight), "up": _l(e.up.weight), "down": _l(e.down.weight)} for e in moe.experts
                ],
                "probs": _l(r.probs),
                "indices": r.indices.tolist(),
                "weights": _l(r.weights),
                "counts": r.counts.tolist(),
                "balanceLoss": float(r.balance_loss.detach()),
                "output": _l(y),
                "tokensPerExpert": list(moe.last_tokens_per_expert),
            }
        )
    return {"convention": "nn.Linear 约定：weight 形状 (out, in)，y = x Wᵀ", "cases": cases}


def loop_case() -> dict:
    W = _t([[0.9, -0.6], [0.7, 0.8]])
    c = _t([0.1, -0.2])
    s = _t([0.5, -0.4])
    gates = [([1.2, -0.5], 0.3), ([-0.4, 0.9], -0.2), ([0.6, 0.6], 0.0)]
    steps = []
    for w, b in gates:
        gate = RoundGate(2).to(DT)
        with torch.no_grad():
            gate.proj.weight.copy_(_t([w]))
            gate.proj.bias.copy_(_t([b]))
        cand = torch.tanh(W @ s + c)
        beta = gate(s.unsqueeze(0)).squeeze()
        nxt = s + beta * (cand - s)
        steps.append({"S": _l(s), "candidate": _l(cand), "beta": float(beta.detach()), "next": _l(nxt)})
        s = nxt
    # 共享参数梯度：f_w(x) = w x 连续三次
    w = _t(1.3).requires_grad_(True)
    x = _t(0.7)
    y = x
    for _ in range(3):
        y = w * y
    y.backward()
    return {
        "convention": "Ŝ = tanh(W s + c)；β = σ(wᵀ RMSNorm(s) + b)，RMSNorm 增益为 1、ε = 1e−6",
        "W": _l(W),
        "c": _l(c),
        "s0": [0.5, -0.4],
        "gates": [{"w": w_, "b": b_} for w_, b_ in gates],
        "steps": steps,
        "chain": {"w": 1.3, "x": 0.7, "T": 3, "value": float(y.detach()), "grad": float(w.grad)},
        "rmsnormCheck": {"x": [3.0, -4.0, 12.0], "y": _l(rmsnorm(_t([3.0, -4.0, 12.0])))},
    }


def gradient_case() -> dict:
    cases = []
    for w, b, x, y, lr in [(0.5, -0.2, 1.5, 2.0, 0.05), (2.0, 1.0, -1.0, 0.5, 0.1), (-1.0, 0.0, 3.0, -2.0, 0.01)]:
        tw, tb = _t(w).requires_grad_(True), _t(b).requires_grad_(True)
        loss = (tw * x + tb - y) ** 2
        loss.backward()
        cases.append(
            {
                "w": w,
                "b": b,
                "x": x,
                "y": y,
                "lr": lr,
                "loss": float(loss.detach()),
                "dw": float(tw.grad),
                "db": float(tb.grad),
                "nextW": w - lr * float(tw.grad),
                "nextB": b - lr * float(tb.grad),
            }
        )
    return {"convention": "L = (w x + b − y)²", "cases": cases}


def params_case() -> dict:
    configs: list[tuple[str, ModelConfig]] = [("reference", REFERENCE), ("tiny", TINY)]
    configs += [(f"tiny-{k}", c) for k, c in variants(TINY).items()]
    configs += [
        ("reference-T4", REFERENCE.with_(T=4)),
        ("reference-fixed-gate", REFERENCE.with_(gate="fixed")),
        ("reference-untied", REFERENCE.with_(tie_embeddings=False)),
        ("reference-E8k1", REFERENCE.with_(E=8, k=1, route_mode="raw")),
    ]
    rows = []
    for name, c in configs:
        actual = LoopLM(c).num_parameters()
        rows.append(
            {
                "name": name,
                "config": c.to_dict(),
                "formula": count_parameters(c),
                "actual": actual,
                "effectiveDepth": c.effective_depth,
            }
        )
    return {"convention": "actual = sum(p.numel() for p in model.parameters())，共享参数自动去重", "rows": rows}


def mha_shape_case() -> dict:
    torch.manual_seed(0)
    attn = CausalSelfAttention(8, 2)
    x = torch.randn(2, 5, 8)
    return {"input": list(x.shape), "output": list(attn(x).shape)}


BUILDERS = {
    "softmax": softmax_cases,
    "attention": attention_case,
    "rope": rope_case,
    "moe": moe_case,
    "loop": loop_case,
    "gradient": gradient_case,
    "params": params_case,
    "mha-shape": mha_shape_case,
}


def build_all() -> dict[str, dict]:
    return {name: fn() for name, fn in BUILDERS.items()}


def write_all(directory: Path = FIXTURE_DIR) -> list[Path]:
    directory.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, data in build_all().items():
        p = directory / f"{name}.json"
        p.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        paths.append(p)
    return paths
