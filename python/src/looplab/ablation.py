"""2×2 消融：{Dense, MoE} × {普通堆叠, 循环}，三种预算匹配方式，多随机种子。

匹配方式（同一时间只能严格固定一个量，其余两个会有偏差，结果里写明误差）：
- data：  四组使用相同的训练批次与处理位置数（默认配置，参数量与 FLOPs 不同）。
- params：以 D（Loop-MoE）的总参数为参照，调整其余各组的中间维度 f，使总参数接近。
- flops： 以 D 的每处理位置完整矩阵训练 FLOPs 估算为参照，调整 f，使计算量接近。
所有组都使用相同的数据、步数与 batch，因此 data 维度始终相同。
"""

from __future__ import annotations

import datetime as dt
import platform
import shlex
import sys
from dataclasses import replace
from typing import Literal

import torch

from . import __version__
from .config import DENSE_MATMUL_ESTIMATOR, ModelConfig, count_parameters, estimate_budget, executed_params_per_token
from .data import TaskData
from .model import IGNORE_INDEX, LoopLM, variants
from .train import TrainConfig, TrainingBudget, train

Match = Literal["data", "params", "flops"]
VARIANT_ORDER = ["A_dense", "B_moe", "C_loop_dense", "D_loop_moe"]


def _metric(c: ModelConfig, match: Match, actual_n: int) -> int:
    if match == "params":
        return count_parameters(c)
    return estimate_budget(c, actual_n).dense_train_flops_per_position


# region budget_match
def match_variants(
    base: ModelConfig, match: Match, *, actual_n: int | None = None
) -> dict[str, tuple[ModelConfig, float]]:
    """误差 = (x − ref) / ref，参照为 D_loop_moe；TaskData 的 N 等于填充后宽度。"""
    if match not in ("data", "params", "flops"):
        raise ValueError(f"未知预算匹配模式：{match!r}")
    vs = variants(base)
    if match == "data":
        return {k: (c, 0.0) for k, c in vs.items()}
    n = base.context if actual_n is None else actual_n
    ref = _metric(vs["D_loop_moe"], match, n)
    out = {}
    for name, c in vs.items():
        if name == "D_loop_moe":
            out[name] = (c, 0.0)
            continue
        candidates = [c.with_(f=f) for f in range(8, 16 * base.f + 1, 8)]
        best = min(candidates, key=lambda cc: abs(_metric(cc, match, n) - ref))
        out[name] = (best, (_metric(best, match, n) - ref) / ref)
    return out


# endregion budget_match


@torch.no_grad()
def length_eval(
    model: LoopLM, data: TaskData, levels: tuple[int, ...], n: int, seed: int, device: torch.device
) -> list[dict]:
    """teacher-forced exact match：答案与 EOS 的每个位置 argmax 都正确才算对。"""
    model.eval()
    g = torch.Generator().manual_seed(seed + 20_000)
    out = []
    for level in levels:
        x, y = data.sample((level,), n, g)
        x, y = x.to(device), y.to(device)
        pred = model(x).logits.argmax(-1)
        mask = y != IGNORE_INDEX
        correct = ((pred == y) | ~mask).all(dim=1).float().mean()
        out.append(
            {
                "length": level,
                "accuracy": float(correct),
                "inDistribution": level in data.spec.train_levels,
                "samples": n,
            }
        )
    return out


@torch.no_grad()
def routing_and_gates(
    model: LoopLM, data: TaskData, seed: int, device: torch.device
) -> tuple[dict | None, dict | None]:
    model.eval()
    g = torch.Generator().manual_seed(seed + 30_000)
    x, _ = data.sample(data.spec.train_levels, 64, g)
    x = x.to(device)
    keep = (x != data.tok.pad_id).reshape(-1)  # 只统计真实 token，不含右侧 PAD
    model.loop.record = True
    out = model(x)
    model.loop.record = False
    routing = None
    if out.routes:
        seen: dict[str, int] = {}
        layers, load, bal = [], [], []
        for name, r in out.routes:
            seen[name] = seen.get(name, -1) + 1
            idx = r.indices[keep]
            counts = torch.bincount(idx.reshape(-1), minlength=r.probs.shape[1]).float()
            f = counts / counts.sum()
            p_bar = r.probs[keep].mean(0)
            layers.append(f"{name}@r{seen[name]}")
            load.append([round(float(v), 6) for v in f])
            bal.append(float(r.probs.shape[1] * (f * p_bar).sum()))
        routing = {"layers": layers, "load": load, "balanceLoss": sum(bal) / len(bal)}
    gates = None
    if model.loop.gates is not None and model.loop.betas:
        means, hists = [], []
        for b in model.loop.betas:
            v = b.reshape(-1)[keep]
            means.append(round(float(v.mean()), 6))
            hists.append(torch.histc(v.float(), bins=10, min=0.0, max=1.0).long().tolist())
        gates = {"meanBeta": means, "histogram": hists}
    return routing, gates


