"""Write public aggregate statistics and dual-validated V2 shards after released scoring."""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path
from types import SimpleNamespace

from looplab.checkpoint import read_checkpoint
from looplab.config import ModelConfig, count_parameters, executed_params_per_token
from looplab.exchange import export_bundle, fill_matching, load_bundle, model_config_record, scale_for
from looplab.runner import _run_plan
from looplab.train import TrainConfig, summarize_budget
from release_statistics import analyze, describe, digest, read, require, sha, summarize_traces

REPO = Path(__file__).resolve().parents[2]
ROOT = Path("/private/tmp/looplab-phase03c-training")
RELEASE = ROOT / "release"
PENDING = Path("/Users/xuhan/looplab/python/runs/phase-03c-supplement/test-release-pending.json")
PENDING_SHA = "b5e85592c4c2e4710e4c9d4ef6e4191a4635c52b9ee8b95fabacf32ed3f4216b"
MANIFEST_SHA = "9593a200f5953a04c571a9b2296e7b82b8ba8ac54318ede1115b776e563c87b5"
INCOMPLETE = "parens-data-A_dense-s2"


def write(path, obj):
    with path.open("x", encoding="utf-8") as file:
        json.dump(obj, file, allow_nan=False, ensure_ascii=False, sort_keys=True, indent=2)
        file.write("\n")


def build_run(study, run_id, spec, cohort, identity, score, trace_hash, fixture):
    path = study / "experiment/runs" / run_id / "attempt-0001"
    pr = read(path / "progress.json")
    complete = score is not None
    cp = pr["checkpoint"]
    fp = path / cp["file"]
    require(sha(fp) == cp["sha256"] == identity["attempts"][0]["checkpoint"]["sha256"], "checkpoint identity")
    if complete:
        require(pr["status"] == "validation-complete" and pr["committedUpdates"] == 300, "endpoint")
        hist = read(path / "history.json")
        val = read(path / "validation.json")
        require(
            val["evaluation"]["split"] == "validation"
            and val["evaluation"]["splitFingerprint"] == cohort["data"]["validationFingerprint"],
            "validation identity",
        )
        final = {
            "validation": val["finalValidation"],
            "evaluation": val["evaluation"]["groups"] + score["groups"],
            "traceFingerprint": trace_hash,
        }
        reason = None
    else:
        require(run_id == INCOMPLETE and pr["status"] == "paused" and pr["committedUpdates"] == 150, "missing endpoint")
        hist = read_checkpoint(fp)["history"]
        val = {"gates": None, "routing": None}
        final = None
        reason = (
            "Resource limit termination. Frozen 240-second ledger, attempt-0001 paused at step 150; step 300 missing."
        )
    c = ModelConfig(**spec["config"])
    train = TrainConfig(**spec["training"])
    budget = summarize_budget(hist["budget_steps"], hist["budget_train_duration_sec"])
    require(budget == pr["segments"][-1]["cumulativeBudget"], "real cumulative training budget")
    raw_runtime = pr["runtime"]
    runtime = {
        "command": pr["invocations"][0]["command"],
        "device": raw_runtime["device"],
        "deviceName": raw_runtime["deviceName"],
        "dtype": "float32",
        "torchVersion": raw_runtime["torch"],
        "pythonVersion": raw_runtime["python"],
        "platform": raw_runtime["platform"],
        "threads": raw_runtime["threads"],
        "trainDurationScope": "batch preparation/transfer, training forward/backward/update and training metrics",
        "runWallScope": "sum of successful train() segments including "
        "validation and checkpoint; excludes prompt scoring and reservations",
        "trainDurationSec": budget["trainDurationSec"],
        "runWallSec": sum(s["trainWallSec"] for s in pr["segments"]),
        "processedPositionsPerSec": budget["processedPositionsPerSec"],
        "supervisedPositionsPerSec": budget["supervisedPositionsPerSec"],
    }
    curves = [
        {
            "step": n,
            "lmLoss": lm,
            "auxLoss": aux if aux is not None else 0.0,
            "objective": obj,
            "gradNorm": grad,
            "lr": lr,
            "valLoss": loss,
        }
        for n, lm, aux, obj, grad, lr, loss in zip(
            *(hist[k] for k in ("step", "train_loss", "aux_loss", "objective", "grad_norm", "lr", "val_loss")),
            strict=True,
        )
    ]
    return {
        "id": run_id,
        "variant": spec["variant"],
        "seed": spec["seed"],
        "task": cohort["task"],
        "scale": scale_for(c, c.context),
        "status": "completed" if complete else "failed",
        "reason": reason,
        "config": model_config_record(c),
        "plan": _run_plan(c, train),
        "data": cohort["data"],
        "runtime": runtime,
        "params": {"total": count_parameters(c), "executedPerToken": executed_params_per_token(c)},
        "budget": {
            "steps": [
                {**s, "batchFingerprint": h} for s, h in zip(hist["budget_steps"], hist["batch_ids"], strict=True)
            ],
            "totals": budget["totals"],
        },
        "matching": None,
        "curve": curves,
        "final": final,
        "routing": val["routing"],
        "gates": val["gates"],
        "notes": (
            "Technical validation-derived fixture."
            if fixture
            else "Checkpoint, registered source and full score artifact identities in the aggregate index."
        ),
    }


