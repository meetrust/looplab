"""双进程生成研究数据。明文 test 只在数据冻结进程内存在。"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import subprocess
from collections import Counter
from itertools import product
from pathlib import Path

from looplab.data import TaskDataV2
from looplab.research_data import (
    BASELINE,
    CONTEXT,
    EXCLUSION_SHA,
    GENERATOR,
    POLICY_SHA,
    PROFILE,
    TASKS,
    check_split,
    data_fingerprints,
    encode_json,
    eval_fingerprint,
    row_group,
    split_commit,
)
from looplab.task_protocol import (
    SPLITS,
    TASK_DATA_PROTOCOL,
    _parens_count,
    _parens_prompt,
    _required_context,
    _sample,
    fingerprint,
    prompt_id,
    require_disjoint_splits,
    solve_parens,
)

PUBLIC_SALT = "looplab-phase-03c-train-validation-v1"
ATTEMPT_CAP = 131_072  # 每 split/level/stratum 的 SHA-256 候选计数上限。
AGE = "/opt/homebrew/bin/age"


def _ranks(task, level, stratum, split, salt, capacity):
    ceiling = (1 << 256) - (1 << 256) % capacity
    used = set()
    for counter in range(ATTEMPT_CAP):
        number = int(fingerprint([PROFILE, task, level, stratum, split, salt, counter]), 16)
        if number < ceiling:
            rank = number % capacity
            if rank not in used:
                used.add(rank)
                yield rank
    raise ValueError(f"{task} {split} level {level} {stratum} exceeded the frozen candidate bound")


def _add_row(level, ood, rank, split, salt):
    first = 10 ** (level - 1)
    span = 10**level - first
    upper = (math.isqrt(8 * rank + 1) - 1) // 2
    lower = rank - upper * (upper + 1) // 2
    turn = int(fingerprint([PROFILE, "add-direction", level, split, salt, rank]), 16) % 2
    left, right = (upper, lower) if turn else (lower, upper)
    return _sample("add", level, ood, "", "all", left * span + right)


def _parens14(excluded: set[str], required: int) -> dict:
    positives = {
        prompt_id("parens", _parens_prompt(14, "positive", rank))
        for rank in range(_parens_count(14, 0, False, "positive"))
    }
    independent = set()
    for bits in product("()", repeat=14):
        prompt = "".join(bits) + "?"
        if solve_parens(prompt) == "Y":
            independent.add(prompt_id("parens", prompt))
    if positives != independent or len(positives) != math.comb(14, 7) // 8:
        raise ValueError("length-14 Parens enumeration and independent solver disagree")
    remaining = len(positives - excluded)
    if required != 416 or remaining < required:
        raise ValueError(f"length-14 Parens capacity {remaining} is below required {required}")
    return {"total": len(positives), "fresh": remaining, "required": required, "spare": remaining - required}


def _reused_rows(task, old):
    if task == "parens":
        return list(old.samples("train"))
    if task != "add":
        return []
    forbidden = {row_group(row) for split in ("validation", "test") for row in old.samples(split) if row.level == 1}
    groups = {}
    for row in sorted(old.samples("train"), key=lambda row: row.prompt_id):
        if row.level == 1 and (group := row_group(row)) not in forbidden:
            groups.setdefault(group, row)
    return [groups[key] for key in sorted(groups)]


def _take(task, level, difficulty, ood, split, salt, streams, seen, groups, stratum, count):
    if task == "parens":
        capacity = _parens_count(level, 0, False, stratum)
    elif task == "vartrack":
        capacity = math.perm(26, level + 2) * 100 * (level + 2)
    else:
        width = 9 * 10 ** (level - 1)
        capacity = width * (width + 1) // 2
    key = (level, stratum)
    if key not in streams:
        streams[key] = _ranks(task, level, stratum, split, salt, capacity)
    found = []
    for rank in streams[key]:
        row = (
            _add_row(level, ood, rank, split, salt)
            if task == "add"
            else _sample(task, level, ood, difficulty, stratum, rank)
        )
        if row.prompt_id in seen or row.difficulty != difficulty:
            continue
        if task == "add":
            group = row_group(row)
            if group in groups:
                continue
            groups.add(group)
        seen.add(row.prompt_id)
        found.append(row)
        if len(found) == count:
            return found
    raise ValueError("bounded candidate iterator ended without its fixed quota")


def _generate(task, cells, old, excluded, archived_groups, test_salt):
    reused = _reused_rows(task, old)
    seen, groups = set(excluded), set(archived_groups)
    rows = {split: [] for split in SPLITS}
    for split in SPLITS:
        salt = test_salt if split == "test" else PUBLIC_SALT
        streams = {}
        for cell in cells:
            level, difficulty, ood = cell["level"], cell["difficulty"], cell["ood"]
            quota = cell[split]
            if not quota:
                continue
            if _required_context(task, level) > CONTEXT:
                raise ValueError("approved cell would exceed context")
            if (task == "parens" and level < 14) or (task == "add" and level == 1):
                candidates = [row for row in reused if (row.level, row.difficulty) == (level, difficulty)]
                selected = candidates[:quota]
                if split != "train" or len(selected) != quota or (task == "parens" and len(candidates) != quota):
                    raise ValueError("historical train-only retention differs from preregistration")
                rows[split].extend(selected)
                continue

            cell_inputs = task, level, difficulty, ood, split, salt, streams, seen, groups
            if task == "parens":
                positives = _take(*cell_inputs, "positive", quota // 2)
                negatives = _take(*cell_inputs, f"{difficulty}-negative", quota // 2)
                for pair in zip(positives, negatives, strict=True):
                    rows[split].extend(pair)
            else:
                rows[split].extend(_take(*cell_inputs, difficulty, quota))
    return rows


def _verify(task, rows, cells, totals, excluded, archived_groups, old):
    ids, groups = {}, {}
    public_metrics = {}
    old_train = {row.prompt_id for row in old.samples("train")}
    for split in SPLITS:
        selected = rows[split]
        check_split(task, split, tuple(selected), cells, CONTEXT)
        if len(selected) != totals[split]:
            raise ValueError("research split total differs from approved quotas")
        ids[split] = {row.prompt_id for row in selected}
        groups[split] = {row_group(row) for row in selected} if task == "add" else set()
        if split != "train" and (ids[split] & excluded or groups[split] & archived_groups):
            raise ValueError("held-out research data overlaps archived exposure")
        if split == "train" and (ids[split] & excluded) - old_train:
            raise ValueError("research reused prompts outside the frozen historical train")
        if (
            split == "train"
            and task == "add"
            and (groups[split] & archived_groups) - {row_group(row) for row in _reused_rows(task, old)}
        ):
            raise ValueError("research train reuses an ineligible historical operand group")
        if split != "test":
            public_metrics[split] = {
                "minimumInputLength": min(len(row.prompt + row.answer) for row in selected),
                "maximumInputLength": max(len(row.prompt + row.answer) for row in selected),
                "ood": sum(row.is_ood for row in selected),
                "answerCounts": dict(Counter(row.answer for row in selected)),
            }
    return {
        "promptIntersections": require_disjoint_splits(ids),
        "addGroupIntersections": require_disjoint_splits(groups) if task == "add" else None,
        "publicSplitDiagnostics": public_metrics,
        "independentAnswerAndMetadataChecks": totals,
    }


def _write(path: Path, payload: bytes):
    with path.open("xb") as stream:
        stream.write(payload)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--salt-file", type=Path, required=True)
    parser.add_argument("--custody", type=Path)
    parser.add_argument("--recipient")
    args = parser.parse_args()
    if bool(args.custody) != bool(args.recipient):
        parser.error("custody and its public recipient must be supplied together")
    os.umask(0o077)
    policy = json.loads((args.inputs / "research-profile-draft.json").read_bytes())
    exclusions = json.loads((args.inputs / "archived-prompt-exclusion-ids.json").read_bytes())
    if fingerprint(policy) != POLICY_SHA or fingerprint(exclusions) != EXCLUSION_SHA:
        raise ValueError("the approved research quotas or historical exclusion set changed")
    salt = args.salt_file.read_bytes()
    if len(salt) != 32:
        raise ValueError("test generation requires the 256-bit private custodian salt")
    source_root = Path(__file__).resolve().parents[2]

    def git(*cmd):
        return subprocess.check_output(["git", "-C", str(source_root), *cmd], text=True).strip()

    if git("status", "--porcelain"):
        raise ValueError("generation requires a clean source tree")
    subprocess.run(["git", "-C", str(source_root), "merge-base", "--is-ancestor", BASELINE, "HEAD"], check=True)
    source = {"commit": git("rev-parse", "HEAD"), "tree": git("rev-parse", "HEAD^{tree}")}
    args.output.mkdir()
    if args.custody:
        args.custody.mkdir()
    evidence = {"source": source, "profile": PROFILE, "tasks": {}, "parens14": None}
    custody = {"format": "looplab-age-custody-v1", "body": {}}
    for task in TASKS:
        approved = policy["perCell"][task]
        old = TaskDataV2(task, CONTEXT)
        excluded = set(exclusions[task])
        archived_groups = set(exclusions["addUnorderedGroupIds"]) if task == "add" else set()
        if task == "parens":
            need = sum(sum(cell[split] for split in SPLITS) // 2 for cell in approved["cells"] if cell["level"] == 14)
            evidence["parens14"] = _parens14(excluded, need)
        rows = _generate(task, approved["cells"], old, excluded, archived_groups, salt.hex())
        proof = _verify(task, rows, approved["cells"], approved["totals"], excluded, archived_groups, old)
        manifest = {
            "profile": PROFILE,
            "generator": GENERATOR,
            "protocol": TASK_DATA_PROTOCOL,
            "context": CONTEXT,
            "task": task,
            "source": source,
            "policySha256": POLICY_SHA,
            "exclusionSha256": EXCLUSION_SHA,
            "tokenizer": old.manifest["tokenizer"],
            "cells": approved["cells"],
            "sampler": {"publicSalt": PUBLIC_SALT, "maxCandidates": ATTEMPT_CAP, "order": list(SPLITS)},
            "splits": {},
        }
        for split, selected in rows.items():
            items = [row.to_dict() for row in selected]
            raw = encode_json(items)
            name = f"{task}.{split}.json"
            manifest["splits"][split] = {
                "count": len(items),
                "fileSha256": hashlib.sha256(raw).hexdigest(),
                "fingerprint": split_commit(items),
            }
            if split != "test":
                _write(args.output / name, raw)
            elif args.custody:
                encrypted = args.custody / f"{name}.age"
                envelope = encode_json({"saltHex": salt.hex(), "testRows": items, "task": task})
                subprocess.run(
                    [AGE, "--encrypt", "-r", args.recipient, "-o", str(encrypted)], input=envelope, check=True
                )
                custody["body"][task] = {
                    "encryptedFileSha256": hashlib.sha256(encrypted.read_bytes()).hexdigest(),
                    "plaintextFileSha256": manifest["splits"][split]["fileSha256"],
                    "testFingerprint": manifest["splits"][split]["fingerprint"],
                }
        raw_manifest = encode_json(manifest)
        _write(args.output / f"{task}.manifest.json", raw_manifest)
        hashes = data_fingerprints(manifest)
        evidence["tasks"][task] = {
            "manifestFileSha256": hashlib.sha256(raw_manifest).hexdigest(),
            "hashes": {**hashes, "evalFingerprint": eval_fingerprint(task, hashes)},
            **proof,
        }
    _write(args.output / "verification.json", encode_json(evidence))
    if args.custody:
        _write(args.custody / "integrity.json", encode_json(custody))
    print("Validated the committed task quotas and ordered split fingerprints in a fresh process.")


if __name__ == "__main__":
    main()
