"""Frozen V2 experiment interchange and read-only legacy bundle loading."""

from __future__ import annotations

import json
import math
import sys
from importlib.resources import files
from itertools import islice
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

from .config import (
    CAUSAL_MATMUL_ESTIMATOR,
    DENSE_MATMUL_ESTIMATOR,
    MAX_SAFE_INTEGER,
    REFERENCE,
    SCIENCE_CONTRACT_VERSION,
    ModelConfig,
    count_parameters,
    estimate_budget,
    executed_params_per_token,
)

EXPERIMENT_PROTOCOL = "looplab-experiment-v2"
MAX_BUNDLE_BYTES = 16 * 1024 * 1024
MAX_BUNDLE_DEPTH = 32
MAX_BUNDLE_NODES = 1_000_000
MAX_BUNDLE_ARRAY = 10_000
MAX_RUNS = 256
MAX_ERRORS = 12

_CONFIG_NAMES = {
    "fixed_beta": "fixedBeta",
    "route_mode": "routeMode",
    "tie_embeddings": "tieEmbeddings",
    "balance_coef": "balanceCoef",
    "rope_base": "ropeBase",
}

_LEDGER_KEYS = (
    "processedPositions",
    "nonPadPositions",
    "supervisedPositions",
    "paddingPositions",
    "examples",
    "optimizerUpdates",
    "trainDenseMatmulEstimate",
    "trainIdealCausalMatmulEstimate",
)
_GROUP_RUNTIME = (
    "device",
    "deviceName",
    "dtype",
    "torchVersion",
    "pythonVersion",
    "platform",
    "threads",
    "trainDurationScope",
    "runWallScope",
)


def version_record(data_protocol: str, evaluation_protocol: str) -> dict[str, str]:
    return {
        "scienceContract": SCIENCE_CONTRACT_VERSION,
        "denseEstimator": DENSE_MATMUL_ESTIMATOR,
        "idealCausalEstimator": CAUSAL_MATMUL_ESTIMATOR,
        "dataProtocol": data_protocol,
        "evaluationProtocol": evaluation_protocol,
        "experimentProtocol": EXPERIMENT_PROTOCOL,
        "checkpointProtocol": "looplab-checkpoint-v2",
    }


def model_config_record(config: ModelConfig) -> dict:
    return {_CONFIG_NAMES.get(name, name): value for name, value in config.to_dict().items()}


def _model_config(record: dict) -> ModelConfig:
    inverse = {wire: name for name, wire in _CONFIG_NAMES.items()}
    integer_keys = {"d", "heads", "vocab", "context", "prelude", "core", "coda", "T", "E", "k", "f"}
    return ModelConfig(
        **{inverse.get(key, key): int(value) if key in integer_keys else value for key, value in record.items()}
    )


def scale_for(config: ModelConfig, actual_n: int) -> str:
    if actual_n == REFERENCE.context and config == REFERENCE:
        return "reference"
    size = count_parameters(config)
    dimensions = max(config.d, config.context, config.vocab)
    if dimensions <= 64 and size <= 2_000_000:
        return "smoke"
    if dimensions <= 128 and size <= 6_000_000:
        return "small"
    return "custom"


def _close(a: float, b: float, tolerance: float = 1e-7) -> bool:
    return math.isfinite(a) and math.isfinite(b) and abs(a - b) <= tolerance * max(1, abs(a), abs(b))


def _known_variant(run: dict, c: ModelConfig) -> bool:
    variant = run["variant"]
    if (c.ffn == "dense") != (variant in ("A_dense", "C_loop_dense")):
        return False
    if variant in ("A_dense", "B_moe", "depth_matched_moe"):
        return c.prelude == c.coda == 0 and c.T == c.fixed_beta == 1 and c.gate == "fixed"
    if variant == "D_fixed":
        return c.gate == "fixed" and c.fixed_beta == 1
    return c.gate == "learned"


def _dimensions(run: dict, planned: bool) -> dict:
    totals = run["budget"]["totals"]
    positions, flops = totals["processedPositions"], totals["trainDenseMatmulEstimate"]
    if planned:
        p = run["plan"]
        positions = int(p["actualN"]) * int(p["batchSize"]) * int(p["steps"])
        flops = (
            positions * estimate_budget(_model_config(run["config"]), int(p["actualN"])).dense_train_flops_per_position
        )
    return {"processedPositions": positions, "parameters": run["params"]["total"], "denseFlops": flops}


