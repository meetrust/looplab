"""只读训练交验统计，核对实际预算并冻结 test-release-pending 清单。"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from pathlib import Path

from analysis import describe, paired_em
from execute import VALIDATED
from looplab.experiment_plan import _attempts, _manifest, _state, read_json
from looplab.research_data import ResearchData
from looplab.runner import _sha256
from looplab.task_protocol import fingerprint
from looplab.train import summarize_budget
from resources import FORMAL, allocated_size, charged, write_json


def summarize(workspace: Path, expected: str) -> dict:
    experiment = workspace / "experiment"
    manifest = _manifest(experiment, expected)
    ledger = read_json(workspace / "ledger" / "resources.json")
    if ledger["binding"] != expected or any(entry["state"] == "active" for entry in ledger["invocations"]):
        raise ValueError("matrix must be quiescent and its budget ledger must match the manifest")
    cohort_specs = {row["id"]: row for row in manifest["cohorts"]}
    datasets = {
        task: ResearchData(workspace / "data", task, digest)
        for task, digest in manifest["dataManifestFileSha256"].items()
    }
    by_run = {}
    groups_by_run = {}
    flows = defaultdict(dict)
    for run_id in manifest["runOrder"]:
        spec = manifest["runs"][run_id]
        cohort, variant, seed = spec["cohort"], spec["variant"], spec["seed"]
        task = cohort_specs[cohort]["task"]
        rows = []
        completed = []
        for attempt in _attempts(experiment, run_id):
            progress = _state(attempt)
            summary = {
                "attempt": attempt.name,
                "status": progress["status"],
                "reason": progress.get("reason"),
                "committedUpdates": progress["committedUpdates"],
                "checkpoint": progress["checkpoint"],
                "technicalRetryReason": progress.get("technicalRetryReason"),
            }
            if progress["segments"]:
                summary["actualBudget"] = progress["segments"][-1]["cumulativeBudget"]
            if progress["checkpoint"]:
                pointer = progress["checkpoint"]
                path = attempt / pointer["file"]
                if _sha256(path) != pointer["sha256"]:
                    summary.update(status="failed", reason="last checkpoint SHA-256 differs")
            rows.append(summary)
            if summary["status"] == VALIDATED:
                completed.append((attempt, summary))
        result = {
            "task": task,
            "cohort": cohort,
            "variant": variant,
            "seed": seed,
            "status": rows[-1]["status"] if rows else "pending",
            "attempts": rows,
            "activeWallSec": charged(ledger, run_id),
            "planned": spec["planned"],
        }
        by_run[run_id] = result
        if not completed:
            continue
        attempt, first = completed[0]
        history = read_json(attempt / "history.json")
        validation = read_json(attempt / "validation.json")
        budget = summarize_budget(history["budget_steps"], history["budget_train_duration_sec"])
        actual = budget["totals"]
        assert budget == first["actualBudget"]
        assert history["step"] == list(range(1, 301)) and len(history["sample_ids"]) == len(history["batch_ids"]) == 300
        assert [i for i, loss in enumerate(history["val_loss"], 1) if loss is not None] == list(range(50, 301, 50))
        allowed_ids = {row.prompt_id for row in datasets[task].samples("train")}
        assert all(
            len(set(samples)) == 32 and set(samples) <= allowed_ids and fingerprint(samples) == batch
            for samples, batch in zip(history["sample_ids"], history["batch_ids"], strict=True)
        )
        expected_ids = [row.prompt_id for row in datasets[task].samples("validation")]
        assert [row["promptId"] for row in validation["evaluation"]["traces"]] == expected_ids
        groups = validation["evaluation"]["groups"]
        assert all(row["split"] == "validation" for row in groups)
        assert sum(row["sampleCount"] for row in groups) == len(expected_ids)
        actual_parameters = _state(attempt)["segments"][-1]["parameters"]
        flows[(task, seed)][run_id] = fingerprint([history["batch_ids"], history["sample_ids"]])
        groups_by_run[run_id] = groups
        result.update(
            status=VALIDATED,
            acceptedAttempt=attempt.name,
            checkpointSha256=first["checkpoint"]["sha256"],
            actualParameters=actual_parameters,
            actualBudget=budget,
            validationGroups=groups,
            validationNll=validation["finalValidation"],
            plannedActualEqual=actual_parameters == spec["planned"]["parameters"]
            and all(actual[key] == count for key, count in spec["planned"].items() if key != "parameters"),
        )

    for run_id, row in by_run.items():
        spec = manifest["runs"][run_id]
        reference_id = spec["sameSeedDReferenceId"]
        reference = by_run[reference_id]
        if row["status"] != VALIDATED or reference["status"] != VALIDATED:
            row["matching"] = {"status": "incomplete", "reference": reference_id}
            continue
        key = (row["task"], row["seed"])
        aligned = flows[key][run_id] == flows[key][reference_id] and len(set(flows[key].values())) == 1
        counts, ref = row["actualBudget"]["totals"], reference["actualBudget"]["totals"]
        positions = ("optimizerUpdates", "examples", "processedPositions", "nonPadPositions", "supervisedPositions")
        error = {
            "data": (counts["processedPositions"] - ref["processedPositions"]) / ref["processedPositions"],
            "params": (row["actualParameters"] - reference["actualParameters"]) / reference["actualParameters"],
            "flops": (counts["trainDenseMatmulEstimate"] - ref["trainDenseMatmulEstimate"])
            / ref["trainDenseMatmulEstimate"],
        }
        mode = cohort_specs[row["cohort"]]["mode"]
        aligned = aligned and all(counts[measure] == ref[measure] for measure in positions)
        row["matching"] = {
            "status": "matched" if aligned and abs(error[mode]) <= 0.01 else "unmatched",
            "reference": reference_id,
            "orderedDataFlowEqual": aligned,
            "otherActualRelativeErrors": error,
            "targetActualRelativeError": error[mode],
            "plannedTargetMatchError": spec["plannedTargetMatchError"],
        }

    eligible = {
        run_id
        for run_id, row in by_run.items()
        if row["status"] == VALIDATED and row["matching"]["status"] == "matched" and row["plannedActualEqual"]
    }
    primary = manifest["analysisPlan"]["primary"]
    left, right = primary["variantOrderForDifference"]
    pairs = [(f"{primary['cohort']}-{left}-s{seed}", f"{primary['cohort']}-{right}-s{seed}") for seed in range(5)]
    # 同一分层方式仅用于 validation 诊断，主假设留待正式 test 解锁。
    diagnostic = {
        "split": "validation",
        "primaryContrastAnalog": paired_em(
            groups_by_run, eligible, pairs, tuple(primary["levels"]), in_distribution=False
        ),
        "groupDescriptives": {},
    }
    cohorts = defaultdict(list)
    for row in by_run.values():
        if row["status"] == VALIDATED:
            cohorts[(row["cohort"], row["variant"])].append(row)
    for (cohort, variant), rows in cohorts.items():
        diagnostic["groupDescriptives"][f"{cohort}/{variant}"] = {
            "validationNll": describe([row["validationNll"]["loss"] for row in rows]),
            "sampleExactMatch": describe(
                [
                    sum(group["successCount"] for group in row["validationGroups"])
                    / sum(group["sampleCount"] for group in row["validationGroups"])
                    for row in rows
                ]
            ),
        }
    statuses = dict(Counter(row["status"] for row in by_run.values()))
    terminal = all(status in {VALIDATED, "failed", "blocked"} for status in statuses)
    resource_bytes = allocated_size(workspace.parent)
    return {
        "format": "looplab-test-release-pending-v1",
        "testRelease": "pending" if terminal else "blocked-incomplete-matrix",
        "matrixTerminal": terminal,
        "manifestSha256": expected,
        "officialTestEvaluation": "locked",
        "statusCounts": statuses,
        "runs": by_run,
        "runOrder": manifest["runOrder"],
        "checkpointEligibleRuns": [run_id for run_id in manifest["runOrder"] if run_id in eligible],
        "primaryPairCandidates": [
            {"left": a, "right": b, "eligible": a in eligible and b in eligible} for a, b in pairs
        ],
        "analysisPlan": manifest["analysisPlan"],
        "analysisCodeSha256": manifest["source"]["executionFiles"]["tools/research03c/analysis.py"],
        "analysisProtocolNoteSha256": manifest["analysisNoteSha256"],
        "validationOnlyDiagnostics": diagnostic,
        "committedTest": {
            task: {
                **data.manifest["splits"]["test"],
                "strata": [
                    {key: cell[key] for key in ("level", "difficulty", "ood", "test")}
                    for cell in data.manifest["cells"]
                    if cell["test"]
                ],
            }
            for task, data in datasets.items()
        },
        "resourceBudget": {
            "chargedActiveWallSec": charged(ledger),
            "activeWallSecRemaining": max(0, FORMAL.wall - charged(ledger)),
            "peakResearchBytesDuringMatrix": max(
                (row.get("peakResearchBytes", 0) for row in ledger["invocations"]), default=0
            ),
            "currentResearchBytes": resource_bytes,
            "remainingResearchBytes": max(0, FORMAL.disk - resource_bytes),
            "maxSampledRssBytes": max((row.get("peakSampledRssBytes", 0) for row in ledger["invocations"]), default=0),
        },
        "actualTotalsValidatedRuns": dict(
            Counter(
                {
                    key: sum(
                        row["actualBudget"]["totals"][key] for row in by_run.values() if row["status"] == VALIDATED
                    )
                    for key in next(
                        (row["actualBudget"]["totals"] for row in by_run.values() if row["status"] == VALIDATED), {}
                    )
                }
            )
        ),
        "actualCommittedUpdatesAllAttempts": sum(
            attempt["committedUpdates"] for row in by_run.values() for attempt in row["attempts"]
        ),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("manifest_sha256")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    write_json(args.output, summarize(args.workspace, args.manifest_sha256))


if __name__ == "__main__":
    main()
