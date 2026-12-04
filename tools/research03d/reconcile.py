"""Recompute the public 03-C results and compare the actual product analyzer with the frozen export."""

import argparse
import json
import math
from collections import defaultdict
from fractions import Fraction
from pathlib import Path
from statistics import mean, stdev
from zipfile import ZipFile

from sync_study import INDEX, PUBLIC, inputs


def check_stats(raw, values):
    expected = float(mean(values)) if values else None
    sd = stdev(values) if len(values) >= 2 else None
    sem = sd / math.sqrt(len(values)) if sd is not None else None
    assert raw["n"] == len(values), raw
    for key, value in (("mean", expected), ("sampleSD", sd), ("sem", sem)):
        observed = raw[key]
        assert (
            observed is None
            if value is None
            else math.isclose(observed, value, rel_tol=0, abs_tol=1e-12)
        ), (key, raw, value)


def key(row):
    return row["cohort"], row["leftVariant"], row["rightVariant"], row["measurement"]


def stratum(row):
    return row["cohort"], row["variant"], row["level"], row["difficulty"]


def eligibility(left, right, pair):
    if left["status"] != "completed" or right["status"] != "completed":
        assert not pair["candidateBeforeRelease"]
        return False
    assert left["seed"] == right["seed"] == pair["seed"]
    assert (
        left["data"] == right["data"]
        and left["plan"] == right["plan"]
        and left["task"] == right["task"]
    )
    for field in (
        "device",
        "deviceName",
        "dtype",
        "torchVersion",
        "pythonVersion",
        "platform",
        "threads",
    ):
        assert left["runtime"][field] == right["runtime"][field]
    assert left["matching"]["referenceRunId"] == right["matching"]["referenceRunId"]
    assert left["matching"]["status"] == right["matching"]["status"] == "matched"
    return pair["candidateBeforeRelease"]


def select(run, aggregates, metric):
    if not run["final"]:
        return []
    evaluation = [row for row in run["final"]["evaluation"] if row["split"] == "test"]
    if metric == "multicharacter":
        evaluation = [
            {
                **next(
                    row
                    for row in aggregates[run["id"]]["strata"]
                    if row["key"] == ["multicharacter", True]
                ),
                "level": 1,
            }
        ]
    elif metric == "OOD-equal-hop":
        evaluation = [
            row
            for row in evaluation
            if not row["inDistribution"] and row["level"] in (5, 6, 8)
        ]
        assert [row["sampleCount"] for row in evaluation] == [128] * 3
    elif metric == "ID-equal-hop":
        evaluation = [
            row
            for row in evaluation
            if row["inDistribution"] and row["level"] in (1, 2, 3, 4)
        ]
    elif metric.startswith("hop-"):
        evaluation = [
            row for row in evaluation if row["level"] == int(metric.split("-")[-1])
        ]
    else:
        _, level, difficulty = metric.split("-", 2)
        evaluation = [
            row
            for row in evaluation
            if row["difficulty"] == difficulty and row["level"] == int(level)
        ]
    assert evaluation
    return [
        {
            field: row[field]
            for field in (
                "level",
                "sampleCount",
                "successCount",
                "teacherForcedSuccessCount",
            )
        }
        for row in evaluation
    ]


