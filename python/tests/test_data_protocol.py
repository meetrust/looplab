import json
import math
from itertools import product
from pathlib import Path

import pytest
import torch

from looplab.data import CORPUS_UNK, CorpusData, TaskDataV2
from looplab.model import IGNORE_INDEX
from looplab.task_protocol import (
    LEVELS,
    SPLITS,
    fingerprint,
    prompt_id,
    require_disjoint_splits,
    solve_add,
    solve_parens,
    solve_vartrack,
)

ORACLES = Path(__file__).resolve().parents[2] / "fixtures/science-contract-oracles.json"
O10 = next(case for case in json.loads(ORACLES.read_text(encoding="utf-8"))["cases"] if case["id"] == "O-10")


def test_o10_independent_solvers_and_split_overlap():
    inputs = O10["inputs"]
    for row in inputs["parens"]:
        assert solve_parens(row["prompt"]) == row["expectedAnswer"]
    assert solve_vartrack(inputs["vartrack"]["prompt"]) == ("7", ("a", "b", "c"), (("z", "4", 1),))
    assert solve_add(inputs["add"]["prompt"]) == inputs["add"]["expectedAnswer"]
    assert fingerprint(["x", "y"]) != fingerprint(["y", "x"])
    assert prompt_id("task", "e\N{COMBINING ACUTE ACCENT}") == prompt_id("task", "é")
    split = inputs["splitExample"]
    ids = {"train": set(split["train"]), "validation": set(split["val"]), "test": set(split["test"])}
    assert list(require_disjoint_splits(ids).values()) == [0, 0, 0]
    with pytest.raises(ValueError, match="prompt split overlap"):
        require_disjoint_splits({**ids, "validation": set(split["negativeVal"])})
    with pytest.raises(ValueError, match="forward"):
        solve_vartrack("b=a;a=3;b?")


@pytest.mark.parametrize("task", LEVELS)
def test_manifest_and_all_fixed_samples(task):
    data = TaskDataV2(task, 48)
    manifest = data.manifest
    assert fingerprint(manifest) == data.fingerprints["manifestFingerprint"]
    assert fingerprint(manifest["tokenizer"]) == data.fingerprints["tokenizerFingerprint"]
    assert TaskDataV2(task, 48).fingerprints == data.fingerprints
    ids, seen_ood = {}, set()
    for split in SPLITS:
        records = data.samples(split)
        stats = manifest["splits"][split]
        ids[split] = {row.prompt_id for row in records}
        assert len(records) == len(ids[split]) == stats["uniquePromptCount"]
        assert stats["duplicateCount"] == stats["duplicateRate"] == 0
        assert sum(stats["levelCounts"].values()) == len(records)
        assert sum(stats["difficultyCounts"].values()) == len(records)
        assert stats["oodCount"] > 0 if split != "train" else stats["oodCount"] == 0
        if split != "train":
            batches = list(data.evaluation_batches(split, batch_size=7))
            assert [i for batch in batches for i in batch.sample_ids] == [row.prompt_id for row in records]
        for row in records:
            assert row.prompt_id == prompt_id(task, row.prompt)
            assert len(row.prompt + row.answer) <= 48
            assert row.level in LEVELS[task][int(row.is_ood)]
            if row.is_ood:
                seen_ood.add(row.level)
            if task == "parens":
                assert row.answer == solve_parens(row.prompt)
                if row.metadata["stratum"] == "hard-negative":
                    assert row.prompt.count("(") == row.prompt.count(")")
            elif task == "vartrack":
                answer, chain, unused = solve_vartrack(row.prompt)
                assert (answer, chain) == (row.answer, row.metadata["chain"])
                assert len(chain) - 1 == row.level
                assert unused == (
                    (row.metadata["distractor"], str(row.metadata["distractorValue"]), row.metadata["distractorIndex"]),
                )
            else:
                assert row.answer == solve_add(row.prompt)
                assert row.metadata["digits"] == row.level
                assert row.metadata["answerCharacters"] == len(row.answer)
                left, right = row.prompt[:-1].split("+")
                assert len(left) == len(right) == row.level
                expected_carries = tuple(
                    i for i in range(1, row.level + 1) if int(left[-i:]) + int(right[-i:]) >= 10**i
                )
                assert row.metadata["carryColumnsFromRight"] == expected_carries
                assert bool(row.metadata["carryColumnsFromRight"]) == (row.difficulty == "carry")
    assert set(LEVELS[task][1]) == seen_ood
    assert require_disjoint_splits(ids) == manifest["splitIntersections"]