def fixture_score(study, run_id, cohort):
    """Validation-only wire fixture. Its files and JSON bundles are explicitly synthetic."""
    ep = study / "experiment/runs" / run_id / "attempt-0001/validation.json"
    ev = read(ep)["evaluation"]
    ev["split"] = "test"
    ev["splitFingerprint"] = cohort["data"]["testFingerprint"]
    for row in ev["groups"]:
        row["split"] = "test"
    return ev


def node_validate(path, script):
    from resources import _rss

    cmd = [
        "/Users/xuhan/.nvm/versions/node/v24.4.1/bin/node",
        "--max-old-space-size=512",
        "--experimental-strip-types",
        str(script),
        str(path),
    ]
    me = SimpleNamespace(pid=os.getpid(), poll=lambda: None)
    peak_child = peak_total = samples = 0
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as child:
        try:
            while True:
                rss = _rss(child)
                peak_child = max(peak_child, rss)
                peak_total = max(peak_total, rss + _rss(me))
                samples += 1
                require(peak_total < 4 * 1024**3, "combined Python and Node RSS limit")
                try:
                    stdout, stderr = child.communicate(timeout=0.10)
                except subprocess.TimeoutExpired:
                    continue
                require(child.returncode == 0, "TypeScript validation failed: " + stderr[:512])
                break
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
    require(peak_child > 0, "Node RSS unobserved")
    return json.loads(stdout), {
        "nodePeakSampledRssBytes": peak_child,
        "combinedPeakSampledRssBytes": peak_total,
        "sampleCount": samples,
        "pollIntervalSeconds": 0.1,
        "nodeOldSpaceLimitMiB": 512,
        "command": [*cmd[:3], "packages/core/scripts/validate-experiment-v2.ts", path.name],
    }


