"""Bounded validation-only orchestration over the accepted V2 trainer."""

from __future__ import annotations

import datetime as dt
import fcntl
import json
import os
import platform
import re
import shutil
import signal
import tempfile
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import asdict, replace
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import torch

from .ablation import VARIANT_ORDER, match_variants
from .checkpoint import read_checkpoint
from .config import MAX_SAFE_INTEGER, ModelConfig, count_parameters, estimate_budget
from .data import TaskDataV2
from .evaluation import PROMPT_EVALUATION_PROTOCOL, evaluate_prompts
from .exchange import MAX_BUNDLE_ARRAY, MAX_BUNDLE_BYTES, MAX_BUNDLE_NODES, MAX_RUNS, scale_for, version_record
from .runner import _data_record, _routing_diagnostic, _sha256, _source
from .task_protocol import fingerprint
from .train import TrainConfig, train
from .utils import device_label

PLAN_VERSION = "looplab-experiment-plan-v1"
CONTROLS = ("D_fixed", "depth_matched_moe")


def _timestamp() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


def _source_record() -> dict:
    package = Path(__file__).parent
    paths = sorted([*package.glob("*.py"), package / "experiment-bundle-v2.schema.json"])
    return {**_source(), "pythonSourceFingerprint": fingerprint({path.name: _sha256(path) for path in paths})}


def _runtime() -> dict:
    return {
        "threads": torch.get_num_threads(),
        "interopThreads": torch.get_num_interop_threads(),
        "deterministicAlgorithms": torch.are_deterministic_algorithms_enabled(),
    }


def _write(path: Path, value: dict) -> None:
    payload = (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False) + "\n").encode()
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
            os.replace(temporary, path)
            descriptor = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)
        finally:
            temporary.unlink(missing_ok=True)


def read_json(path: Path) -> dict:
    def unique(pairs: list[tuple]) -> dict:
        value = dict(pairs)
        if len(pairs) != len(value):
            raise ValueError(f"duplicate JSON key in {path.name}")
        return value

    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique)


def _id(value: str) -> str:
    if not isinstance(value, str) or re.fullmatch(r"[a-z0-9][a-z0-9-]{0,47}", value) is None:
        raise ValueError("IDs must have 1–48 lowercase ASCII letters, digits or hyphens")
    return value


def _positive(value: int, maximum: int, name: str) -> int:
    if type(value) is not int or not 1 <= value <= maximum:
        raise ValueError(f"{name} must be an integer in [1, {maximum}]")
    return value