def fraction(rows):
    return mean(Fraction(row["successCount"], row["sampleCount"]) for row in rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("web_computation", type=Path)
    args = parser.parse_args()
    assets = inputs(args.archive)
    index = json.loads(assets[INDEX])
    with ZipFile(args.archive) as z:
        frozen = json.loads(z.read("results/analysis.json"))
        aggregates = json.loads(z.read("results/run-aggregates.json"))
        baselines = json.loads(z.read("results/baselines.json"))
    web = json.loads(args.web_computation.read_bytes())
    contrasts = {key(row): row for row in web["contrasts"]}
    strata = {stratum(row): row for row in web["strata"]}
    run_by_id, grouped, reused = {}, defaultdict(list), []
    for shard in index["shards"]:
        bundle = json.loads(assets[PUBLIC / shard["file"]])
        for run in bundle["runs"]:
            run_id = run["id"]
            if run_id in run_by_id:
                assert run_by_id[run_id] == run
                reused.append(run_id)
                continue
            run_by_id[run_id] = run
            if run["status"] != "completed":
                assert run_id == "parens-data-A_dense-s2" and run["final"] is None
                assert run["budget"]["totals"]["optimizerUpdates"] == 150
                assert run_id not in aggregates
                continue
            expected = aggregates[run_id]
            test_rows = [r for r in run["final"]["evaluation"] if r["split"] == "test"]
            assert test_rows == expected["groups"]
            for field in ("sampleCount", "successCount", "teacherForcedSuccessCount"):
                assert sum(r[field] for r in test_rows) == expected[field]
            assert run["final"]["validation"] == expected["validationNll"]
            for row in test_rows:
                group = (
                    expected["cohort"],
                    run["variant"],
                    row["level"],
                    row["difficulty"],
                )
                grouped[group].append(
                    {
                        "runId": run_id,
                        "seed": run["seed"],
                        "sampleCount": row["sampleCount"],
                        "successCount": row["successCount"],
                    }
                )
    assert (
        sorted(reused) == sorted(index["reusedReferenceIds"]) and len(run_by_id) == 90
    )
    assert sum(r["sampleCount"] for r in aggregates.values()) == 79_616
    for task, rule in (("vartrack", "referencedRoot"), ("parens", "countOnly")):
        total_row = next(row for row in baselines[task] if row["key"] == ["all"])
        assert (total_row[rule], total_row["sampleCount"]) == (
            (896, 896) if task == "vartrack" else (768, 1024)
        )
    assert (
        next(row for row in baselines["vartrack"] if row["key"] == ["all"])[
            "firstNumeric"
        ]
        == 743
    )
    assert assets[PUBLIC / "baselines.json"] == ZipFile(args.archive).read(
        "results/baselines.json"
    )

    pair_set = {(row["left"], row["right"]): row for row in frozen["predeclaredPairs"]}
    eligible = {
        pair: eligibility(run_by_id[pair[0]], run_by_id[pair[1]], row)
        for pair, row in pair_set.items()
    }
    for keys, expected in ((key(row), row) for row in frozen["contrasts"]):
        product = contrasts.pop(keys)
        values = []
        for original, display in zip(expected["pairs"], product["pairs"], strict=True):
            left, right = original["left"], original["right"]
            assert (left, right, original["seed"]) == (
                display["left"],
                display["right"],
                display["seed"],
            )
            lcounts = select(run_by_id[left], aggregates, expected["measurement"])
            rcounts = select(run_by_id[right], aggregates, expected["measurement"])
            assert lcounts == original["leftCounts"] == display["leftCounts"]
            assert rcounts == original["rightCounts"] == display["rightCounts"]
            assert original["exclusionReasons"] == display["exclusionReasons"]
            dimension = (
                "flops"
                if keys[0].endswith("-flops")
                else "params"
                if keys[0].endswith("-params")
                else "data"
            )
            field = {
                "data": "processedPositions",
                "params": "parameters",
                "flops": "denseFlops",
            }
            for side in ("leftMatching", "rightMatching"):
                raw, shown = original[side], display[side]
                assert raw["reference"] == shown["referenceRunId"]
                if raw["status"] == "incomplete":
                    assert shown["status"] == "unmeasured"
                    continue
                assert raw["status"] == shown["status"]
                if shown["actualRelativeError"] is not None:
                    for kind, value in raw["otherActualRelativeErrors"].items():
                        assert math.isclose(
                            value,
                            shown["actualRelativeError"][field[kind]],
                            abs_tol=1e-12,
                        )
                if (
                    shown["plannedRelativeError"] is not None
                    and raw["plannedTargetMatchError"] is not None
                ):
                    assert math.isclose(
                        raw["plannedTargetMatchError"],
                        shown["plannedRelativeError"][field[dimension]],
                        abs_tol=1e-12,
                    )
            if eligible[left, right]:
                assert [r["sampleCount"] for r in lcounts] == [
                    r["sampleCount"] for r in rcounts
                ]
                delta = fraction(lcounts) - fraction(rcounts)
                values.append(delta)
                for observed in (original["difference"], display["difference"]):
                    assert math.isclose(
                        observed, float(delta), rel_tol=0, abs_tol=1e-12
                    )
            else:
                assert original["difference"] is None and display["difference"] is None
        check_stats(expected, values)
        check_stats(product, values)
    assert not contrasts
    primary = [row for row in web["contrasts"] if row["primary"]]
    assert len(primary) == 1
    assert (
        primary[0]["n"] == 5
        and primary[0]["mean"] < 0
        and frozen["primary"]["direction"] == "not-supported"
    )
    assert math.isclose(
        primary[0]["mean"], float(Fraction(-13, 960)), rel_tol=0, abs_tol=1e-12
    )

    for original in frozen["acrossSeedStrata"]:
        group = stratum(original)
        web_row = strata.pop(group)
        sorted_seeds = sorted(grouped.pop(group), key=lambda row: row["seed"])
        assert sorted_seeds == original["seeds"] == web_row["seeds"]
        values = [Fraction(r["successCount"], r["sampleCount"]) for r in sorted_seeds]
        check_stats(original, values)
        check_stats(web_row, values)
    assert not grouped and not strata
    print(
        json.dumps(
            {
                "uniqueRuns": len(run_by_id),
                "reusedReferenceIds": sorted(reused),
                "traceCount": 79616,
                "pairRoles": {
                    role: [
                        sum(
                            eligible[pair]
                            for pair, row in pair_set.items()
                            if row["role"] == role
                        ),
                        sum(row["role"] == role for row in pair_set.values()),
                    ]
                    for role in sorted({p["role"] for p in pair_set.values()})
                },
                "contrastTables": len(frozen["contrasts"]),
                "acrossSeedStrata": len(frozen["acrossSeedStrata"]),
                "primaryMeanExact": "-13/960",
                "primary": {k: primary[0][k] for k in ("mean", "sampleSD", "sem", "n")},
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
