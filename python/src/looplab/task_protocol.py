"""Frozen synthetic split v2: finite ranked domains and independent answer checks."""

from __future__ import annotations

import hashlib
import json
import math
import re
import string
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from functools import cache
from itertools import combinations, pairwise
from unicodedata import normalize

TASK_DATA_PROTOCOL = "task-data-v2"
SPLITS = ("train", "validation", "test")
LEVELS = {
    "parens": ((4, 6, 8, 10, 12), (16, 20, 24)),
    "vartrack": ((1, 2, 3, 4), (5, 6, 8)),
    "add": ((1, 2, 3), (4,)),
}
STRATA = ("positive", "easy-negative", "hard-negative")
Detail = str | int | bool | tuple[int, ...] | tuple[str, ...]


def fingerprint(value: object) -> str:
    """SHA-256 of compact, sorted-key JSON encoded as UTF-8."""
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode()).hexdigest()


def prompt_id(task: str, prompt: str) -> str:
    return fingerprint([task, normalize("NFC", prompt)])


def require_disjoint_splits(ids: dict[str, set[str]]) -> dict[str, int]:
    intersections = {f"{a}/{b}": len(ids[a] & ids[b]) for a, b in combinations(SPLITS, 2)}
    if any(intersections.values()):
        raise ValueError(f"prompt split overlap: {intersections}")
    return intersections


def solve_parens(prompt: str) -> str:
    if re.fullmatch(r"[()]+\?", prompt) is None:
        raise ValueError("invalid parens prompt")
    stack = []
    for token in prompt[:-1]:
        if token == "(":
            stack.append(token)
        elif not stack:
            return "N"
        else:
            stack.pop()
    return "N" if stack else "Y"


def solve_vartrack(prompt: str) -> tuple[str, tuple[str, ...], tuple[tuple[str, str, int], ...]]:
    """Parse in source order; return the answer, origin-to-query chain and unused assignments."""
    if re.fullmatch(r"(?:[a-z]=[a-z0-9];)+[a-z]\?", prompt) is None:
        raise ValueError("invalid vartrack prompt")
    *statements, query = prompt[:-1].split(";")
    sources: dict[str, str] = {}
    for statement in statements:
        lhs, rhs = statement.split("=")
        if lhs in sources or (rhs.isalpha() and rhs not in sources):
            raise ValueError("duplicate or forward vartrack assignment")
        sources[lhs] = rhs
    if query not in sources:
        raise ValueError("unassigned vartrack query")
    chain = [query]
    while sources[chain[-1]].isalpha():
        chain.append(sources[chain[-1]])
    unused = tuple((name, rhs, index) for index, (name, rhs) in enumerate(sources.items()) if name not in chain)
    return sources[chain[-1]], tuple(reversed(chain)), unused


def solve_add(prompt: str) -> str:
    if re.fullmatch(r"(?:0|[1-9][0-9]*)\+(?:0|[1-9][0-9]*)=", prompt) is None:
        raise ValueError("invalid add prompt")
    left, right = prompt[:-1].split("+")
    return str(int(left) + int(right))


def _required_context(task: str, level: int) -> int:
    if task == "parens":
        return level + 2
    if task == "vartrack":
        return 4 * (level + 2) + 3
    return 3 * level + 3  # Includes the longest possible (level + 1)-digit sum.


@cache
def _parens_count(remaining: int, depth: int, bad_prefix: bool, stratum: str) -> int:
    if not remaining:
        terminal = ("hard-negative" if bad_prefix else "positive") if depth == 0 else "easy-negative"
        return int(terminal == stratum)
    return _parens_count(remaining - 1, depth + 1, bad_prefix, stratum) + _parens_count(
        remaining - 1, depth - 1, bad_prefix or depth <= 0, stratum
    )


def _parens_prompt(level: int, stratum: str, rank: int) -> str:
    prefix: list[str] = []
    depth, bad = 0, False
    for remaining in range(level - 1, -1, -1):
        left_count = _parens_count(remaining, depth + 1, bad, stratum)
        if rank < left_count:
            prefix.append("(")
            depth += 1
        else:
            prefix.append(")")
            rank -= left_count
            depth -= 1
            bad = bad or depth < 0
    return "".join(prefix) + "?"


