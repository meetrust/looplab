"""Replay model/shape and historical arithmetic evidence against checked-out source."""

import argparse
import hashlib
import json
import shlex
from collections import Counter
from math import prod
from pathlib import Path

import torch
from looplab import config
from looplab.block import Block
from looplab.expert import SwiGLU
from looplab.model import LoopLM, variants
from torch import nn
from torch.profiler import ProfilerActivity, profile

ROOT = Path(__file__).resolve().parents[4]
ORACLE = json.loads((ROOT / "fixtures/science-contract-oracles.json").read_bytes())
CASES = {case["id"]: case for case in ORACLE["cases"]}


def history():
    case = CASES["O-04"]
    bundle_paths = [ROOT / path for path in case["inputs"]["sourcePaths"]]
    archived_bytes = bundle_paths[0].read_bytes()
    assert archived_bytes == bundle_paths[1].read_bytes()
    sha = hashlib.sha256(archived_bytes).hexdigest()
    git_blob_sha = hashlib.sha1(
        f"blob {len(archived_bytes)}\0".encode() + archived_bytes
    ).hexdigest()
    assert sha == case["inputs"]["sha256"]
    assert git_blob_sha == case["inputs"]["blobSha1"]
    expected = case["expected"]
    by_variant = {row["variant"]: row for row in expected["variants"]}
    bundle = json.loads(archived_bytes)
    assert len(bundle["runs"]) == expected["historicalRuns"]
    actual_n = case["inputs"]["actualN"]
    rows = []
    for run in bundle["runs"]:
        row = by_variant[run["variant"]]
        saved = run["config"]
        c = config.ModelConfig.from_dict(
            {
                **saved,
                "fixed_beta": (
                    1.0 if saved["fixedBeta"] is None else saved["fixedBeta"]
                ),
                "route_mode": saved["routeMode"],
                "tie_embeddings": saved["tieEmbeddings"],
            }
        )
        command = shlex.split(run["runtime"]["command"])
        steps = int(command[command.index("--steps") + 1])
        batch = int(command[command.index("--batch-size") + 1])
        assert steps == case["inputs"]["steps"] == run["curves"]["step"][-1]
        assert batch == case["inputs"]["batchSize"]
        assert actual_n == c.context == int(command[command.index("--context") + 1])
        processed = steps * batch * actual_n
        supervised = run["budget"]["trainTokens"]
        observed_old = run["budget"]["trainFlopsEstimate"]
        assert (
            observed_old
            == row["legacyFlops"]
            == config.train_flops_per_token(c) * supervised
        )
        assert processed == expected["processedPositionsPerRun"]
        assert supervised == expected["supervisedPositionsPerRun"]
        assert processed == expected["processedOverSupervised"] * supervised
        assert c.f == row["f"] and c.effective_depth == row["effectiveDepth"]
        assert (
            config.count_parameters(c) == run["params"]["total"] == row["totalParams"]
        )
        v2 = getattr(config, "estimate_budget", None)
        if v2:
            budget = v2(c, actual_n)
            assert (
                budget.causal_train_flops_per_position
                == row["idealTrainFlopsPerPosition"]
            )
            assert (
                budget.dense_train_flops_per_position
                == row["denseTrainFlopsPerPosition"]
            )
            assert (
                budget.causal_train_flops_per_position * processed
                == row["idealReestimate"]
            )
            assert (
                budget.dense_train_flops_per_position * processed
                == row["denseReestimate"]
            )
        rows.append(
            {
                "variant": run["variant"],
                "seed": run["seed"],
                "derivedProcessedPositions": processed,
                "recordedSupervisedPositions": supervised,
                "recordedLegacyFlops": observed_old,
                "executedLegacyEstimatorPerPosition": config.train_flops_per_token(c),
                "executedV2": bool(v2),
                "derivedIdealEstimate": row["idealReestimate"],
                "derivedDenseEstimate": row["denseReestimate"],
            }
        )
    for name in by_variant:
        assert (
            sorted(row["seed"] for row in rows if row["variant"] == name)
            == case["inputs"]["seeds"]
        )
    return {"sha256": sha, "blobSha1": git_blob_sha, "runs": rows}