def _relative(actual: dict, reference: dict) -> dict[str, float] | None:
    if reference["processedPositions"] == 0 or reference["denseFlops"] == 0:
        return None
    return {key: (actual[key] - denominator) / denominator for key, denominator in reference.items()}


def _matching(run: dict, reference: dict | None, comparison: dict) -> dict:
    if reference is None:
        return {
            "referenceRunId": None,
            "plannedRelativeError": None,
            "actualRelativeError": None,
            "status": "unmeasured",
        }
    planned = _relative(_dimensions(run, True), _dimensions(reference, True))
    actual = _relative(_dimensions(run, False), _dimensions(reference, False)) if run["budget"]["steps"] else None
    status = "unmeasured"
    if actual is not None and planned is not None and run["status"] == reference["status"] == "completed":
        key = {"params": "parameters", "flops": "denseFlops", "data": "processedPositions"}[comparison["mode"]]
        error = max(abs(planned[key]), abs(actual[key]))
        status = "matched" if error <= comparison["threshold"] else "unmatched"
    return {
        "referenceRunId": reference["id"],
        "plannedRelativeError": planned,
        "actualRelativeError": actual,
        "status": status,
    }


def _comparison_complete(comparison: dict, by_pair: dict) -> bool:
    expected = {(variant, seed) for variant in comparison["variants"] for seed in comparison["seeds"]}
    return by_pair.keys() == expected and all(run["status"] == "completed" for run in by_pair.values())


def fill_matching(bundle: dict) -> None:
    """Fill matching from frozen plans and actual ledger counts before export."""
    comparison = bundle["comparison"]
    by_pair = {(run["variant"], run["seed"]): run for run in bundle["runs"]}
    for run in bundle["runs"]:
        reference = None if comparison["mode"] == "standalone" else by_pair.get(("D_loop_moe", run["seed"]))
        run["matching"] = _matching(run, reference, comparison)
    comparison["status"] = "complete" if _comparison_complete(comparison, by_pair) else "partial"


def _matching_equal(actual: dict, expected: dict) -> bool:
    for key in ("referenceRunId", "status"):
        if actual[key] != expected[key]:
            return False
    for key in ("plannedRelativeError", "actualRelativeError"):
        if actual[key] is None or expected[key] is None:
            if actual[key] is not expected[key]:
                return False
        elif any(not _close(actual[key][dim], discrepancy, 1e-12) for dim, discrepancy in expected[key].items()):
            return False
    return True