def test_finite_capacity_and_balanced_parens_difficulty_classes():
    data = TaskDataV2("parens", 18)
    parens = data.manifest
    capacity = parens["strata"][0]
    assert capacity["capacityByStratum"] == {"positive": "2", "easy-negative": "10", "hard-negative": "4"}
    assert capacity["allocationUnits"] == {"train": 1, "validation": 0, "test": 0}
    assert capacity["constrainedBy"] == "capacity"
    assert [row["level"] for row in parens["strata"] if row["constrainedBy"] == "context"] == [20, 24]
    for stratum in parens["strata"]:
        length = stratum["level"]
        equal_counts = math.comb(length, length // 2)
        positive = equal_counts // (length // 2 + 1)
        assert stratum["capacityByStratum"] == {
            "positive": str(positive),
            "easy-negative": str(2**length - equal_counts),
            "hard-negative": str(equal_counts - positive),
        }
    for split in SPLITS:
        baseline = parens["splits"][split]["countBaseline"]
        assert baseline["easy"]["successCount"] == baseline["easy"]["sampleCount"]
        assert 2 * baseline["hard"]["successCount"] == baseline["hard"]["sampleCount"]
        for difficulty in ("easy", "hard"):
            subset = [row for row in data.samples(split) if row.difficulty == difficulty]
            assert sum(row.answer == "Y" for row in subset) * 2 == len(subset)
    add = TaskDataV2("add", 15)
    assert add.manifest["strata"][0]["capacityByStratum"]["all"] == str(len(list(product(range(10), repeat=2))))
    counts = add.manifest["splits"]["test"]["answerLengthCounts"]
    assert int(max(counts)) > 1
    assert set(add.manifest["splits"]["test"]["difficultyCounts"]) == {"carry", "no-carry"}


def test_seeded_batches_record_order_masks_prompt_and_answer():
    datasets = [TaskDataV2("add", 15), TaskDataV2("add", 15)]
    generators = [torch.Generator().manual_seed(7) for _ in datasets]
    sequences = [[], []]
    for _ in range(5):
        batches = [data.training_batch(5, g) for data, g in zip(datasets, generators, strict=True)]
        for sequence, batch in zip(sequences, batches, strict=True):
            assert batch.batch_id == fingerprint(batch.sample_ids)
            assert len(set(batch.sample_ids)) == 5
            sequence.append(batch.batch_id)
        assert batches[0].sample_ids == batches[1].sample_ids
        assert torch.equal(batches[0].x, batches[1].x)
        assert torch.equal(batches[0].y, batches[1].y)
    assert sequences[0] == sequences[1]
    row = next(row for row in datasets[0].samples("test") if len(row.answer) > 1)
    batch = datasets[0].encode_samples([row])
    tokens = datasets[0].tok
    used = batch.valid_input_mask[0]
    assert tokens.decode(batch.x[0, used].tolist()) == row.prompt + row.answer
    assert (batch.x[0, ~used] == tokens.pad_id).all()
    assert tokens.decode(batch.y[0, batch.y[0] != IGNORE_INDEX].tolist()) == row.answer + "\n"
    with pytest.raises(ValueError, match="distinct"):
        datasets[0].batch_record("validation", 100, generators[0])


def test_o10_corpus_single_and_last_window_train_fit_and_literal_tokens():
    context = O10["inputs"]["corpusWindow"]["context"]
    corpus = CorpusData("_\nab_ΩΩ_\nΩxyzΩ_", context, val_fraction=1 / 3, test_fraction=1 / 3)
    spans = corpus.manifest["splits"]
    assert [spans[split]["positions"] for split in SPLITS] == [[0, 5], [5, 10], [10, 15]]
    assert all(spans[split]["windowCount"] == 1 for split in SPLITS)
    assert "Ω" not in corpus.tok.stoi and spans["validation"]["unknownPositions"] == 3
    assert corpus.tok.stoi[CORPUS_UNK] in corpus.splits["validation"]
    (valid,) = corpus.evaluation_batches("validation", 2)
    assert valid.valid_input_mask.all()
    assert corpus.tok.pad_id in valid.x and corpus.tok.eos_id in valid.x
    assert corpus.batch_record("val", 1, torch.Generator().manual_seed(3)).sample_ids == valid.sample_ids
    assert len(set(corpus.fingerprints.values())) == 6
    two = CorpusData("0123456789ab", context, val_fraction=0.5)
    starts = list(two.evaluation_batches("validation", 1))
    assert len(starts) == 2 and starts[0].sample_ids != starts[1].sample_ids
    assert starts[0].x[0, 1:].equal(starts[1].x[0, :-1])
    drawn = two.batch_record("validation", 100, torch.Generator().manual_seed(3))
    assert set(drawn.sample_ids) == {sample_id for batch in starts for sample_id in batch.sample_ids}
    assert two.manifest["splits"]["test"]["enabled"] is False
