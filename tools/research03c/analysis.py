"""03-C 冻结统计口径。此入口只读取 validation 和训练证据。"""

from __future__ import annotations

import math
import statistics
from collections import defaultdict

from looplab.research_data import LockedTestError


def numeric_baselines(prompt: str) -> tuple[str, str, int, str]:
    *statements, _ = prompt[:-1].split(";")
    assignments = [tuple(statement.split("=")) for statement in statements]
    numeric = [(i, name, value) for i, (name, value) in enumerate(assignments) if value.isdigit()]
    referenced = {value for _, value in assignments if value.isalpha()}
    roots = [row for row in numeric if row[1] in referenced]
    distractors = [row for row in numeric if row[1] not in referenced]
    if len(roots) != 1 or len(distractors) != 1:
        raise ValueError("Vartrack baseline requires one referenced numeric assignment and one numeric distractor")
    first = numeric[0][2]
    _, _, answer = roots[0]
    position, _, distractor = distractors[0]
    return first, answer, position, distractor


def vartrack_baselines(data, split: str = "validation") -> dict:
    if split != "validation" or data.manifest["task"] != "vartrack":
        raise LockedTestError("pre-release Vartrack baselines require validation only")
    groups = defaultdict(lambda: {"n": 0, "firstNumeric": 0, "referencedRoot": 0})
    for row in data.samples("validation"):
        first, root, position, value = numeric_baselines(row.prompt)
        same_value = value == row.answer
        for key in (
            ("all",),
            ("hop", row.level),
            ("distractorPositionZeroBased", position),
            ("distractorMatchesAnswer", same_value),
            ("joint", row.level, position, same_value),
        ):
            group = groups[key]
            group["n"] += 1
            group["firstNumeric"] += int(first == row.answer)
            group["referencedRoot"] += int(root == row.answer)
    return {
        "split": "validation",
        "claimScope": "specific synthetic length extrapolation; no standalone evidence of multihop reasoning",
        "groups": [{"key": key, **group} for key, group in sorted(groups.items())],
    }


def describe(values: list[float]) -> dict:
    n = len(values)
    sd = statistics.stdev(values) if n >= 2 else None
    return {
        "n": n,
        "mean": statistics.mean(values) if n else None,
        "sampleSD": sd,
        "sem": sd / math.sqrt(n) if sd is not None else None,
    }


def _fraction(rows: list[dict], levels: tuple[int, ...], *, in_distribution: bool | None = None) -> float | None:
    scores = []
    for level in levels:
        groups = [
            row
            for row in rows
            if row["level"] == level and (in_distribution is None or row["inDistribution"] == in_distribution)
        ]
        denominator = sum(row["sampleCount"] for row in groups)
        if not denominator:
            return None
        scores.append(sum(row["successCount"] for row in groups) / denominator)
    return statistics.mean(scores)


def paired_em(
    by_run: dict[str, list[dict]],
    eligible: set[str],
    pairs: list[tuple[str, str]],
    levels: tuple[int, ...],
    *,
    in_distribution: bool | None = None,
) -> dict:
    differences, missing = [], []
    for d, other in pairs:
        if d not in eligible or other not in eligible:
            missing.append([d, other])
            continue
        left = _fraction(by_run.get(d, []), levels, in_distribution=in_distribution)
        right = _fraction(by_run.get(other, []), levels, in_distribution=in_distribution)
        if left is None or right is None:
            missing.append([d, other])
            continue
        differences.append({"left": d, "right": other, "difference": left - right})
    return {
        "pairs": differences,
        "missingPairs": missing,
        **describe([row["difference"] for row in differences]),
    }
