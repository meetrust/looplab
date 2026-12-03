"""Frozen 03-C contrasts and aggregate diagnostics for an authorized release or labelled fixture."""

import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

SCIENCE = Path(__file__).resolve().parents[1] / "research03c"
sys.path.insert(0, str(SCIENCE))
from analysis import describe, numeric_baselines, paired_em  # noqa: E402

EXPECTED_ANALYSIS = "a267633ea59c9f07f7170842312ac48fad2222faeca59d5e27355fe765fdc90f"
GROUP_FIELDS = {
    "split",
    "level",
    "difficulty",
    "inDistribution",
    "sampleCount",
    "successCount",
    "teacherForcedSuccessCount",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def digest(data):
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(raw.encode()).hexdigest()


def counts(groups):
    return {k: sum(g[k] for g in groups) for k in ("successCount", "sampleCount", "teacherForcedSuccessCount")}


def summarize_traces(task, evaluation, expected_groups):
    """Emit bounded aggregate counts; raw samples always stay in the caller's private context."""
    traces = evaluation["traces"]
    groups = evaluation["groups"]
    require(evaluation["protocol"] == "prompt-only-greedy-v2" and evaluation["maxNewTokens"] == 8, "metric")
    require(all(set(g) == GROUP_FIELDS and g["split"] == "test" for g in groups), "group schema")
    denominators = {(g["level"], g["difficulty"], g["inDistribution"]): g["sampleCount"] for g in groups}
    require(len(groups) == len(denominators) and denominators == expected_groups, "frozen stratum denominators")
    rows = defaultdict(lambda: [0, 0, 0])
    strata = defaultdict(lambda: [0, 0, 0])
    baseline = defaultdict(lambda: Counter())
    stops = Counter()
    seen = set()
    for t in traces:
        require(t["promptId"] not in seen, "duplicate trace")
        seen.add(t["promptId"])
        k = t["level"], t["difficulty"], t["inDistribution"]
        reason = t["stopReason"]
        require(
            reason
            in (
                "correct_eos",
                "wrong_answer",
                "illegal_token",
                "context_overflow",
                "early_eos",
                "extra_output",
                "missing_eos",
            ),
            "unrecognized frozen stop reason",
        )
        require(
            isinstance(t["exactMatch"], bool)
            and (reason == "correct_eos") == t["exactMatch"]
            and isinstance(t["teacherForcedExactMatch"], bool),
            "strict trace flags",
        )
        generated, answer = t["generatedIds"], t["answerIds"]
        eos, valid = evaluation["eosId"], evaluation["validOutputIds"]
        require(
            answer
            and eos not in answer
            and all(i in valid for i in answer)
            and len(generated) <= 8
            and eos not in generated[:-1]
            and all(i in valid for i in generated[:-1]),
            "token bounds",
        )
        if generated and generated[-1] not in valid:
            observed = "illegal_token"
        elif generated and generated[-1] == eos:
            emitted = generated[:-1]
            if emitted == answer:
                observed = "correct_eos"
            elif len(emitted) < len(answer):
                observed = "early_eos"
            elif len(emitted) > len(answer):
                observed = "extra_output"
            else:
                observed = "wrong_answer"
        elif len(generated) == 8:
            observed = "missing_eos"
        else:
            require(len(t["promptIds"]) + len(generated) > 48, "unexpected generation termination")
            observed = "context_overflow"
        require(observed == reason, "strict EOS and generated-token verification")
        stops[reason] += 1
        exact, teacher = int(t["exactMatch"]), int(t["teacherForcedExactMatch"])
        rows[k][0] += 1
        rows[k][1] += exact
        rows[k][2] += teacher
        dimensions = []
        rules = {}
        if task == "vartrack":
            first, root, position, distract = numeric_baselines(t["prompt"])
            same = distract == t["answer"]
            dimensions = [
                ("hop", t["level"]),
                ("distractorPositionZeroBased", position),
                ("distractorMatchesAnswer", same),
                ("joint", t["level"], position, same),
            ]
            rules = {"firstNumeric": first == t["answer"], "referencedRoot": root == t["answer"]}
        elif task == "parens":
            guess = "Y" if t["prompt"].count("(") == t["prompt"].count(")") else "N"
            require(t["answer"] in ("Y", "N"), "parentheses answer encoding")
            rules = {"countOnly": guess == t["answer"]}
            dimensions = [
                ("length", t["level"]),
                ("difficulty", t["difficulty"]),
                ("joint", t["level"], t["difficulty"]),
            ]
        elif task == "add":
            dimensions = [
                ("answerCharacters", len(t["answer"])),
                ("multicharacter", len(t["answer"]) > 1),
                ("digitCarry", t["level"], t["difficulty"]),
            ]
        for dim in [("all",), *dimensions]:
            v = strata[dim]
            v[0] += 1
            v[1] += exact
            v[2] += teacher
            if rules:
                baseline[dim]["sampleCount"] += 1
                for rule, ok in rules.items():
                    baseline[dim][rule] += int(ok)
    for g in groups:
        require(
            rows[(g["level"], g["difficulty"], g["inDistribution"])]
            == [g["sampleCount"], g["successCount"], g["teacherForcedSuccessCount"]],
            "trace/group counts",
        )
    totals = counts(groups)
    require(
        sum(stops.values()) == len(traces) == evaluation["sampleCount"]
        and all(totals[k] == evaluation[k] for k in totals),
        "test totals",
    )
    return {
        "groups": groups,
        **totals,
        "stopReasons": dict(stops),
        "strata": [
            {"key": list(k), "sampleCount": v[0], "successCount": v[1], "teacherForcedSuccessCount": v[2]}
            for k, v in sorted(strata.items())
        ],
        "baseline": [{"key": list(k), **v} for k, v in sorted(baseline.items())],
    }


def analyze(manifest, pending, scores):
    require(sha(SCIENCE / "analysis.py") == EXPECTED_ANALYSIS, "frozen statistics changed")
    by_run = {rid: score["groups"] for rid, score in scores.items()}
    plan = manifest["analysisPlan"]["primary"]
    require(plan["levels"] == [5, 6, 8] and plan["minimumValidPairsForDirectionalConclusion"] == 3, "primary contract")
    registered = pending["prespecifiedPairCandidates"]
    eligible = set(scores)
    primary = [p for p in registered if p["role"] == "primary"]
    require(len(primary) == 5, "primary grid")
    eligible_pairs = {(p["left"], p["right"]) for p in registered if p["candidateBeforeRelease"]}
    metrics = {}
    primary_rows = []
    for p in registered:
        l, r = p["left"], p["right"]
        ok = (l, r) in eligible_pairs and l in eligible and r in eligible
        cohort = p["cohort"]
        prefix = (cohort, l.rsplit("-s", 1)[0].split("-")[-1], r.rsplit("-s", 1)[0].split("-")[-1])
        sides = [by_run.get(x, []) for x in (l, r)]
        groups = sides[0] or sides[1]
        measures = []
        if cohort.startswith("vartrack"):
            for name, levels, dist in (("OOD-equal-hop", (5, 6, 8), False), ("ID-equal-hop", (1, 2, 3, 4), True)):
                measures.append((name, levels, dist, sides))
            for g in groups:
                measures.append((f"hop-{g['level']}", (g["level"],), g["inDistribution"], sides))
        else:
            for g in groups:
                group = [[s for s in side if s["difficulty"] == g["difficulty"]] for side in sides]
                measures.append((f"level-{g['level']}-{g['difficulty']}", (g["level"],), g["inDistribution"], group))
            if cohort == "add-data":
                selected = []
                for x in (l, r):
                    rows = [s for s in scores.get(x, {}).get("strata", []) if s["key"] == ["multicharacter", True]]
                    selected.append([{**s, "level": 1, "inDistribution": True} for s in rows])
                measures.append(("multicharacter", (1,), None, selected))
        for name, levels, dist, selected in measures:
            is_primary = p["role"] == "primary" and name == "OOD-equal-hop"
            if is_primary:
                for side in selected:
                    require(
                        all(
                            sum(g["sampleCount"] for g in side if g["level"] == n and not g["inDistribution"]) == 128
                            for n in levels
                        )
                        or not side,
                        "primary hop denominator",
                    )
            outcome = paired_em(
                {l: selected[0], r: selected[1]}, {l, r} if ok else set(), [(l, r)], levels, in_distribution=dist
            )
            numerator_rows = [
                [
                    {"level": g["level"], **counts([g])}
                    for g in rows
                    if g["level"] in levels and (dist is None or g["inDistribution"] == dist)
                ]
                for rows in selected
            ]
            info = {
                "left": l,
                "right": r,
                "seed": p["seed"],
                "leftCounts": numerator_rows[0],
                "rightCounts": numerator_rows[1],
                "difference": outcome["mean"],
                "exclusionReasons": p["missingOrIneligibleReasons"] if not ok else [],
                "leftMatching": pending["runs"][l]["matching"],
                "rightMatching": pending["runs"][r]["matching"],
            }
            key = (*prefix, name)
            metrics.setdefault(key, []).append(info)
            if is_primary:
                primary_rows.append(info)

    def distribution(rs):
        return describe([r["difference"] for r in rs if r["difference"] is not None])

    prim = distribution(primary_rows)
    direction = "indeterminate" if prim["n"] < 3 else ("supported" if prim["mean"] > 0 else "not-supported")
    return {
        "primary": {**prim, "direction": direction, "pairs": primary_rows, "plannedPairs": 5},
        "contrasts": [
            {
                "cohort": k[0],
                "leftVariant": k[1],
                "rightVariant": k[2],
                "measurement": k[3],
                "pairs": rows,
                **distribution(rows),
            }
            for k, rows in metrics.items()
        ],
        "predeclaredPairs": registered,
    }
