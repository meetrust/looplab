"""命令行入口：`uv run looplab <子命令>`。

params     打印参数计数（公式 vs PyTorch 实际）
train      训练一个模型（tiny 语料或合成任务），保存 checkpoint 与指标
generate   从 checkpoint 自回归采样
ablate     运行 2×2 消融并导出 Web 可导入的 JSON
fixtures   重新生成跨语言数值样例
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import torch

from .ablation import run_ablation
from .config import REFERENCE, SMALL, TINY, ModelConfig, count_parameters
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
    m = LoopLM(c)
    print(
        f"preset={a.preset}  formula={count_parameters(c):,}  actual={m.num_parameters():,}  L_eff={c.effective_depth}"
    )


def cmd_train(a: argparse.Namespace) -> None:
    if a.task == "corpus":
        probe = CorpusData.default(context=a.context or 64)
        c = _preset(a.preset, vocab=probe.tok.vocab_size, context=probe.context)
        data = probe
    else:
        c = _preset(a.preset, vocab=64, context=a.context or 64)
        data = TaskData(a.task, c.context)
    t = TrainConfig(
        steps=a.steps, batch_size=a.batch_size, lr=a.lr, seed=a.seed, device=a.device, eval_every=max(1, a.steps // 10)
    )
    out = Path(a.out)
    res = train(c, data, t, checkpoint=out / "model.pt", resume=Path(a.resume) if a.resume else None, log=True)
    data.tok.save(out / "tokenizer.json")
    metrics = {
        "final_val_loss": res.final_val_loss,
        "tokens": res.tokens_seen,
        "duration_sec": res.duration_sec,
        "tokens_per_sec": res.tokens_per_sec,
        "device": res.device,
        "params": res.model.num_parameters(),
    }
    (out / "metrics.json").write_text(json.dumps(metrics, indent=2, ensure_ascii=False))
    print(json.dumps(metrics, ensure_ascii=False))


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
    base = _preset(a.preset, vocab=64, context=a.context)
    t = TrainConfig(steps=a.steps, batch_size=a.batch_size, lr=a.lr, device=a.device, eval_every=max(1, a.steps // 10))
    bundle = run_ablation(a.task, base, t, a.seeds, a.match, scale=a.scale, only=a.only)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(bundle, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {out}（{len(bundle['runs'])} 组运行）")


def cmd_fixtures(a: argparse.Namespace) -> None:
    from .fixtures import write_all

    for p in write_all(Path(a.out)) if a.out else write_all():
        print(f"wrote {p}")


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="looplab", description="LoopLab Python 参考实现")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("params")
    s.add_argument("--preset", choices=PRESETS, default="reference")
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
    s.add_argument("--match", choices=["data", "params", "flops"], default="params")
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