def write_shards(directory, m, records, fixture, source, timestamp, node_script):
    cohorts = {c["id"]: c for c in m["cohorts"]}
    results = []
    fingerprints = {}
    uses = []
    directory.mkdir()
    for shard in m["v2BundleLayout"]["shards"]:
        cohort_id = shard["id"].rsplit("-", 2)[0]
        cohort = cohorts[cohort_id]
        ids = [f"{cohort_id}-{variant}-s{seed}" for seed in shard["seeds"] for variant in shard["variants"]]
        bundle = {
            "schemaVersion": 2,
            "bundleId": shard["id"],
            "experimentId": m["experimentId"],
            "createdAt": timestamp,
            "generator": "LoopLab PHASE 03-C " + ("technical fixture" if fixture else "release"),
            "synthetic": fixture,
            "source": {"commit": source, "dirty": False},
            "versions": cohort["versions"],
            "comparison": {
                "mode": shard["mode"],
                "status": "partial",
                "variants": shard["variants"],
                "seeds": shard["seeds"],
                "threshold": m["v2BundleLayout"]["threshold"],
            },
            "runs": [dict(records[r]) for r in ids],
        }
        fill_matching(bundle)
        for run in bundle["runs"]:
            key, fp = run["id"], digest(run)
            require(fingerprints.setdefault(key, fp) == fp, "mechanism D reference differs across shards")
        loc = directory / (shard["id"] + ".json")
        export_bundle(loc, bundle)
        restored = load_bundle(loc)
        require(restored["comparison"] == bundle["comparison"], "Python wire check")
        ts_result, ts_runtime = node_validate(loc, node_script)
        require(
            ts_result["comparison"] == bundle["comparison"]["status"]
            and ts_result["runs"] == [{"id": r["id"], "status": r["status"]} for r in bundle["runs"]],
            "TypeScript wire check",
        )
        results.append(
            {
                "file": loc.name,
                "sha256": sha(loc),
                "bytes": loc.stat().st_size,
                "mode": shard["mode"],
                "runIds": ids,
                "comparison": bundle["comparison"],
                "typescript": ts_result,
                "typescriptRuntime": ts_runtime,
                "pythonReimport": True,
            }
        )
        uses.extend(ids)
    require(len(uses) == 93 and len(set(uses)) == len(fingerprints) == 90, "frozen shard membership")
    return {
        "shards": results,
        "logicalRunFingerprints": fingerprints,
        "totalMemberships": len(uses),
        "reusedReferenceIds": sorted(r for r in fingerprints if uses.count(r) > 1),
    }


