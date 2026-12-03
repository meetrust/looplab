"""受预算监管的 03-C 参考训练。逐阶段执行预检包中原始脚本。"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import resource
import runpy
import shlex
import signal
import sys
import time
from pathlib import Path

from resources import REFERENCE, charged, locked_ledger, supervise, worker_deadline, write_json

STAGES = ("pause", "resume", "full", "compare")
SCRIPT = Path(__file__).resolve()
ORIGINAL_SHA = "34f69d7dfa08dbb0bfcd353454144887904b4347bd30544ca8a58d28bb3148a4"


def worker(plan: Path, output: Path, stage: str) -> None:
    deadline = worker_deadline()
    signal.setitimer(signal.ITIMER_REAL, max(0.001, deadline - time.monotonic()))
    import torch
    from looplab.model import LoopLM

    shapes = {}

    def record(module, arguments, result):
        if isinstance(module, LoopLM):
            x = arguments[0]
            key = repr(
                (
                    tuple(x.shape),
                    tuple(result.logits.shape),
                    str(x.device),
                    str(result.logits.dtype),
                    module.training and len(arguments) > 1,
                )
            )
            shapes[key] = shapes.get(key, 0) + 1

    hook = torch.nn.modules.module.register_module_forward_hook(record)
    sys.argv = [str(plan), stage, "--out", str(output)]
    try:
        runpy.run_path(str(plan), run_name="__main__")
    finally:
        hook.remove()
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    write_json(
        output / f"{stage}-process.json",
        {
            "forwardInputsAndLogits": shapes,
            "peakRssBytes": peak,
            "threads": [torch.get_num_threads(), torch.get_num_interop_threads()],
            "deterministic": torch.are_deterministic_algorithms_enabled(),
            "dtype": str(torch.get_default_dtype()),
            "mpsFallback": os.environ.get("PYTORCH_ENABLE_MPS_FALLBACK"),
        },
    )
    expected_shape = bool(shapes) if stage == "compare" else any("(1, 512, 4096)" in key for key in shapes)
    if not expected_shape or peak >= REFERENCE.rss:
        raise RuntimeError("actual reference shape or RSS check failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--worker", choices=STAGES)
    args = parser.parse_args()
    digest = hashlib.sha256(args.plan.read_bytes()).hexdigest()
    if digest != ORIGINAL_SHA:
        raise SystemExit("approved reference script SHA mismatch")
    if args.worker:
        worker(args.plan, args.output, args.worker)
        return
    root = args.output.resolve()
    with locked_ledger(root, digest, initialize=not (root / "resources.json").exists()) as (ledger, path, lock):
        env = {
            **os.environ,
            "PYTORCH_ENABLE_MPS_FALLBACK": "0",
            "OMP_NUM_THREADS": "1",
            "VECLIB_MAXIMUM_THREADS": "1",
            "PYTHONDONTWRITEBYTECODE": "1",
        }
        for stage in STAGES:
            prior = [row for row in ledger["invocations"] if row["id"] == stage]
            if prior:
                if prior[-1].get("exitCode") == 0:
                    continue
                if stage != "pause" or len(prior) != 1 or (root / stage).exists():
                    raise SystemExit(f"C-G02 BLOCKED at {stage}. Evidence retained.")
            log = root / (f"{stage}-technical-retry.log" if prior else f"{stage}.log")
            command = [sys.executable, "-u", str(SCRIPT), str(args.plan.resolve()), str(root), "--worker", stage]
            print(shlex.join(command), flush=True)
            result = supervise(ledger, path, lock, stage, command, root=root, limits=REFERENCE, env=env, log=log)
            if result["exitCode"] or result["stopReason"]:
                raise SystemExit(f"C-G02 BLOCKED at {stage}. See {log}.")
            print(json.dumps({key: result[key] for key in ("id", "exitCode", "chargedWallSec", "peakSampledRssBytes")}))
        print(json.dumps({"referenceActiveWallSec": charged(ledger)}))


if __name__ == "__main__":
    main()