@contextmanager
def _lock(root: Path, *, shared: bool = False) -> Iterator[None]:
    if not (root / "manifest.json").is_file():
        raise ValueError("frozen experiment manifest is missing")
    with (root / ".lock").open("a+b") as stream:
        try:
            fcntl.flock(stream, (fcntl.LOCK_SH if shared else fcntl.LOCK_EX) | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("another experiment command holds the output lock") from error
        yield


def _bundle_layout(cohort: str, mode: str, variants: list[str], seeds: list[int], steps: int) -> list[dict]:
    # Conservative structural bounds for the compact V2 run record. Actual export still runs V2 validation.
    per_seed = min(
        MAX_RUNS // len(variants),
        MAX_BUNDLE_NODES // ((45 * steps + 8192) * len(variants)),
        MAX_BUNDLE_BYTES // ((720 * steps + 65536) * len(variants)),
    )
    if not per_seed:
        raise ValueError("planned per-seed variants exceed the conservative V2 shard budget")
    return [
        {"id": f"{cohort}-{part}", "mode": mode, "variants": variants, "seeds": seeds[start : start + per_seed]}
        for part, start in enumerate(range(0, len(seeds), per_seed), 1)
    ]


def freeze(root: Path, draft: dict) -> str:
    if draft.keys() != {"experimentId", "purpose", "dataProfile", "threads", "checkpointEvery", "cohorts"}:
        raise ValueError("unexpected or missing experiment plan fields")
    if (draft["purpose"], draft["dataProfile"]) != ("technical-smoke", "task-data-v2-default"):
        raise ValueError("research execution requires an approved study data profile and test release integration")
    return _publish_manifest(root, _compile_plan(draft, TaskDataV2, _data_record))


def _compile_plan(
    draft: dict,
    open_data: Callable[[str, int], TaskDataV2],
    describe_data: Callable[[TaskDataV2], dict],
) -> dict:
    _id(draft["experimentId"])
    _positive(draft["threads"], 128, "threads")
    _positive(draft["checkpointEvery"], MAX_BUNDLE_ARRAY, "checkpointEvery")
    if not draft["cohorts"]:
        raise ValueError("plan needs at least one cohort")
    frozen_cohorts, runs, layout, seen, cohort_ids = [], {}, [], set(), set()
    for cohort in draft["cohorts"]:
        if cohort.keys() != {"id", "task", "mode", "base", "training", "seeds", "controlSeeds"}:
            raise ValueError("unexpected or missing cohort fields")
        cid, task, mode = _id(cohort["id"]), cohort["task"], cohort["mode"]
        if cid in cohort_ids or (task, mode) in seen:
            raise ValueError("duplicate cohort ID or task/match mode")
        cohort_ids.add(cid)
        seen.add((task, mode))
        base = ModelConfig.from_dict(cohort["base"])
        if base.to_dict() != cohort["base"] or base.ffn != "moe" or base.gate != "learned" or base.fixed_beta != 1:
            raise ValueError("cohort needs a complete learned-gate MoE base with fixed_beta=1")
        data = open_data(task, base.context)
        training = dict(cohort["training"])
        if training.keys() & {"eval_batches", "seed"}:
            raise ValueError("eval_batches and seed are derived from the cohort")
        plan = TrainConfig(**training)
        _positive(plan.steps, MAX_BUNDLE_ARRAY, "steps")
        if (
            plan.device not in {"cpu", "cuda", "mps"}
            or plan.warmup > plan.steps
            or plan.lr <= 0
            or plan.batch_size > len(data.samples("train"))
            or base.vocab < data.tok.vocab_size
        ):
            raise ValueError("invalid explicit device, schedule, batch size or vocabulary")
        eval_batches = (len(data.samples("validation")) + plan.batch_size - 1) // plan.batch_size
        plan = replace(plan, eval_batches=eval_batches)
        seeds, control_seeds = cohort["seeds"], cohort["controlSeeds"]
        for values in (seeds, control_seeds):
            if any(type(seed) is not int or not 0 <= seed < 2**32 for seed in values) or len(set(values)) != len(
                values
            ):
                raise ValueError("seed lists must contain unique uint32 values")
        if not seeds or (control_seeds and (mode != "data" or not set(control_seeds) <= set(seeds))):
            raise ValueError("controls require paired seeds in a data-matched cohort")
        names = ["D_loop_moe"] if mode == "standalone" else list(VARIANT_ORDER)
        if mode == "standalone" and len(seeds) != 1:
            raise ValueError("standalone requires exactly one seed")
        configs = (
            {"D_loop_moe": base}
            if mode == "standalone"
            else {name: config for name, (config, _) in match_variants(base, mode).items()}
        )
        if control_seeds:
            fixed = configs["D_loop_moe"].with_(gate="fixed", fixed_beta=1.0)
            unshared = fixed.with_(prelude=0, core=fixed.effective_depth, coda=0, T=1)
            configs.update(dict(zip(CONTROLS, (fixed, unshared), strict=True)))
        if len({scale_for(config, config.context) for config in configs.values()}) != 1:
            raise ValueError("cohort mixes V2 model scales")
        positions = plan.steps * plan.batch_size * base.context
        for name, config in configs.items():
            budget = estimate_budget(config, config.context)
            dense = positions * budget.dense_train_flops_per_position
            triangular = positions * budget.causal_train_flops_per_position
            if max(dense, triangular, positions) > MAX_SAFE_INTEGER:
                raise ValueError("planned cumulative counters exceed the V2 safe-integer limit")
            for seed in control_seeds if name in CONTROLS else seeds:
                run_id = f"{cid}-{name}-s{seed}"
                runs[run_id] = {
                    "cohort": cid,
                    "variant": name,
                    "seed": seed,
                    "config": config.to_dict(),
                    "training": asdict(replace(plan, seed=seed)),
                    "planned": {
                        "parameters": count_parameters(config),
                        "processedPositions": positions,
                        "trainDenseMatmulEstimate": dense,
                        "trainIdealCausalMatmulEstimate": triangular,
                    },
                }
        frozen_cohorts.append(
            {
                **cohort,
                "data": describe_data(data),
                "versions": version_record(data.protocol, PROMPT_EVALUATION_PROTOCOL),
            }
        )
        layout.extend(_bundle_layout(f"{cid}-main", mode, names, seeds, plan.steps))
        if control_seeds:
            layout.extend(_bundle_layout(f"{cid}-controls", mode, ["D_loop_moe", *CONTROLS], control_seeds, plan.steps))
    order = [
        f"{cohort['id']}-{variant}-s{seed}"
        for cohort in frozen_cohorts
        for seed in cohort["seeds"]
        for variant in (["D_loop_moe"] if cohort["mode"] == "standalone" else VARIANT_ORDER)
    ] + [
        f"{cohort['id']}-{variant}-s{seed}"
        for cohort in frozen_cohorts
        for seed in cohort["controlSeeds"]
        for variant in CONTROLS
    ]
    return {
        **draft,
        "format": PLAN_VERSION,
        "createdAt": _timestamp(),
        "source": _source_record(),
        "interopThreads": torch.get_num_interop_threads(),
        "cohorts": frozen_cohorts,
        "runs": runs,
        "runOrder": order,
        "v2BundleLayout": {"threshold": 0.01, "shards": layout},
        "evaluationPolicy": "validation-only; formal test release unavailable for technical smoke",
    }


def _publish_manifest(root: Path, manifest: dict) -> str:
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise ValueError("freeze requires a new or empty output directory")
    # Publish using an exclusive link so competing freeze calls cannot replace a manifest.
    with tempfile.TemporaryDirectory(dir=root.parent) as temp:
        draft_path = Path(temp) / "manifest.json"
        _write(draft_path, manifest)
        draft_path.chmod(0o444)
        (root / "runs").mkdir(exist_ok=True)
        os.link(draft_path, root / "manifest.json")
    return _sha256(root / "manifest.json")


def _manifest(root: Path, expected: str) -> dict:
    path = root / "manifest.json"
    if _sha256(path) != expected:
        raise ValueError("manifest SHA-256 differs from the frozen fingerprint")
    manifest = read_json(path)
    if manifest["format"] != PLAN_VERSION:
        raise ValueError("unsupported experiment plan version")
    return manifest


def _attempts(root: Path, run_id: str) -> list[Path]:
    return sorted((root / "runs" / run_id).glob("attempt-????"))


def _state(path: Path) -> dict:
    if not (path / "progress.json").exists():
        return {"status": "pending", "committedUpdates": 0, "checkpoint": None, "segments": [], "invocations": []}
    return read_json(path / "progress.json")


def status(root: Path, expected: str) -> dict:
    manifest = _manifest(root, expected)
    result = {}
    for run_id in manifest["runOrder"]:
        attempts = _attempts(root, run_id)
        result[run_id] = [{"attempt": path.name, **_state(path)} for path in attempts] or [
            {"status": "pending", "committedUpdates": 0}
        ]
    return {"manifestSha256": expected, "runs": result}


def _advance_run(
    root: Path,
    manifest: dict,
    run_id: str,
    max_segments: int,
    reserve: int,
    retry: str | None,
    command: str,
    *,
    open_data: Callable[[str, int], TaskDataV2] = TaskDataV2,
    describe_data: Callable[[TaskDataV2], dict] = _data_record,
    before_chunk: Callable[[TaskDataV2, str, int], str | None] | None = None,
    max_attempts: int = 9999,
    validation_status: str = "completed",
) -> dict:
    spec = manifest["runs"][run_id]
    cohort = next(row for row in manifest["cohorts"] if row["id"] == spec["cohort"])
    config, plan = ModelConfig.from_dict(spec["config"]), TrainConfig(**spec["training"])
    previous = _attempts(root, run_id)
    directory = root / "runs" / run_id / f"attempt-{len(previous) or 1:04d}"
    progress = _state(directory)
    if progress["status"] == validation_status:
        if retry:
            raise ValueError("a completed run cannot be started again")
        return progress
    if retry:
        if progress["status"] not in {"failed", "blocked"} or not retry.strip():
            raise ValueError("technical retry needs a failed/blocked attempt and an explicit reason")
        _positive(len(previous) + 1, max_attempts, "technical attempt number")
        directory = directory.with_name(f"attempt-{len(previous) + 1:04d}")
        progress = _state(directory)
        progress["technicalRetryReason"] = retry
    elif progress["status"] == "failed":
        raise ValueError("failed attempt requires --retry-reason; evidence remains in its attempt directory")
    directory.mkdir(parents=True, exist_ok=True)
    progress_path = directory / "progress.json"
    progress["invocations"].append(
        {"startedAt": _timestamp(), "previousStatus": progress["status"], "command": command}
    )
    progress.update(status="running", reason=None)
    _write(progress_path, progress)

    try:
        device = torch.device(plan.device)
        if (device.type == "cuda" and not torch.cuda.is_available()) or (
            device.type == "mps"
            and (not torch.backends.mps.is_available() or os.environ.get("PYTORCH_ENABLE_MPS_FALLBACK") == "1")
        ):
            progress.update(status="blocked", reason=f"explicit device unavailable or CPU fallback enabled: {device}")
        else:
            data = open_data(cohort["task"], config.context)
            if describe_data(data) != cohort["data"]:
                raise ValueError("runtime data identity differs from the frozen manifest")
            runtime = {
                **_runtime(),
                "device": str(device),
                "deviceName": device_label(device),
                "python": platform.python_version(),
                "torch": str(torch.__version__),
                "platform": platform.platform(),
            }
            if progress.setdefault("runtime", runtime) != runtime:
                raise ValueError("execution runtime differs from this attempt's locked runtime")
            result = None
            for _ in range(max_segments):
                step = progress["committedUpdates"]
                reason = before_chunk(data, "train", step) if before_chunk is not None else None
                if reason:
                    progress.update(status="blocked", reason=reason)
                    break
                if shutil.disk_usage(directory).free < reserve:
                    progress.update(status="blocked", reason="minimum free disk budget reached")
                    break
                checkpoint = progress["checkpoint"]
                resume = directory / checkpoint["file"] if checkpoint else None
                if resume and _sha256(resume) != checkpoint["sha256"]:
                    raise ValueError("last committed checkpoint SHA-256 differs")
                if step == plan.steps:
                    result = train(config, data, plan, resume=resume)
                    break
                target = min(step + manifest["checkpointEvery"], plan.steps)
                slot = directory / (
                    "checkpoint-b.pt" if resume and resume.name == "checkpoint-a.pt" else "checkpoint-a.pt"
                )
                result = None
                result = train(config, data, plan, checkpoint=slot, resume=resume, stop_after=target)
                sha = _sha256(slot)
                progress["segments"].append(
                    {
                        "start": step,
                        "end": target,
                        "checkpointSha256": sha,
                        "checkpointBytes": slot.stat().st_size,
                        "checkpointDurationSec": result.checkpoint_duration_sec,
                        "validationNllDurationSec": result.validation_duration_sec,
                        "trainDurationSec": result.duration_sec,
                        "trainWallSec": result.training_budget["runWallSec"],
                        **(
                            {
                                "cumulativeBudget": result.training_budget["cumulative"],
                                "parameters": result.model.num_parameters(),
                            }
                            if before_chunk is not None
                            else {}
                        ),
                    }
                )
                progress.update(committedUpdates=target, checkpoint={"file": slot.name, "sha256": sha})
                _write(progress_path, progress)
                if target == plan.steps:
                    break
            if result is not None and progress["committedUpdates"] == plan.steps:
                reason = before_chunk(data, "validation", plan.steps) if before_chunk is not None else None
                if reason:
                    progress.update(status="blocked", reason=reason)
                    return progress
                if before_chunk is not None:
                    pointer = progress["checkpoint"]
                    slot = directory / pointer["file"]
                    safe = read_checkpoint(slot)
                    if (
                        safe["step"] != plan.steps
                        or safe["config"] != config.to_dict()
                        or safe["plan"] != plan.checkpoint_plan()
                        or _sha256(slot) != pointer["sha256"]
                    ):
                        raise ValueError("terminal checkpoint identity differs from the frozen plan")
                    del safe
                started = time.perf_counter()
                routing, gates = _routing_diagnostic(result.model, data)
                trace = evaluate_prompts(result.model, data, "validation")
                if before_chunk is not None and any(
                    row["stopReason"] == "non_finite_logits" for row in trace["traces"]
                ):
                    raise ValueError("non-finite logits in terminal validation")
                _write(
                    directory / "validation.json",
                    {
                        "finalValidation": result.final_validation.record(),
                        "evaluation": trace,
                        "validationBatchIds": result.final_validation_batch_ids,
                        "routing": routing,
                        "gates": gates,
                        "durationSec": time.perf_counter() - started,
                    },
                )
                _write(directory / "history.json", asdict(result.history))
                progress.update(status=validation_status, reason=None, measurementScope="validation-only")
            if progress["status"] == "running":
                progress.update(status="paused", reason="invocation segment limit reached")
    except KeyboardInterrupt:
        # Reload the last published pointer if an interrupt occurred inside the commit window.
        progress = _state(directory)
        progress.update(status="paused", reason="invocation interrupted; resume the last committed checkpoint")
        raise
    except (OSError, RuntimeError, ValueError) as error:
        progress = _state(directory)
        progress.update(status="failed", reason=f"{type(error).__name__}: {error}"[:4096])
    finally:
        progress["invocations"][-1]["finishedAt"] = _timestamp()
        _write(progress_path, progress)
    return progress


def advance(
    root: Path,
    expected: str,
    run_ids: list[str],
    *,
    max_segments: int = 1,
    min_free_bytes: int = 1024**3,
    retry_reason: str | None = None,
    command: str = "",
) -> dict:
    _positive(len(run_ids), 4, "selected runs")
    _positive(max_segments, 100, "max segments per selected run")
    _positive(min_free_bytes, MAX_SAFE_INTEGER, "free disk reserve bytes")
    with _lock(root):
        manifest = _manifest(root, expected)
        if manifest["purpose"] != "technical-smoke":
            raise ValueError("formal research requires its validation-only resource supervisor")
        if len(run_ids) != len(set(run_ids)) or any(run_id not in manifest["runs"] for run_id in run_ids):
            raise ValueError("run IDs must be unique and declared by the frozen manifest")
        if retry_reason and len(run_ids) != 1:
            raise ValueError("technical retry selects exactly one run")
        source = _source_record()
        if any(source[key] != manifest["source"][key] for key in ("commit", "pythonSourceFingerprint")):
            raise ValueError("current source differs from the frozen manifest")
        if torch.get_num_interop_threads() != manifest["interopThreads"]:
            raise ValueError("inter-op thread count differs from the frozen manifest")
        torch.set_num_threads(manifest["threads"])
        torch.use_deterministic_algorithms(True)
        return {
            run_id: _advance_run(root, manifest, run_id, max_segments, min_free_bytes, retry_reason, command)
            for run_id in run_ids
        }


@contextmanager
def invocation_deadline(seconds: int) -> Iterator[None]:
    _positive(seconds, 86400, "invocation deadline seconds")

    def pause(signum, frame):
        raise KeyboardInterrupt

    handlers = {sig: signal.signal(sig, pause) for sig in (signal.SIGALRM, signal.SIGTERM)}
    signal.alarm(seconds)
    try:
        yield
    finally:
        signal.alarm(0)
        for sig, old in handlers.items():
            signal.signal(sig, old)


def archive(root: Path, expected: str, output: Path) -> None:
    if output.resolve().is_relative_to(root.resolve()) or output.exists():
        raise ValueError("archive must be a new file outside the experiment directory")
    with _lock(root, shared=True):
        _manifest(root, expected)
        with tempfile.TemporaryDirectory(dir=output.parent) as temp:
            partial = Path(temp) / "archive.zip"
            with ZipFile(partial, "w", compression=ZIP_DEFLATED) as bundle:
                sums = []
                for path in sorted(root.rglob("*")):
                    if path.is_file() and not path.is_symlink() and not path.name.startswith("."):
                        name = path.relative_to(root).as_posix()
                        bundle.write(path, name)
                        sums.append(f"{_sha256(path)}  {name}\n")
                bundle.writestr("SHA256SUMS", "".join(sums))
            os.link(partial, output)