def collect(study, pending_path, scores_dir, dest, gate_sha, source, *, fixture=False, node_script=None):
    if not fixture:
        from release_gate import verify_gate
        from scheduler import FINALIZE, require_worker

        require_worker(gate_sha, FINALIZE)
        verify_gate(gate_sha)
    require(not dest.exists() and sha(pending_path) == PENDING_SHA, "existing output or wrong eligibility list")
    pending = read(pending_path)
    mp = study / "experiment/manifest.json"
    require(sha(mp) == MANIFEST_SHA, "manifest identity")
    manifest = read(mp)
    cohorts = {c["id"]: c for c in manifest["cohorts"]}
    expected = set(pending["checkpointEligibleRuns"])
    require(len(expected) == 89 and set(manifest["runOrder"]) - expected == {INCOMPLETE}, "approved set")
    if not fixture:
        require(
            {p.name for p in scores_dir.iterdir()} == {r + ".json" for r in expected}, "scores absent or extraneous"
        )
    stage = Path(tempfile.mkdtemp(prefix=".release-results-", dir=dest.parent))
    scores, records, baselines, trace_anchors = {}, {}, {}, {}
    timestamp = dt.datetime.now(dt.UTC).isoformat()
    ordered = {}
    for rid in manifest["runOrder"]:
        spec = manifest["runs"][rid]
        cohort = cohorts[spec["cohort"]]
        task = cohort["task"]
        score = trace_hash = None
        item = pending["adjudicatedRuns"][rid]
        if rid in expected:
            if fixture:
                ev = fixture_score(study, rid, cohort)
                score_sha = digest(ev)
            else:
                f = scores_dir / (rid + ".json")
                require(not f.is_symlink() and f.stat().st_mode & 0o077 == 0, "private score mode")
                obj = read(f)
                require(
                    obj["format"] == "looplab-03c-test-score-v1"
                    and obj["runId"] == rid
                    and obj["task"] == task
                    and obj["seed"] == spec["seed"]
                    and obj["checkpointSha256"] == item["finalCheckpointSha256"]
                    and obj["manifestSha256"] == MANIFEST_SHA
                    and obj["gateSha256"] == gate_sha
                    and obj["sourceCommit"] == source,
                    "score provenance",
                )
                ev = obj["evaluation"]
                score_sha = sha(f)
            require(
                ev["split"] == "test"
                and ev["splitFingerprint"] == cohort["data"]["testFingerprint"]
                and ev["dataFingerprint"] == cohort["data"]["fingerprint"],
                "evaluation identity",
            )
            commitments = {
                (s["level"], s["difficulty"], not s["ood"]): s["test"] for s in pending["committedTest"][task]["strata"]
            }
            score = summarize_traces(task, ev, commitments)
            membership = digest([[t["promptId"], t["level"], t["difficulty"], t["answer"]] for t in ev["traces"]])
            require(ordered.setdefault(task, membership) == membership, "same ordered test members across runs")
            baseline = score.pop("baseline")
            if baseline:
                require(baselines.setdefault(task, baseline) == baseline, "baseline stable across runs")
            scores[rid] = score
            train_val = study / "experiment/runs" / rid / "attempt-0001/validation.json"
            # Reproduce runner._write_json({"splits": traces}) bytes; only the digest is public.
            combined = (
                json.dumps(
                    {"splits": [read(train_val)["evaluation"], ev]},
                    ensure_ascii=False,
                    sort_keys=True,
                    indent=2,
                    allow_nan=False,
                )
                + "\n"
            )
            trace_hash = hashlib.sha256(combined.encode("utf-8")).hexdigest()
            trace_anchors[rid] = {
                "validationArtifactSha256": sha(train_val),
                "testScoreArtifactSha256": score_sha,
                "combinedTraceFingerprint": trace_hash,
                "checkpointSha256": item["finalCheckpointSha256"],
            }
        records[rid] = build_run(study, rid, spec, cohort, item, score, trace_hash, fixture)
    require(sum(s["sampleCount"] for s in scores.values()) == 79616 and len(baselines) == 2, "formal counts")
    shard_index = write_shards(
        stage / "v2",
        manifest,
        records,
        fixture,
        source,
        timestamp,
        node_script or REPO / "packages/core/scripts/validate-experiment-v2.ts",
    )
    stats = analyze(manifest, pending, scores)
    for rid, s in scores.items():
        rec = records[rid]
        s.update(
            validationNll=rec["final"]["validation"],
            routing=rec["routing"],
            gates=rec["gates"],
            gradient=describe([p["gradNorm"] for p in rec["curve"]]),
            runtime=rec["runtime"],
            seed=rec["seed"],
            variant=rec["variant"],
            task=rec["task"],
            cohort=manifest["runs"][rid]["cohort"],
        )
    arm_summaries = {}
    for rid, s in scores.items():
        for g in s["groups"]:
            group_key = (s["cohort"], s["variant"], g["level"], g["difficulty"])
            arm_summaries.setdefault(group_key, []).append(
                {"seed": s["seed"], "runId": rid, "successCount": g["successCount"], "sampleCount": g["sampleCount"]}
            )
    stats["acrossSeedStrata"] = [
        {
            "cohort": k[0],
            "variant": k[1],
            "level": k[2],
            "difficulty": k[3],
            "seeds": rows,
            **describe([r["successCount"] / r["sampleCount"] for r in rows]),
        }
        for k, rows in arm_summaries.items()
    ]
    for name, result in (
        ("analysis.json", stats),
        ("baselines.json", baselines),
        ("run-aggregates.json", scores),
        ("trace-commitments.json", trace_anchors),
        ("v2-shard-index.json", shard_index),
    ):
        write(stage / name, result)
    output = {
        "technicalFixture": fixture,
        "gateSha256": gate_sha,
        "sourceCommit": source,
        "uniqueLogicalRuns": 90,
        "scoredEndpoints": len(scores),
        "testTraces": sum(s["sampleCount"] for s in scores.values()),
        "missingEndpoints": [INCOMPLETE],
        "sha256": {f.relative_to(stage).as_posix(): sha(f) for f in sorted(stage.rglob("*.json"))},
    }
    write(stage / "result-receipt.json", output)
    os.rename(stage, dest)
    return output


def finalize(gate_sha: str) -> dict:
    from release_gate import verify_gate
    from scheduler import FINALIZE, require_worker

    require_worker(gate_sha, FINALIZE)
    verify_gate(gate_sha)
    source = subprocess.check_output(["git", "-C", str(REPO), "rev-parse", "HEAD"], text=True).strip()
    return collect(ROOT / "study", PENDING, RELEASE / "private/scores", RELEASE / "results", gate_sha, source)
