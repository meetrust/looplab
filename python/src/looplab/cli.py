"""命令行入口：`uv run looplab <子命令>`。

params     打印参数计数（公式 vs PyTorch 实际）
train      训练一个模型（tiny 语料或合成任务），保存 checkpoint 与指标
generate   从 checkpoint 自回归采样
ablate     运行 2×2 消融，导出 Workbench 过渡 JSON 及独立训练预算账本
fixtures   重新生成跨语言数值样例
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import torch

from .ablation import run_ablation
from .config import (
    CAUSAL_MATMUL_ESTIMATOR,
    DENSE_MATMUL_ESTIMATOR,
    REFERENCE,
    SMALL,
    TINY,
    ModelConfig,
    count_parameters,
    estimate_budget,
)
from .data import CorpusData, TaskData
from .model import LoopLM
from .tasks import TASKS
from .train import TrainConfig, load_model, train

PRESETS = {"tiny": TINY, "small": SMALL, "reference": REFERENCE}


def _preset(name: str, vocab: int | None = None, context: int | None = None) -> ModelConfig:
    c = PRESETS[name]
    return c.with_(**{k: v for k, v in {"vocab": vocab, "context": context}.items() if v is not None})


def cmd_params(a: argparse.Namespace) -> None:
    c = PRESETS[a.preset]
    n = c.context if a.actual_n is None else a.actual_n
    budget = estimate_budget(c, n)
    m = LoopLM(c)
    print(
        f"preset={a.preset}  formula={count_parameters(c):,}  actual={m.num_parameters():,}  L_eff={c.effective_depth}"
    )
    print(
        f"N={n}  每处理位置训练矩阵 FLOPs 估算  "
        f"{DENSE_MATMUL_ESTIMATOR}={budget.dense_train_flops_per_position:,}  "
        f"{CAUSAL_MATMUL_ESTIMATOR}={budget.causal_train_flops_per_position:,}"
    )


def cmd_train(a: argparse.Namespace) -> None:
    context = 64 if a.context is None else a.context
    if a.task == "corpus":
        c = _preset(a.preset, context=context)
        data = CorpusData.default(context=c.context)
        c = c.with_(vocab=data.tok.vocab_size)
    else:
        c = _preset(a.preset, vocab=64, context=context)
        data = TaskData(a.task, c.context)
    t = TrainConfig(
        steps=a.steps, batch_size=a.batch_size, lr=a.lr, seed=a.seed, device=a.device, eval_every=max(1, a.steps // 10)
    )
    out = Path(a.out)
    res = train(c, data, t, checkpoint=out / "model.pt", resume=Path(a.resume) if a.resume else None, log=True)
    data.tok.save(out / "tokenizer.json")
    metrics = {
        "final_val_loss": res.final_val_loss,
        "trainingBudget": res.training_budget,
        "device": res.device,
        "params": res.model.num_parameters(),
        "tokens": res.tokens_seen,
        "duration_sec": res.duration_sec,
        "tokens_per_sec": res.tokens_per_sec,
        "legacyFieldMeaning": {
            "tokens": "segment supervisedPositions",
            "duration_sec": "segment trainDurationSec",
            "tokens_per_sec": "segment supervisedPositionsPerSec",
        },
    }
    (out / "metrics.json").write_text(json.dumps(metrics, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    print(json.dumps(metrics, ensure_ascii=False, allow_nan=False))


def cmd_generate(a: argparse.Namespace) -> None:
    from .tokenizer import CharTokenizer

    ck = Path(a.checkpoint)
    model = load_model(ck)
    tok = CharTokenizer.load(ck.parent / "tokenizer.json")
    idx = torch.tensor([tok.encode(a.prompt)])
    g = torch.Generator().manual_seed(a.seed)
    out = model.generate(
        idx,
        a.max_new,
        temperature=a.temperature,
        top_k=a.top_k,
        generator=g,
        stop_token=tok.eos_id if a.stop_at_eos else None,
    )
    print(tok.decode(out[0].tolist()))


def cmd_ablate(a: argparse.Namespace) -> None:
    out = Path(a.out)
    ledger_path = out.with_name(f"{out.stem}.budget-ledger.json")
    root = Path(__file__).resolve().parents[3]
    historical = {
        root / "python/runs/ablation-vartrack-params.json",
        root / "apps/web/src/content/data/ablation-vartrack-params.json",
    }
    if {out.resolve(), ledger_path.resolve()} & historical:
        raise ValueError("历史消融归档为只读，请指定新结果文件")
    base = _preset(a.preset, vocab=64, context=a.context)
    t = TrainConfig(steps=a.steps, batch_size=a.batch_size, lr=a.lr, device=a.device, eval_every=max(1, a.steps // 10))
    ledgers: list[dict] = []
    bundle = run_ablation(a.task, base, t, a.seeds, a.match, scale=a.scale, only=a.only, budget_ledgers=ledgers)
    out.parent.mkdir(parents=True, exist_ok=True)
    ledger = {"format": "phase-03a-training-budget-ledgers", "runs": ledgers}
    bundle_json = json.dumps(bundle, ensure_ascii=False, indent=1, allow_nan=False)
    ledger_json = json.dumps(ledger, ensure_ascii=False, indent=2, allow_nan=False)
    out.write_text(bundle_json + "\n", encoding="utf-8")
    ledger_path.write_text(ledger_json + "\n", encoding="utf-8")
    print(f"wrote {out}（{len(bundle['runs'])} 组运行）")
    print(f"wrote {ledger_path}")


def cmd_fixtures(a: argparse.Namespace) -> None:
    from .fixtures import write_all

    for p in write_all(Path(a.out)) if a.out else write_all():
        print(f"wrote {p}")


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="looplab", description="LoopLab Python 参考实现")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("params")
    s.add_argument("--preset", choices=PRESETS, default="reference")
    s.add_argument("--actual-n", type=int, default=None, help="FLOPs 估算的实际输入长度，默认使用配置 context")
    s.set_defaults(fn=cmd_params)

    s = sub.add_parser("train")
    s.add_argument("--preset", choices=PRESETS, default="tiny")
    s.add_argument("--task", choices=[*TASKS, "corpus"], default="corpus")
    s.add_argument("--steps", type=int, default=300)
    s.add_argument("--batch-size", type=int, default=32)
    s.add_argument("--lr", type=float, default=3e-3)
    s.add_argument("--context", type=int, default=None)
    s.add_argument("--seed", type=int, default=0)
    s.add_argument("--device", default="auto")
    s.add_argument("--out", default="runs/train")
    s.add_argument("--resume", default=None)
    s.set_defaults(fn=cmd_train)

    s = sub.add_parser("generate")
    s.add_argument("--checkpoint", required=True)
    s.add_argument("--prompt", default="注意力")
    s.add_argument("--max-new", type=int, default=80)
    s.add_argument("--temperature", type=float, default=0.8)
    s.add_argument("--top-k", type=int, default=None)
    s.add_argument("--seed", type=int, default=0)
    s.add_argument("--stop-at-eos", action="store_true")
    s.set_defaults(fn=cmd_generate)

    s = sub.add_parser("ablate")
    s.add_argument("--preset", choices=PRESETS, default="tiny")
    s.add_argument("--task", choices=list(TASKS), default="vartrack")
    s.add_argument("--match", choices=["data", "params", "flops"], default="params", help="flops 按完整矩阵估算匹配")
    s.add_argument("--seeds", type=int, nargs="+", default=[0, 1])
    s.add_argument("--steps", type=int, default=300)
    s.add_argument("--batch-size", type=int, default=32)
    s.add_argument("--lr", type=float, default=3e-3)
    s.add_argument("--context", type=int, default=64)
    s.add_argument("--device", default="auto")
    s.add_argument("--scale", choices=["smoke", "small", "reference"], default="smoke")
    s.add_argument("--only", nargs="*", default=None)
    s.add_argument("--out", default="runs/ablation.json")
    s.set_defaults(fn=cmd_ablate)

    s = sub.add_parser("fixtures")
    s.add_argument("--out", default=None)
    s.set_defaults(fn=cmd_fixtures)

    a = p.parse_args(argv)
    a.fn(a)


if __name__ == "__main__":
    main()