def _check_run(run: dict, versions: dict, check) -> None:
    def require(condition: bool, message: str) -> None:
        check(condition, f"{run['id']}: {message}")

    c = _model_config(run["config"])
    p, b, rt = (run[key] for key in ("plan", "budget", "runtime"))
    corpus = run["task"] == "corpus"
    require(corpus == (versions["dataProtocol"] == "corpus-data-v2"), "task data protocol")
    require(corpus == (versions["evaluationProtocol"] == "corpus-nll-v2"), "task evaluation protocol")
    require(_known_variant(run, c), "variant/model config")
    require(
        run["params"] == {"total": count_parameters(c), "executedPerToken": executed_params_per_token(c)},
        "parameter counts",
    )
    require(scale_for(c, int(p["actualN"])) == run["scale"], "scale/config/shape")
    require(p["warmup"] <= p["steps"], "warmup/horizon")
    require(all(value <= MAX_SAFE_INTEGER for value in _dimensions(run, True).values()), "unsafe planned counts")
    steps = len(b["steps"])
    require(steps == len(run["curve"]) and steps <= p["steps"], "curve and budget length")
    if run["status"] == "completed":
        require(steps == p["steps"] and run["reason"] is None and run["final"] is not None, "completed status/progress")
    else:
        require(run["reason"] is not None, "failure reason")
    if run["status"] == "blocked":
        require(
            steps == 0 and all(run[key] is None for key in ("final", "routing", "gates")),
            "blocked metrics",
        )
    totals = dict.fromkeys(_LEDGER_KEYS, 0)
    for i, step in enumerate(b["steps"]):
        n = i + 1
        require(step["step"] == n, "step sequence")
        require(step["B"] == p["batchSize"] and step["N"] == p["actualN"], "unplanned batch shape")
        estimate = estimate_budget(c, int(step["N"]))
        positions = int(step["B"]) * int(step["N"])
        require(
            step["processedPositions"] == positions
            and step["examples"] == step["B"]
            and step["optimizerUpdates"] == 1
            and step["nonPadPositions"] >= step["B"]
            and 1 <= step["supervisedPositions"] <= step["nonPadPositions"]
            and step["paddingPositions"] + step["nonPadPositions"] == positions
            and step["trainDenseMatmulEstimate"] == positions * estimate.dense_train_flops_per_position
            and step["trainIdealCausalMatmulEstimate"] == positions * estimate.causal_train_flops_per_position,
            "step budget arithmetic",
        )
        for key in _LEDGER_KEYS:
            totals[key] += int(step[key])
        if i >= len(run["curve"]):
            continue
        point = run["curve"][i]
        require(point["step"] == n, "curve step sequence")
        if i < p["warmup"]:
            lr = p["lr"] * n / p["warmup"]
        else:
            progress = (i - p["warmup"]) / max(1, p["steps"] - p["warmup"])
            lr = p["lr"] * (p["minLrRatio"] + (1 - p["minLrRatio"]) * 0.5 * (1 + math.cos(math.pi * progress)))
        require(_close(point["lr"], lr, 1e-12), "schedule LR")
        require(
            _close(point["objective"], point["lmLoss"] + c.balance_coef * point["auxLoss"])
            and (c.ffn == "moe" or point["auxLoss"] == 0),
            "objective arithmetic",
        )
        eval_due = n % p["evalEvery"] == 0
        allowed_missing = run["status"] == "failed" and n == steps
        require(
            eval_due if point["valLoss"] is not None else not eval_due or allowed_missing, "periodic validation timing"
        )
    require(
        totals == b["totals"] and all(n <= MAX_SAFE_INTEGER for n in totals.values()), "cumulative budget arithmetic"
    )
    seconds, wall = rt["trainDurationSec"], rt["runWallSec"]
    processed, supervised = rt["processedPositionsPerSec"], rt["supervisedPositionsPerSec"]
    require(wall is None or wall > 0, "wall timing")
    if seconds is None:
        require(processed is None and supervised is None, "unmeasured throughput")
    else:
        require(
            seconds > 0
            and steps > 0
            and (wall is None or wall >= seconds)
            and processed is not None
            and supervised is not None
            and _close(processed, totals["processedPositions"] / seconds)
            and _close(supervised, totals["supervisedPositions"] / seconds),
            "timing/throughput arithmetic",
        )
    data = run["data"]
    for key in ("trainLevels", "validationLevels", "testLevels"):
        values = data[key]
        require(len(set(values)) == len(values) and bool(values) != corpus, "data levels")
    require(
        len({data["trainFingerprint"], data["validationFingerprint"], data["testFingerprint"]}) == 3,
        "split fingerprints",
    )
    _check_metrics(run, c, corpus, require)


