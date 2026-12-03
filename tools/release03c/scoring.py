"""One fixed endpoint, one full held-out split. Raw traces stay in the private score."""

from __future__ import annotations

import errno
import hashlib
import json
import os
import tempfile
from collections import Counter
from pathlib import Path

import torch
from looplab.checkpoint import read_checkpoint, restore_model
from looplab.evaluation import MAX_NEW_TOKENS, PROMPT_EVALUATION_PROTOCOL, evaluate_prompts

ROOT = Path("/private/tmp/looplab-phase03c-training")
STUDY = ROOT / "study"
RELEASE = ROOT / "release"
ELIGIBLE_TASKS = {"vartrack": 66, "add": 12, "parens": 11}
DENOMINATORS = {"vartrack": 896, "add": 768, "parens": 1024}
MISSING = "parens-data-A_dense-s2"


TRANSIENT_ERRNOS = frozenset({errno.EAGAIN, errno.EINTR, errno.EBUSY, errno.ESTALE, errno.ETIMEDOUT})


class TechnicalScoreError(OSError):
    """Retryable transient I/O after all gates and data identities have already passed."""


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def sha(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def verified_json(path, expected):
    require(path.is_file() and not path.is_symlink(), "invalid evidence file")
    data = path.read_bytes()
    require(hashlib.sha256(data).hexdigest() == expected, "evidence digest differs")
    return json.loads(data)


def eligible_items(gate, manifest):
    order = manifest["runOrder"]
    items = gate["eligible"]
    require(
        len(set(order)) == len(order) == 90 and order[80] == gate["missingRunId"] == MISSING, "missing run identity"
    )
    require([x["runId"] for x in items] == order[:80] + order[81:], "eligible run identities or order differ")
    require(Counter(x["task"] for x in items) == ELIGIBLE_TASKS, "eligible task denominator")
    cohorts = {x["id"]: x for x in manifest["cohorts"]}
    for item in items:
        spec = manifest["runs"][item["runId"]]
        require(item["task"] == cohorts[spec["cohort"]]["task"] and item["seed"] == spec["seed"], "eligible binding")
    return items


def endpoint(item, manifest, study):
    spec = manifest["runs"][item["runId"]]
    path = Path(item["checkpointPath"])
    expected_dir = study / "experiment/runs" / item["runId"] / "attempt-0001"
    progress = json.loads((expected_dir / "progress.json").read_bytes())
    pointer = progress["checkpoint"]
    require(
        progress["status"] == "validation-complete"
        and progress["committedUpdates"] == 300
        and pointer["file"] in ("checkpoint-a.pt", "checkpoint-b.pt")
        and path == path.resolve() == expected_dir / pointer["file"]
        and sha(path) == pointer["sha256"] == item["checkpointSha256"],
        "ineligible checkpoint or digest",
    )
    state = read_checkpoint(path)
    require(state["config"] == spec["config"], "model configuration differs")
    require(
        state["step"] == 300
        and state["plan"]["seed"] == item["seed"]
        and state["plan"]["scheduleHorizon"] == 300
        and state["history"]["step"] == list(range(1, 301)),
        "model configuration, seed or checkpoint step differs",
    )
    cohort = next(row for row in manifest["cohorts"] if row["id"] == spec["cohort"])
    require(state["data"]["dataFingerprint"] == cohort["data"]["fingerprint"], "checkpoint dataset differs")
    for field in (
        "tokenizerFingerprint",
        "manifestFingerprint",
        "trainFingerprint",
        "validationFingerprint",
        "testFingerprint",
    ):
        require(state["data"][field] == cohort["data"][field], "checkpoint data binding differs")
    model = restore_model(path, device="cpu")
    require(
        sum(p.numel() for p in model.parameters()) == spec["planned"]["parameters"]
        and all(
            p.dtype == torch.float32 and p.device.type == "cpu" and torch.isfinite(p).all() for p in model.parameters()
        ),
        "parameter shape, dtype, device or finiteness differs",
    )
    return model


def check_evaluation(result, data, denominator):
    samples = data.samples("test")
    expected = Counter()
    for cell in data.manifest["cells"]:
        if cell["test"]:
            expected[cell["level"], cell["difficulty"], not cell["ood"]] += cell["test"]
    traces = result["traces"]
    require(
        result["protocol"] == PROMPT_EVALUATION_PROTOCOL
        and result["maxNewTokens"] == MAX_NEW_TOKENS == 8
        and result["split"] == "test"
        and result["dataFingerprint"] == data.fingerprints["dataFingerprint"]
        and result["splitFingerprint"] == data.fingerprints["testFingerprint"]
        and sum(expected.values()) == len(samples) == result["sampleCount"] == denominator == len(traces),
        "test protocol, fingerprint, or prompt denominator differs",
    )
    ids = set()
    groups = Counter()
    exact = Counter()
    forced = Counter()
    for sample, trace in zip(samples, traces, strict=True):
        key = sample.level, sample.difficulty, not sample.is_ood
        require(
            sample.prompt_id == trace["promptId"]
            and sample.prompt_id not in ids
            and (trace["level"], trace["difficulty"], trace["inDistribution"]) == key
            and trace["prompt"] == sample.prompt
            and trace["answer"] == sample.answer
            and trace["promptIds"] == data.tok.encode(sample.prompt)
            and trace["answerIds"] == data.tok.encode(sample.answer),
            "trace identity, target, stratum or sample duplication",
        )
        ids.add(sample.prompt_id)
        strict_em = trace["generatedIds"] == [*trace["answerIds"], data.tok.eos_id]
        require(
            len(trace["generatedIds"]) <= MAX_NEW_TOKENS
            and trace["stopReason"] != "non_finite_logits"
            and (trace["stopReason"] == "correct_eos") is strict_em
            and trace["exactMatch"] is strict_em
            and type(trace["teacherForcedExactMatch"]) is bool,
            "invalid strict generation or diagnostic record",
        )
        groups[key] += 1
        exact[key] += strict_em
        forced[key] += trace["teacherForcedExactMatch"]
    require(groups == expected and len(result["groups"]) == len(groups), "stratum denominator differs")
    expected_rows = [
        dict(
            split="test",
            level=key[0],
            difficulty=key[1],
            inDistribution=key[2],
            sampleCount=groups[key],
            successCount=exact[key],
            teacherForcedSuccessCount=forced[key],
        )
        for key in sorted(groups)
    ]
    require(
        result["groups"] == expected_rows
        and sum(exact.values()) == result["successCount"]
        and sum(forced.values()) == result["teacherForcedSuccessCount"],
        "evaluation totals differ",
    )


def evaluate(model, data, denominator):
    def finite_logits(module, inputs, output):
        if not torch.isfinite(output.logits).all():
            raise ValueError("nonfinite evaluation logits")

    handle = model.register_forward_hook(finite_logits)
    try:
        result = evaluate_prompts(model, data, "test", max_new_tokens=8)
    finally:
        handle.remove()
    check_evaluation(result, data, denominator)
    return result


def publish_private(path, value):
    """Atomic no-clobber publication within a private directory on the same filesystem."""
    require(
        path.parent.is_dir() and path.parent.resolve() == path.parent and path.parent.stat().st_mode & 0o077 == 0,
        "private destination permissions",
    )
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix=".unpublished-")
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(value, stream, sort_keys=True, separators=(",", ":"), allow_nan=False)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temp, path)
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        os.unlink(temp)
    return sha(path)