def run_one(
    name: str,
    c: ModelConfig,
    match: Match,
    err: float,
    task: str,
    t: TrainConfig,
    command: str,
    *,
    budget_ledgers: list[dict[str, str | TrainingBudget]] | None = None,
) -> dict:
    data = TaskData(task, c.context)
    res = train(c, data, t)
    device = next(res.model.parameters()).device
    routing, gates = routing_and_gates(res.model, data, t.seed, device)
    h = res.history
    totals = res.training_budget["segment"]["totals"]
    run_id = f"{name}-s{t.seed}"
    if budget_ledgers is not None:
        budget_ledgers.append({"id": run_id, "trainingBudget": res.training_budget})
    return {
        "id": run_id,
        "variant": name,
        "seed": t.seed,
        "task": task,
        "config": {
            "d": c.d,
            "heads": c.heads,
            "vocab": c.vocab,
            "context": c.context,
            "prelude": c.prelude,
            "core": c.core,
            "coda": c.coda,
            "T": c.T,
            "ffn": c.ffn,
            "E": c.E,
            "k": c.k,
            "f": c.f,
            "gate": c.gate,
            "fixedBeta": c.fixed_beta if c.gate == "fixed" else None,
            "routeMode": c.route_mode,
            "tieEmbeddings": c.tie_embeddings,
        },
        "params": {"total": res.model.num_parameters(), "executedPerToken": executed_params_per_token(c)},
        "budget": {
            "trainTokens": res.tokens_seen,
            "trainFlopsEstimate": totals["trainDenseMatmulEstimate"],
            "flopsFormula": f"{DENSE_MATMUL_ESTIMATOR}: 各更新的完整矩阵前向估算 × 3 × B × 实际 N",
            "matchMode": match,
            "matchError": err,
        },
        "runtime": {
            "device": res.device,
            "command": command,
            "torchVersion": torch.__version__,
            "durationSec": res.duration_sec,
            "tokensPerSec": res.tokens_per_sec,
        },
        "curves": {"step": h.step, "trainLoss": h.train_loss, "valLoss": h.val_loss, "gradNorm": h.grad_norm},
        "final": {
            "valLoss": res.final_val_loss,
            "valPerplexity": float(torch.exp(torch.tensor(res.final_val_loss))),
            "lengthEval": length_eval(res.model, data, data.spec.eval_levels, 128, t.seed, device),
        },
        "routing": routing,
        "gates": gates,
        "notes": (
            f"{name}；f={c.f}；match={match}；过渡 Workbench 数据。"
            "trainTokens 是监督位置，训练时间排除评估，tokensPerSec 是同范围的每秒监督位置。"
        ),
    }


def run_ablation(
    task: str,
    base: ModelConfig,
    t: TrainConfig,
    seeds: list[int],
    match: Match,
    scale: str = "smoke",
    only: list[str] | None = None,
    log: bool = True,
    *,
    budget_ledgers: list[dict[str, str | TrainingBudget]] | None = None,
) -> dict:
    command = (
        "looplab " + " ".join(shlex.quote(a) for a in sys.argv[1:]) if sys.argv[1:] else "python -m looplab.ablation"
    )
    matched = match_variants(base, match, actual_n=base.context)
    runs = []
    for seed in seeds:
        for name in VARIANT_ORDER:
            if only and name not in only:
                continue
            c, err = matched[name]
            if log:
                print(f"[ablation] {name} seed={seed} f={c.f} params={count_parameters(c):,} match_err={err:+.3%}")
            run = run_one(name, c, match, err, task, replace(t, seed=seed), command, budget_ledgers=budget_ledgers)
            runs.append(run)
    return {
        "schemaVersion": 1,
        "generator": f"looplab-python {__version__} · torch {torch.__version__} · {platform.machine()}",
        "createdAt": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "synthetic": False,
        "scale": scale,
        "description": f"任务 {task}；匹配 {match}；{len(seeds)} 个种子；{t.steps} 步 × batch {t.batch_size}",
        "runs": runs,
    }