def observe(c, b, n, use_profiler):
    model = LoopLM(c).double()
    model.loop.record = True
    # Zero router weights force exact ties, so zero-row paths are exercised deterministically.
    for moe in model._moe:
        nn.init.zeros_(moe.router.proj.weight)

    linears, experts, blocks = [], [], []

    def hook(sink, name, include_weight=False):
        def record(module, inputs, output):
            record = {
                "module": name,
                "input": list(inputs[0].shape),
                "output": list(output.shape),
            }
            if include_weight:
                record["weight"] = list(module.weight.shape)
            sink.append(record)

        return record

    handles = []
    for name, module in model.named_modules():
        if isinstance(module, nn.Linear):
            handles.append(module.register_forward_hook(hook(linears, name, True)))
        elif isinstance(module, Block):
            handles.append(module.register_forward_hook(hook(blocks, name)))
        elif isinstance(module, SwiGLU):
            handles.append(module.register_forward_hook(hook(experts, name)))

    x = torch.arange(b * n).reshape(b, n) % c.vocab
    try:
        # Keep profiler fixed to CPU forward, with the same model runtime as training.
        if use_profiler:
            with profile(
                activities=[ProfilerActivity.CPU], record_shapes=True, with_flops=True
            ) as prof:
                output = model(x)
            events = [
                {
                    "name": e.name,
                    "inputs": e.input_shapes,
                    "estimatedFlops": e.flops,
                }
                for e in prof.events()
                if e.name in ("aten::mm", "aten::addmm", "aten::bmm")
            ]
        else:
            output = model(x)
            events = []
    finally:
        for handle in handles:
            handle.remove()

    expected_depth = c.prelude + c.core * c.T + c.coda
    assert len(blocks) == expected_depth
    assert len({block["module"] for block in blocks}) == c.prelude + c.core + c.coda
    assert Counter(
        block["module"] for block in blocks if block["module"].startswith("loop.core.")
    ) == {f"loop.core.{i}": c.T for i in range(c.core)}
    per_attention_projection = Counter(
        linear["module"].rsplit(".", 1)[-1]
        for linear in linears
        if ".attn." in linear["module"]
    )
    assert per_attention_projection == {
        name: expected_depth for name in ("q", "k", "v", "o")
    }
    assert [row["output"] for row in linears if row["module"] == "head"] == [
        [b, n, c.vocab]
    ]
    gate_linear_count = sum(row["module"].startswith("loop.gates.") for row in linears)
    assert gate_linear_count == (c.T if c.gate == "learned" else 0)
    if c.ffn == "moe":
        assert len(output.routes) == expected_depth
        assert (
            len([row for row in linears if ".router." in row["module"]])
            == expected_depth
        )
        assert sum(row["input"][0] for row in experts) == b * n * c.k * expected_depth
        assert all(route.indices.shape == (b * n, c.k) for _, route in output.routes)
        actual_by_module = Counter()
        for row in experts:
            name = row["module"].replace(".ffn", "").replace("loop.core", "core")
            actual_by_module[name] += row["input"][0]
        expected_by_module = Counter()
        for name, route in output.routes:
            for e in route.indices.flatten().tolist():
                expected_by_module[f"{name}.experts.{e}"] += 1
        assert actual_by_module == expected_by_module
    else:
        assert len(experts) == expected_depth and not output.routes
    linear_flops = sum(
        2 * prod(row["input"][:-1]) * prod(row["weight"]) for row in linears
    )
    if use_profiler:
        bmm = [event for event in events if event["name"] == "aten::bmm"]
        dh, bh = c.d // c.heads, b * c.heads
        assert [event["inputs"] for event in bmm] == (
            [[[bh, n, dh], [bh, dh, n]], [[bh, n, n], [bh, n, dh]]] * expected_depth
        )
        actual_attention_flops = sum(
            2 * prod(lhs) * rhs[-1] for lhs, rhs in (e["inputs"] for e in bmm)
        )
        shape_flops = linear_flops + actual_attention_flops
    else:
        shape_flops = None

    actual_params = sum(p.numel() for p in model.parameters())
    assert actual_params == model.num_parameters() == config.count_parameters(c)
    assert (model.embed.weight is model.head.weight) == c.tie_embeddings
    v2 = getattr(config, "estimate_budget", None)
    if v2 and use_profiler:
        assert v2(c, n).dense_forward_flops_per_position * b * n == shape_flops

    return {
        "config": c.to_dict(),
        "B": b,
        "N": n,
        "parameters": actual_params,
        "embeddingHeadParameterIdentity": model.embed.weight is model.head.weight,
        "blocks": blocks,
        "linears": linears,
        "experts": experts,
        "routes": [
            {"module": name, "experts": route.indices.tolist()}
            for name, route in output.routes
        ],
        "gateBetaRanges": [
            [item.min().item(), item.max().item()] for item in model.loop.betas
        ],
        "forwardProfilerEvents": events,
        "forwardDenseMatmulDerivedFromObservedShapes": shape_flops,
        "legacyForwardImpliedAtConfiguredLength": config.train_flops_per_token(c)
        / 3
        * b
        * n,
        "v2ForwardDenseEstimate": v2(c, n).dense_forward_flops_per_position * b * n
        if v2
        else None,
        "v2ForwardIdealCausalEstimate": v2(c, n).causal_forward_flops_per_position
        * b
        * n
        if v2
        else None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--no-profiler", action="store_true", help="omit aten operator observations"
    )
    args = parser.parse_args()
    torch.set_num_threads(1)
    torch.manual_seed(307)
    base = config.ModelConfig(
        d=8, heads=2, vocab=16, context=5, prelude=1, core=1, coda=1, T=2, f=16
    )
    runs = {name: (c, 2, 5) for name, c in variants(base).items()}
    runs.update(
        {
            "D_shorter_N": (base, 1, 3),
            "D_single_position": (base, 1, 1),
            "D_fixed_zero": (base.with_(gate="fixed", fixed_beta=0), 2, 5),
            "D_k_all_untied": (base.with_(k=base.E, tie_embeddings=False), 2, 5),
            "B_k_one_raw": (variants(base)["B_moe"].with_(k=1, route_mode="raw"), 2, 5),
        }
    )
    model = LoopLM(config.REFERENCE)
    reference = model.num_parameters()
    assert (
        reference
        == CASES["O-01"]["expected"]["totalParams"]
        == config.count_parameters(config.REFERENCE)
    )
    print(
        json.dumps(
            {
                "torchVersion": torch.__version__,
                "device": "cpu",
                "threads": 1,
                "seed": 307,
                "reference": {
                    "parameters": reference,
                    "effectiveDepth": model.config.effective_depth,
                    "tied": model.embed.weight is model.head.weight,
                },
                "history": history(),
                "operators": {
                    name: observe(c, b, n, not args.no_profiler)
                    for name, (c, b, n) in runs.items()
                },
            },
            indent=2,
            allow_nan=False,
        )
    )


if __name__ == "__main__":
    main()