def _vartrack_prompt(hops: int, rank: int) -> tuple[str, str, dict[str, Detail]]:
    rank, distract_index = divmod(rank, hops + 2)
    rank, value = divmod(rank, 10)
    rank, distract_value = divmod(rank, 10)
    available = list(string.ascii_lowercase)
    names = []
    for _ in range(hops + 2):
        rank, name_index = divmod(rank, len(available))
        names.append(available.pop(name_index))
    *chain, distractor = names
    lines = [f"{chain[0]}={value}"] + [f"{rhs}={lhs}" for lhs, rhs in pairwise(chain)]
    lines.insert(distract_index, f"{distractor}={distract_value}")
    prompt = ";".join(lines) + f";{chain[-1]}?"
    answer = str(value)
    unused = ((distractor, str(distract_value), distract_index),)
    if solve_vartrack(prompt) != (answer, tuple(chain), unused):
        raise ValueError("generated vartrack sample failed independent verification")
    return (
        prompt,
        answer,
        {
            "chain": tuple(chain),
            "distractor": distractor,
            "distractorValue": distract_value,
            "distractorIndex": distract_index,
        },
    )


def _add_prompt(digits: int, rank: int) -> tuple[str, str, dict[str, Detail]]:
    first = 0 if digits == 1 else 10 ** (digits - 1)
    left_rank, right_rank = divmod(rank, 10**digits - first)
    left, right = str(left_rank + first), str(right_rank + first)
    prompt = f"{left}+{right}="
    carry = 0
    carried, columns = [], []
    for position, (a, b) in enumerate(zip(reversed(left), reversed(right), strict=True), start=1):
        carry, digit = divmod(int(a) + int(b) + carry, 10)
        columns.append(str(digit))
        if carry:
            carried.append(position)
    if carry:
        columns.append(str(carry))
    answer = "".join(reversed(columns))
    if solve_add(prompt) != answer:
        raise ValueError("generated add sample failed independent verification")
    return prompt, answer, {"digits": digits, "carryColumnsFromRight": tuple(carried), "answerCharacters": len(answer)}


@dataclass(frozen=True)
class TaskSample:
    prompt_id: str
    prompt: str
    answer: str
    level: int
    difficulty: str
    is_ood: bool
    details: tuple[tuple[str, Detail], ...]

    @property
    def metadata(self) -> dict[str, Detail]:
        return dict(self.details)

    def to_dict(self) -> dict:
        return {
            "id": self.prompt_id,
            "prompt": self.prompt,
            "answer": self.answer,
            "level": self.level,
            "difficulty": self.difficulty,
            "isOod": self.is_ood,
            "metadata": self.metadata,
        }


def _sample(task: str, level: int, ood: bool, difficulty: str, stratum: str, rank: int) -> TaskSample:
    if task == "parens":
        prompt = _parens_prompt(level, stratum, rank)
        answer = "Y" if stratum == "positive" else "N"
        counted = "Y" if prompt.count("(") == prompt.count(")") else "N"
        metadata: dict[str, Detail] = {"stratum": stratum, "countBaseline": counted}
        if solve_parens(prompt) != answer or (counted == answer) != (stratum != "hard-negative"):
            raise ValueError("generated parens sample failed independent verification")
    elif task == "vartrack":
        prompt, answer, metadata = _vartrack_prompt(level, rank)
    else:
        prompt, answer, metadata = _add_prompt(level, rank)
        difficulty = "carry" if metadata["carryColumnsFromRight"] else "no-carry"
    return TaskSample(prompt_id(task, prompt), prompt, answer, level, difficulty, ood, tuple(metadata.items()))


def _ranks(task: str, level: int, stratum: str, capacity: int) -> Iterator[int]:
    """Distinct stable ranks, without depending on Python's random implementation."""
    seen: set[int] = set()
    limit = (1 << 256) - (1 << 256) % capacity
    counter = 0
    while len(seen) < capacity:
        bits = int(fingerprint([TASK_DATA_PROTOCOL, task, level, stratum, counter]), 16)
        counter += 1
        if bits < limit:
            rank = bits % capacity
            if rank not in seen:
                seen.add(rank)
                yield rank


def _quotas(capacity: int, is_ood: bool, per_eval: int) -> dict[str, int]:
    limits = {"train": 0 if is_ood else 64, "validation": per_eval, "test": per_eval}
    quotas = dict.fromkeys(SPLITS, 0)
    # Reserve one unit per eligible split in train/validation/test order before increasing any quota.
    for index in range(max(limits.values())):
        for split in SPLITS:
            if index < limits[split] and capacity:
                quotas[split] += 1
                capacity -= 1
    return quotas


