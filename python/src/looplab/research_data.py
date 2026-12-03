"""只向正式训练提供已承诺的 train/validation 数据。"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from .data import TaskDataV2
from .evaluation import MAX_NEW_TOKENS, PROMPT_EVALUATION_PROTOCOL
from .task_protocol import (
    TASK_DATA_PROTOCOL,
    TaskSample,
    fingerprint,
    prompt_id,
    solve_add,
    solve_parens,
    solve_vartrack,
)
from .tokenizer import TASK_CHARS, CharTokenizer

PROFILE = "research-03c-v1"
CONTEXT = 48
VISIBLE_SPLITS = ("train", "validation")
TASKS = ("add", "parens", "vartrack")
POLICY_SHA = "e2044de8a0aea8f82b5560ab44b76e30f7230a61888da445d4767aeeafd8c823"
EXCLUSION_SHA = "dd33c801774bef1e8100e4f2ca48462e142e01a7b66e293f3b1665c0c5b94f98"
TOKENIZER_SHA = "9e46c25deb44b72e552d7274342c2e493256069acdc787c8581696d723ef2a2a"
BASELINE = "549c0e1b5b95d7ee62486cb8766850024d05b83e"
GENERATOR = "research-ranked-sha256-v1"


class LockedTestError(ValueError):
    """正式执行阶段无法访问 test 成员。"""


def checked_bytes(path: Path, expected: str) -> bytes:
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"committed regular file missing: {path.name}")
    contents = path.read_bytes()
    if hashlib.sha256(contents).hexdigest() != expected:
        raise ValueError(f"SHA-256 differs for {path.name}")
    return contents


def encode_json(value: object) -> bytes:
    body = json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    return (body + "\n").encode()


def add_group_id(left: int, right: int) -> str:
    return fingerprint(["add-unordered-operands-v1", *sorted((left, right))])


def row_group(row: TaskSample) -> str:
    return add_group_id(*map(int, row.prompt[:-1].split("+")))


def hash_ok(value: object) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def tokenizer_record(tok: CharTokenizer) -> dict:
    return {"version": "task-char-v1", "vocabulary": tok.itos.copy(), "padId": tok.pad_id, "eosId": tok.eos_id}


def split_commit(task_rows: list[dict]) -> str:
    return fingerprint([TASK_DATA_PROTOCOL, task_rows])


def _row(record: dict) -> TaskSample:
    if record.keys() != {"id", "prompt", "answer", "level", "difficulty", "isOod", "metadata"}:
        raise ValueError("invalid research sample fields")
    if type(record["isOod"]) is not bool or type(record["level"]) is not int:
        raise ValueError("invalid research OOD flag or level")
    details = tuple(
        (key, tuple(value) if isinstance(value, list) else value) for key, value in record["metadata"].items()
    )
    return TaskSample(
        record["id"],
        record["prompt"],
        record["answer"],
        record["level"],
        record["difficulty"],
        record["isOod"],
        details,
    )


def verify_sample(task: str, row: TaskSample, context: int) -> None:
    if row.prompt_id != prompt_id(task, row.prompt) or len(row.prompt + row.answer) > context:
        raise ValueError("research prompt ID or context boundary differs")
    if not set(row.prompt + row.answer) <= set(TASK_CHARS[2:]):
        raise ValueError("research sample has an invalid tokenizer character")
    if task == "vartrack":
        answer, chain, unused = solve_vartrack(row.prompt)
        if len(unused) != 1 or len(chain) != row.level + 1 or row.difficulty != f"hops-{row.level}":
            raise ValueError("Vartrack hop or distractor quota violated")
        distractor, value, index = unused[0]
        if (
            not value.isascii()
            or not value.isdigit()
            or row.metadata
            != {"chain": chain, "distractor": distractor, "distractorValue": int(value), "distractorIndex": index}
        ):
            raise ValueError("Vartrack distractor metadata differs")
    elif task == "add":
        answer = solve_add(row.prompt)
        a, b = row.prompt[:-1].split("+")
        # 用低位整数余数判断跨列进位，与生成器的逐列加法独立。
        columns = tuple(i for i in range(1, row.level + 1) if int(a) % 10**i + int(b) % 10**i >= 10**i)
        if (
            len(a) != len(b)
            or len(b) != row.level
            or row.difficulty != ("carry" if columns else "no-carry")
            or row.metadata != {"digits": row.level, "carryColumnsFromRight": columns, "answerCharacters": len(answer)}
        ):
            raise ValueError("Add length, carry or answer-length metadata differs")
    elif task == "parens":
        answer = solve_parens(row.prompt)
        count = "Y" if row.prompt.count("(") == row.prompt.count(")") else "N"
        stratum = "positive" if answer == "Y" else "hard-negative" if count == "Y" else "easy-negative"
        if (
            len(row.prompt) - 1 != row.level
            or row.difficulty not in ("easy", "hard")
            or (answer == "N" and stratum != f"{row.difficulty}-negative")
            or row.metadata != {"stratum": stratum, "countBaseline": count}
        ):
            raise ValueError("Parens length, balance or negative stratum differs")
    else:
        raise ValueError("unknown research task")
    if answer != row.answer:
        raise ValueError("independent research answer oracle disagrees")


def check_split(task: str, split: str, rows: tuple[TaskSample, ...], cells: list[dict], context: int) -> None:
    keys = [(item["level"], item["difficulty"], item["ood"]) for item in cells]
    expected = {key: item[split] for key, item in zip(keys, cells, strict=True) if item[split]}
    actual = Counter((row.level, row.difficulty, row.is_ood) for row in rows)
    if actual != expected or (split == "train" and any(row.is_ood for row in rows)):
        raise ValueError(f"{task} {split} differs from its fixed stratum quotas")
    if len({row.prompt_id for row in rows}) != len(rows):
        raise ValueError(f"{task} {split} contains duplicate prompts")
    if task == "add" and len({row_group(row) for row in rows}) != len(rows):
        raise ValueError(f"{task} {split} repeats an unordered operand group")
    if task == "parens":
        positives = Counter((row.level, row.difficulty, row.is_ood) for row in rows if row.answer == "Y")
        if any(2 * positives[key] != count for key, count in expected.items()):
            raise ValueError(f"{task} {split} is not class balanced")
    for row in rows:
        verify_sample(task, row, context)


def eval_fingerprint(task: str, hashes: dict) -> str:
    return fingerprint(
        [
            PROMPT_EVALUATION_PROTOCOL,
            MAX_NEW_TOKENS,
            task,
            hashes["tokenizerFingerprint"],
            hashes["validationFingerprint"],
            hashes["testFingerprint"],
        ]
    )


def data_fingerprints(manifest: dict) -> dict[str, str]:
    splits = {split: record["fingerprint"] for split, record in manifest["splits"].items()}
    tokenizer = manifest["tokenizer"]
    return {
        "dataFingerprint": fingerprint([TASK_DATA_PROTOCOL, manifest["task"], manifest["context"], splits, tokenizer]),
        "manifestFingerprint": fingerprint(manifest),
        "tokenizerFingerprint": fingerprint(tokenizer),
        **{f"{split}Fingerprint": checksum for split, checksum in splits.items()},
    }


class ResearchData(TaskDataV2):
    """复用 V2 编码、mask、CPU randperm 与 validation，拒绝任何 test 入口。"""

    def __init__(self, directory: Path, task: str, manifest_sha: str) -> None:
        if task not in TASKS or not hash_ok(manifest_sha):
            raise ValueError("unknown research task or manifest fingerprint")
        self.directory = directory
        self.context = CONTEXT
        self.tok = CharTokenizer(TASK_CHARS)
        self._manifest = json.loads(checked_bytes(directory / f"{task}.manifest.json", manifest_sha))
        manifest = self._manifest
        protocol = (
            manifest["profile"],
            manifest["generator"],
            manifest["protocol"],
            manifest["task"],
            manifest["context"],
            manifest["policySha256"],
            manifest["exclusionSha256"],
        )
        if protocol != (PROFILE, GENERATOR, TASK_DATA_PROTOCOL, task, CONTEXT, POLICY_SHA, EXCLUSION_SHA):
            raise ValueError("research manifest protocol, quota, exclusion or context differs")
        if manifest["tokenizer"] != tokenizer_record(self.tok):
            raise ValueError("research tokenizer differs")
        if set(manifest["splits"]) != {*VISIBLE_SPLITS, "test"}:
            raise ValueError("research split declarations differ")
        self._samples = {}
        self._visible_files = {}
        for split in VISIBLE_SPLITS:
            record = manifest["splits"][split]
            path = directory / f"{task}.{split}.json"
            records = json.loads(checked_bytes(path, record["fileSha256"]))
            if split_commit(records) != record["fingerprint"] or len(records) != record["count"]:
                raise ValueError(f"ordered {split} fingerprint or count differs")
            rows = tuple(_row(item) for item in records)
            check_split(task, split, rows, manifest["cells"], CONTEXT)
            self._samples[split] = rows
            self._visible_files[path] = record["fileSha256"]
        self._visible_files[directory / f"{task}.manifest.json"] = manifest_sha
        self.verify_visible_splits()

        test = manifest["splits"]["test"]
        if (
            test.keys() != {"count", "fingerprint", "fileSha256"}
            or not all(hash_ok(test[key]) for key in ("fingerprint", "fileSha256"))
            or test["count"] != sum(cell["test"] for cell in manifest["cells"])
        ):
            raise ValueError("invalid committed research test metadata")
        self._fingerprints = data_fingerprints(manifest)
        if self._fingerprints["tokenizerFingerprint"] != TOKENIZER_SHA:
            raise ValueError("unexpected tokenizer fingerprint")

    def verify_visible_splits(self) -> None:
        train, validation = self._samples["train"], self._samples["validation"]
        if {row.prompt_id for row in train} & {row.prompt_id for row in validation}:
            raise ValueError("research train and validation prompts overlap")
        if self._manifest["task"] == "add" and set(map(row_group, train)) & set(map(row_group, validation)):
            raise ValueError("research train and validation operand groups overlap")

    def verify_files(self) -> None:
        for path, digest in self._visible_files.items():
            checked_bytes(path, digest)

    def samples(self, split: str) -> tuple[TaskSample, ...]:
        if split == "test":
            raise LockedTestError("formal test membership and answers are locked")
        return super().samples(split)

    def data_record(self) -> dict:
        return {
            "fingerprint": self._fingerprints["dataFingerprint"],
            **{name: value for name, value in self._fingerprints.items() if name != "dataFingerprint"},
            "evalFingerprint": eval_fingerprint(self._manifest["task"], self._fingerprints),
            **{
                f"{split}Levels": sorted({cell["level"] for cell in self._manifest["cells"] if cell[split]})
                for split in (*VISIBLE_SPLITS, "test")
            },
        }