def score_run(gate_sha, run_id):
    from custody import load_test_data
    from release_gate import verify_gate
    from scheduler import require_worker

    gate = verify_gate(gate_sha)
    require_worker(gate_sha, run_id)
    manifest = verified_json(STUDY / "experiment/manifest.json", gate["manifestSha256"])
    items = eligible_items(gate, manifest)
    selected = next((x for x in items if x["runId"] == run_id), None)
    require(selected is not None, "run is not eligible")
    out = RELEASE / "private/scores" / f"{run_id}.json"
    require(not out.exists(), "score already exists")
    model = endpoint(selected, manifest, STUDY)
    data = load_test_data(gate_sha, selected["task"])
    record = {
        "format": "looplab-03c-test-score-v1",
        "runId": run_id,
        "task": selected["task"],
        "seed": selected["seed"],
        "checkpointSha256": selected["checkpointSha256"],
        "manifestSha256": gate["manifestSha256"],
        "gateSha256": gate_sha,
        "sourceCommit": gate["sourceCommit"],
    }
    try:
        record["evaluation"] = evaluate(model, data, DENOMINATORS[selected["task"]])
        return publish_private(out, record)
    except OSError as exc:
        # A published score is never recomputed. Only a narrowly identifiable I/O
        # failure after identity checks can use the original run's technical retry.
        if exc.errno in TRANSIENT_ERRNOS and not os.path.lexists(out):
            raise TechnicalScoreError(exc.errno, "temporary unpublished scoring I/O") from exc
        raise