def _check_metrics(run: dict, c: ModelConfig, corpus: bool, require) -> None:
    final, routing, gates = (run[key] for key in ("final", "routing", "gates"))
    if final is not None:
        v = final["validation"]
        ppl = math.exp(v["loss"]) if v["loss"] <= math.log(float.fromhex("0x1.fffffffffffffp1023")) else math.inf
        require(
            _close(v["loss"], v["nllTotal"] / v["supervisedPositions"]) and _close(v["perplexity"], ppl),
            "validation NLL/PPL",
        )
        groups, trace = final["evaluation"], final["traceFingerprint"]
        require(not groups and trace is None if corpus else bool(groups) and trace is not None, "evaluation protocol")
        keys = set()
        measured = {"validation": set(), "test": set()}
        for row in groups:
            key = row["split"], row["level"], row["difficulty"]
            require(key not in keys, "duplicate evaluation group")
            keys.add(key)
            data = run["data"]
            levels = data["testLevels"] if row["split"] == "test" else data["validationLevels"]
            require(
                row["level"] in levels and row["inDistribution"] == (row["level"] in data["trainLevels"]),
                "evaluation level/ID/OOD",
            )
            require(
                max(row["successCount"], row["teacherForcedSuccessCount"]) <= row["sampleCount"],
                "evaluation success denominator",
            )
            measured[row["split"]].add(row["level"])
        if run["status"] == "completed" and not corpus:
            for split, levels in measured.items():
                require(levels == set(run["data"][f"{split}Levels"]), f"missing final {split} levels")
    if routing is not None:
        processed, valid, rows = (routing[key] for key in ("processedPositions", "validPositions", "rows"))
        require(
            c.ffn == "moe"
            and len(rows) == c.effective_depth
            and valid <= processed
            and len({row["layer"] for row in rows}) == len(rows)
            and processed * c.k <= MAX_SAFE_INTEGER,
            "routing execution dimension",
        )
        for row in rows:
            dispatched, assigned, probs = (
                row[key] for key in ("processedCounts", "validCounts", "validMeanProbability")
            )
            require(
                len(dispatched) == len(assigned) == len(probs) == c.E
                and sum(dispatched) == processed * c.k
                and sum(assigned) == valid * c.k
                and _close(sum(probs), 1.0, 1e-6)
                and all(a <= min(valid, d) and d <= processed for a, d in zip(assigned, dispatched, strict=True))
                and _close(
                    row["validBalanceLoss"],
                    c.E * sum(prob * a for prob, a in zip(probs, assigned, strict=True)) / (valid * c.k),
                    1e-6,
                ),
                "routing assignments/probabilities/balance",
            )
    elif run["status"] == "completed":
        require(c.ffn == "dense", "missing MoE routing")
    if gates is not None:
        valid, means, rows = (gates[key] for key in ("validPositions", "meanBeta", "histogram"))
        require(c.gate == "learned" and len(means) == len(rows) == c.T, "gate dimensions")
        require(routing is None or valid == routing["validPositions"], "gate/routing denominator")
        for mean, row in zip(means, rows, strict=False):
            lower = sum(count * (i / 10) for i, count in enumerate(row)) / valid
            require(
                sum(row) == valid and lower - 1e-6 <= mean <= lower + 0.1 + 1e-6, "gate histogram/dimension/denominator"
            )
    elif run["status"] == "completed":
        require(c.gate == "fixed", "missing learned gates")


def _check_cohort(bundle: dict, check) -> None:
    comparison, runs = bundle["comparison"], bundle["runs"]
    variants, seeds = set(comparison["variants"]), set(comparison["seeds"])
    declared = len(variants) * len(seeds)
    check(
        len(variants) == len(comparison["variants"])
        and len(seeds) == len(comparison["seeds"])
        and declared <= MAX_RUNS,
        "duplicate or oversized comparison grid",
    )
    standalone = comparison["mode"] == "standalone"
    check(
        declared == 1 if standalone else "D_loop_moe" in variants and len(variants) >= 2,
        "comparison needs a declared D reference and another arm (or standalone)",
    )
    base = runs[0]
    by_pair = {}
    seen_ids = set()
    seen_configs = {}
    streams = {}
    common_fields = {"f", "prelude", "core", "coda", "T", "ffn", "gate"}
    for run in runs:
        variant, seed = run["variant"], run["seed"]
        pair = variant, seed
        check(run["id"] not in seen_ids and pair not in by_pair, "duplicate run ID or variant-seed")
        check(variant in variants and seed in seeds, "undeclared variant or seed")
        by_pair[pair] = run
        seen_ids.add(run["id"])
        check(
            all(run[key] == base[key] for key in ("task", "scale", "data", "plan")),
            "incompatible task/scale/data/eval/plan",
        )
        check(
            all(run["config"][key] == value for key, value in base["config"].items() if key not in common_fields)
            and (comparison["mode"] != "data" or run["config"]["f"] == base["config"]["f"]),
            "incompatible model configuration",
        )
        check(all(run["runtime"][key] == base["runtime"][key] for key in _GROUP_RUNTIME), "incompatible runtime")
        check(seen_configs.setdefault(variant, run["config"]) == run["config"], "variant config drift across seeds")
        stream = streams.get(seed, [])
        steps = run["budget"]["steps"]
        budget_keys = ("batchFingerprint", "processedPositions", "nonPadPositions", "supervisedPositions")
        check(
            all(all(a[key] == b[key] for key in budget_keys) for a, b in zip(stream, steps, strict=False)),
            "same-seed batch/counter mismatch",
        )
        if len(steps) > len(stream):
            streams[seed] = steps
    completed_cohorts = [
        {(g["split"], g["level"], g["difficulty"], g["sampleCount"]) for g in run["final"]["evaluation"]}
        for run in runs
        if run["status"] == "completed" and run["final"] is not None
    ]
    check(
        not completed_cohorts or all(cohort == completed_cohorts[0] for cohort in completed_cohorts),
        "incompatible evaluation sample denominators",
    )
    for run in runs:
        reference = None if standalone else by_pair.get(("D_loop_moe", run["seed"]))
        if reference is not None:
            c, d = (item["config"] for item in (run, reference))
            variant = run["variant"]
            stacked = variant in ("A_dense", "B_moe", "depth_matched_moe")
            core = d["core"] * d["T"] if variant == "depth_matched_moe" else d["core"]
            check(
                c["core"] == d["prelude"] + core + d["coda"]
                if stacked
                else all(c[k] == d[k] for k in ("prelude", "core", "coda", "T")),
                "comparison topology",
            )
        check(_matching_equal(run["matching"], _matching(run, reference, comparison)), "reference matching evidence")
    check((comparison["status"] == "complete") == _comparison_complete(comparison, by_pair), "comparison completeness")