def _stats(task: str, rows: list[TaskSample]) -> dict:
    stats: dict = {
        "sampleCount": len(rows),
        "uniquePromptCount": len({row.prompt_id for row in rows}),
        "duplicateCount": 0,
        "duplicateRate": 0.0,
        "levelCounts": Counter(str(row.level) for row in rows),
        "difficultyCounts": Counter(row.difficulty for row in rows),
        "oodCount": sum(row.is_ood for row in rows),
        "answerCounts": Counter(row.answer for row in rows),
    }
    if task == "parens":
        stats["countBaseline"] = {}
        for difficulty in ("easy", "hard"):
            subset = [row for row in rows if row.difficulty == difficulty]
            stats["countBaseline"][difficulty] = {
                "successCount": sum(row.metadata["countBaseline"] == row.answer for row in subset),
                "sampleCount": len(subset),
            }
    elif task == "vartrack":
        stats["distractorValueCounts"] = Counter(str(row.metadata["distractorValue"]) for row in rows)
        stats["distractorIndexCounts"] = Counter(str(row.metadata["distractorIndex"]) for row in rows)
    else:
        stats["answerLengthCounts"] = Counter(str(len(row.answer)) for row in rows)
    return stats


def build_task_splits(task: str, context: int) -> tuple[dict[str, tuple[TaskSample, ...]], dict]:
    if task not in LEVELS:
        raise ValueError(f"unknown v2 task: {task}")
    if type(context) is not int or context < 1:
        raise ValueError("context must be a positive integer")
    rows: dict[str, list[TaskSample]] = {split: [] for split in SPLITS}
    id_levels, ood_levels = LEVELS[task]
    strata = []
    for level in (*id_levels, *ood_levels):
        ood = level in ood_levels
        if task == "parens":
            capacities = {s: _parens_count(level, 0, False, s) for s in STRATA}
            capacity = min(capacities["positive"] // 2, capacities["easy-negative"], capacities["hard-negative"])
            per_eval = 2  # Each unit has 2 positive, 1 easy negative and 1 hard negative.
        elif task == "vartrack":
            capacity = math.perm(26, level + 2) * 100 * (level + 2)
            capacities = {"all": capacity}
            per_eval = 4
        else:
            first = 0 if level == 1 else 10 ** (level - 1)
            capacity = (10**level - first) ** 2
            capacities = {"all": capacity}
            per_eval = 4
        required = _required_context(task, level)
        quotas = _quotas(capacity if required <= context else 0, ood, per_eval)
        requested = {"train": 0 if ood else 64, "validation": per_eval, "test": per_eval}
        constrained = None
        if required > context:
            constrained = "context"
        elif sum(quotas.values()) < sum(requested.values()):
            constrained = "capacity"
        strata.append(
            {
                "level": level,
                "isOod": ood,
                "maximumInputLength": required,
                "capacityByStratum": {key: str(value) for key, value in capacities.items()},
                "allocationUnits": quotas,
                "requestedUnits": requested,
                "constrainedBy": constrained,
            }
        )
        ranks = {s: _ranks(task, level, s, count) for s, count in capacities.items()}
        for split, quota in quotas.items():
            for _ in range(quota):
                if task == "parens":
                    for difficulty in ("easy", "hard"):
                        neg = f"{difficulty}-negative"
                        rows[split].append(_sample(task, level, ood, difficulty, "positive", next(ranks["positive"])))
                        rows[split].append(_sample(task, level, ood, difficulty, neg, next(ranks[neg])))
                else:
                    rows[split].append(_sample(task, level, ood, f"hops-{level}", "all", next(ranks["all"])))
    ids = {split: {row.prompt_id for row in selected} for split, selected in rows.items()}
    for split, selected in rows.items():
        if not selected or len(ids[split]) != len(selected):
            raise ValueError(f"{split} must contain distinct prompts; increase context for v2 {task}")
        if any(len(row.prompt + row.answer) > context for row in selected):
            raise ValueError(f"{split} contains a sample outside context")
    intersections = require_disjoint_splits(ids)
    policy = {
        "generatorVersion": TASK_DATA_PROTOCOL,
        "task": task,
        "context": context,
        "promptId": "sha256 compact sorted UTF-8 JSON [task,NFC(prompt)]; canonical ASCII task grammar, no answer",
        "rankPolicy": "SHA-256 rejection of out-of-range and repeated ranks; stable split allocations",
        "trainingOrder": "torch CPU randperm over ordered train rows per update; independent per-batch draws",
        "trainingExposure": "distinct within a batch; reuse across updates is repeated training exposure",
        "evaluationOrder": {
            "dataInterface": "all rows once in fixed manifest order, then chunked by batch size",
            "validationNll": "deterministic permutation of complete batches using the separate validation generator",
            "promptDecoding": "all rows once in fixed manifest order",
        },
        "parensAllocationUnit": "one positive and one negative per easy and hard difficulty"
        if task == "parens"
        else None,
        "idLevels": id_levels,
        "oodLevels": ood_levels,
        "splitIntersections": intersections,
        "strata": strata,
        "splits": {
            split: {**_stats(task, selected), "rows": [row.to_dict() for row in selected]}
            for split, selected in rows.items()
        },
    }
    return {split: tuple(selected) for split, selected in rows.items()}, policy