def _reject_json_constant(value: str) -> Any:
    raise ValueError(f"non-finite JSON number: {value}")


def _unique_pairs(pairs: list[tuple[str, Any]]) -> dict:
    item = {}
    for key, value in pairs:
        if key in item:
            raise ValueError(f"duplicate JSON key: {key}")
        item[key] = value
    return item


def _check_tree(value: Any) -> None:
    pending = [(value, 1)]
    nodes = 0
    while pending:
        item, depth = pending.pop()
        nodes += 1
        if nodes > MAX_BUNDLE_NODES:
            raise ValueError("bundle node limit")
        if type(item) in (dict, list):
            if depth > MAX_BUNDLE_DEPTH:
                raise ValueError("bundle nesting limit")
            container_limit = MAX_BUNDLE_ARRAY if type(item) is list else 64
            if len(item) > container_limit or len(pending) + nodes + len(item) > MAX_BUNDLE_NODES:
                raise ValueError("bundle structure limit")
            if type(item) is dict and any(type(key) is not str for key in item):
                raise ValueError("bundle keys must be strings")
            children = item.values() if type(item) is dict else item
            pending.extend((child, depth + 1) for child in children)
        elif (type(item) is float and not math.isfinite(item)) or (
            type(item) is int and abs(item) > sys.float_info.max
        ):
            raise ValueError("non-finite bundle number")
        elif type(item) not in (int, float, str, bool, type(None)):
            raise ValueError("non-JSON bundle value")


def validate_bundle(bundle: dict) -> dict:
    """Validate V2 structure and cross-field meaning. Provenance requires external evidence."""
    _check_tree(bundle)
    schema = json.loads(files("looplab").joinpath("experiment-bundle-v2.schema.json").read_text(encoding="utf-8"))
    errors = [
        f"{'.'.join(map(str, error.absolute_path))}: {error.message}"
        for error in islice(Draft202012Validator(schema).iter_errors(bundle), MAX_ERRORS)
    ]
    if errors:
        raise ValueError("\n".join(errors))

    def check(condition: bool, message: str) -> None:
        if not condition and len(errors) < MAX_ERRORS and message not in errors:
            errors.append(message)

    for run in bundle["runs"]:
        _check_run(run, bundle["versions"], check)
    _check_cohort(bundle, check)
    if errors:
        raise ValueError("\n".join(errors))
    return bundle


def load_bundle(path: Path) -> dict:
    """Read untrusted raw JSON with size and duplicate-key limits. V1 is returned unchanged."""
    with path.open("rb") as stream:
        raw = stream.read(MAX_BUNDLE_BYTES + 1)
    if len(raw) > MAX_BUNDLE_BYTES:
        raise ValueError("bundle byte limit")
    try:
        bundle = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_pairs, parse_constant=_reject_json_constant)
    except RecursionError as exc:
        raise ValueError("bundle nesting limit") from exc
    _check_tree(bundle)
    if type(bundle) is dict and type(bundle.get("schemaVersion")) is int and bundle["schemaVersion"] == 1:
        fields = {"schemaVersion", "generator", "createdAt", "synthetic", "scale", "description", "runs"}
        if bundle.keys() != fields or type(bundle["runs"]) is not list or not bundle["runs"]:
            raise ValueError("invalid legacy bundle header")
        return bundle
    return validate_bundle(bundle)


def export_bundle(path: Path, bundle: dict) -> None:
    """Export a new validated V2 bundle as interoperable UTF-8 JSON."""
    validate_bundle(bundle)
    text = json.dumps(bundle, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n"
    if len(text.encode("utf-8")) > MAX_BUNDLE_BYTES:
        raise ValueError("bundle byte limit")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
