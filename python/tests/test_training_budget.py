import hashlib
import json
from pathlib import Path

import pytest
import torch

from looplab.ablation import match_variants
from looplab.cli import main
from looplab.config import TINY, ModelConfig, count_parameters, estimate_budget, train_flops_per_token
from looplab.data import CorpusData, TaskData, TrainingBatch
from looplab.model import LoopLM, variants
from looplab.tasks import TaskSpec
from looplab.train import TrainConfig, estimate_step, summarize_budget, train

ROOT = Path(__file__).resolve().parents[2]
ORACLE = json.loads((ROOT / "fixtures/science-contract-oracles.json").read_text())
CASES = {case["id"]: case for case in ORACLE["cases"]}


def oracle_config(config: dict) -> ModelConfig:
    aliases = {"tieEmbeddings": "tie_embeddings", "fixedBeta": "fixed_beta", "routeMode": "route_mode"}
    return ModelConfig(**{aliases.get(key, key): value for key, value in config.items() if value is not None})


def oracle_batches() -> list[TrainingBatch]:
    return [
        TrainingBatch(torch.tensor(s["x"]), torch.tensor(s["y"]), torch.tensor(s["validInputMask"]))
        for s in CASES["O-03"]["inputs"]["steps"]
    ]


class ShapedBatches:
    def __init__(self, batches: list[TrainingBatch]) -> None:
        self.batches = iter(batches)
        self.eval_batch = batches[-1]

    def training_batch(self, batch_size: int, generator: torch.Generator) -> TrainingBatch:
        return next(self.batches)

    def batch(self, split: str, batch_size: int, generator: torch.Generator) -> tuple[torch.Tensor, torch.Tensor]:
        assert split == "val"
        return self.eval_batch.x, self.eval_batch.y


def test_o03_real_variable_shape_updates_and_o09_throughput():
    case = CASES["O-03"]
    c = oracle_config(case["inputs"]["config"])
    batches = oracle_batches()
    result = train(c, ShapedBatches(batches), TrainConfig(steps=2, seed=3, device="cpu", eval_every=1, eval_batches=1))
    ledger = result.training_budget
    expected_steps = [{"step": i, "optimizerUpdates": 1, **row} for i, row in enumerate(case["expected"]["steps"], 1)]
    assert ledger["steps"] == expected_steps
    assert ledger["segment"]["totals"] == case["expected"]["total"]
    assert ledger["cumulative"] == ledger["segment"]
    seconds = ledger["segment"]["trainDurationSec"]
    assert 0 < seconds < ledger["runWallSec"]
    assert ledger["segment"]["processedPositionsPerSec"] == 13 / seconds
    assert ledger["segment"]["supervisedPositionsPerSec"] == 6 / seconds
    assert len(result.history.val_loss) == 2 and all(v is not None for v in result.history.val_loss)
    print(json.dumps({"case": "O-03 actual CPU updates", "seed": 3, "ledger": ledger}))

    throughput = CASES["O-09"]
    summary = summarize_budget(ledger["steps"], throughput["inputs"]["trainDurationSec"])
    assert summary["processedPositionsPerSec"] == throughput["expected"]["processedPositionsPerSec"]
    assert summary["supervisedPositionsPerSec"] == throughput["expected"]["supervisedPositionsPerSec"]
    for bad_duration in (None, 0, -1, float("nan"), float("inf")):
        summary = summarize_budget(ledger["steps"], bad_duration)
        assert summary["trainDurationSec"] is None
        assert summary["processedPositionsPerSec"] is None
        assert summary["supervisedPositionsPerSec"] is None
        assert summary["timingUnavailableReason"]


def test_o09_resume_combines_only_measured_prefix_and_suffix(tmp_path):
    a, b = oracle_batches()
    c = oracle_config(CASES["O-03"]["inputs"]["config"])
    before, after = tmp_path / "before.pt", tmp_path / "after.pt"
    plan = TrainConfig(steps=3, device="cpu", eval_batches=1)
    first = train(
        c,
        ShapedBatches([a]),
        plan,
        checkpoint=before,
        stop_after=1,
    )
    second = train(
        c,
        ShapedBatches([b]),
        plan,
        resume=before,
        checkpoint=after,
        stop_after=2,
    )
    ledger = second.training_budget
    expected = CASES["O-09"]["expected"]
    assert [s["step"] for s in ledger["steps"]] == [2]
    assert ledger["segment"]["totals"]["processedPositions"] == 3
    cumulative = ledger["cumulative"]
    assert cumulative["totals"]["processedPositions"] == expected["cumulativeProcessedPositions"]
    assert cumulative["totals"]["supervisedPositions"] == expected["cumulativeSupervisedPositions"]
    assert cumulative["totals"]["optimizerUpdates"] == 2
    assert cumulative["trainDurationSec"] == first.duration_sec + second.duration_sec
    print(json.dumps({"case": "O-09 actual CPU resumed counters", "ledger": ledger}))

    saved = torch.load(before, weights_only=True)
    legacy = {
        "config": saved["config"],
        "model": saved["model"],
        "optimizer": saved["optimizer"],
        "step": saved["step"],
        "train_config": {key: getattr(plan, key) for key in TrainConfig.__dataclass_fields__},
        "history": {key: saved["history"][key] for key in ("step", "val_loss", "train_loss", "grad_norm")},
        "data_rng": saved["rng"]["train"],
        "torch_rng": saved["rng"]["torchCpu"],
    }
    torch.save(legacy, before)
    resumed_legacy = train(
        c, ShapedBatches([b]), plan, resume=before, checkpoint=after, stop_after=2, allow_trusted_legacy=True
    )
    assert resumed_legacy.training_budget["priorUnknownCompletedUpdates"] == 1
    assert resumed_legacy.training_budget["cumulative"] is None
    assert resumed_legacy.training_budget["segment"]["totals"]["optimizerUpdates"] == 1
    assert resumed_legacy.training_budget["knownSuffix"] == resumed_legacy.training_budget["segment"]
    later = train(
        c, ShapedBatches([b]), TrainConfig(steps=3, device="cpu", eval_batches=1), resume=after, checkpoint=after
    )
    assert later.training_budget["priorUnknownCompletedUpdates"] == 1
    assert later.training_budget["cumulative"] is None
    assert later.training_budget["knownSuffix"]["totals"]["optimizerUpdates"] == 2
    assert later.training_budget["knownSuffix"]["totals"]["processedPositions"] == 6
    no_updates = train(c, ShapedBatches([b]), TrainConfig(steps=3, device="cpu", eval_batches=1), resume=after)
    assert no_updates.training_budget["priorUnknownCompletedUpdates"] == 1
    assert no_updates.training_budget["cumulative"] is None
    assert no_updates.training_budget["segment"]["totals"]["optimizerUpdates"] == 0
    assert no_updates.training_budget["segment"]["processedPositionsPerSec"] is None


@pytest.mark.parametrize(
    ("name", "dense_estimate", "causal_estimate"),
    [
        # d=8, f=16, V=64, B=2, N=16. The independent single-block linear values
        # are 1280 (dense) and 2112 (MoE), attention 512 or 272, head 1024, gate 32 for loops.
        ("A_dense", 614400, 545280),
        ("B_moe", 854016, 784896),
        ("C_loop_dense", 789504, 697344),
        ("D_loop_moe", 1108992, 1016832),
    ],
)
def test_minimal_cpu_update_each_architecture(name, dense_estimate, causal_estimate):
    base = oracle_config(CASES["O-03"]["inputs"]["config"]).with_(context=16, vocab=64)
    config = variants(base)[name]
    torch.manual_seed(7)
    before = LoopLM(config).head.weight.detach().clone()
    data = TaskData("parens", context=16)
    sample = data.training_batch(2, torch.Generator().manual_seed(7))
    x, y = data.batch("train", 2, torch.Generator().manual_seed(7))
    torch.testing.assert_close(sample.x, x)
    torch.testing.assert_close(sample.y, y)
    result = train(config, data, TrainConfig(steps=1, batch_size=2, seed=7, device="cpu", eval_batches=1))
    delta = float((result.model.head.weight.detach() - before).abs().max())
    assert delta > 0
    expected = {
        "processedPositions": 32,
        "nonPadPositions": int(sample.valid_input_mask.sum()),
        "supervisedPositions": 4,
        "paddingPositions": 32 - int(sample.valid_input_mask.sum()),
        "examples": 2,
        "optimizerUpdates": 1,
        "trainDenseMatmulEstimate": dense_estimate,
        "trainIdealCausalMatmulEstimate": causal_estimate,
    }
    assert 0 < expected["nonPadPositions"] < 32
    assert result.training_budget["segment"]["totals"] == expected
    assert result.history.grad_norm[0] > 0
    print(
        json.dumps(
            {
                "case": "one real optimizer update",
                "variant": name,
                "seed": 7,
                "device": result.device,
                "dtype": str(result.model.head.weight.dtype),
                "gate": config.gate,
                "effectiveDepth": config.effective_depth,
                "initialToUpdatedHeadAbsMax": delta,
                "trainLmLoss": result.history.train_loss[0],
                "gradNorm": result.history.grad_norm[0],
                "ledger": result.training_budget,
            }
        )
    )


def test_corpus_n1_and_taskdata_use_explicit_padding_semantics():
    data = CorpusData("_" * 100, context=1)
    c = oracle_config(CASES["O-03"]["inputs"]["config"]).with_(vocab=2, gate="fixed", fixed_beta=0)
    batch = data.training_batch(2, torch.Generator().manual_seed(7))
    assert batch.x.tolist() == [[data.tok.pad_id], [data.tok.pad_id]]
    result = train(c, data, TrainConfig(steps=1, batch_size=2, seed=7, device="cpu", eval_batches=1))
    ledger = result.training_budget
    assert ledger["steps"][0]["N"] == 1
    totals = ledger["segment"]["totals"]
    assert totals["processedPositions"] == totals["nonPadPositions"] == totals["supervisedPositions"] == 2
    assert totals["paddingPositions"] == 0
    assert totals["trainDenseMatmulEstimate"] == totals["trainIdealCausalMatmulEstimate"] == 51648
    print(json.dumps({"case": "one real N=1 corpus update", "seed": 7, "ledger": ledger}))

    def example(rng, level):
        return "_()?", "Y"

    task = TaskData(TaskSpec("literal_special", example, (1,), (1,), "size"), context=6)
    task_batch = task.training_batch(1, torch.Generator().manual_seed(7))
    assert task_batch.x[0, 0] == task_batch.x[0, -1] == task.tok.pad_id
    assert task_batch.valid_input_mask.tolist() == [[True, True, True, True, True, False]]


def test_o13_invalid_training_batch_rejected_before_update(tmp_path):
    c = oracle_config(CASES["O-03"]["inputs"]["config"])
    x = torch.tensor([[2, 3]])
    unlabelled = TrainingBatch(x, torch.full_like(x, -100))
    checkpoint = tmp_path / "invalid.pt"
    with pytest.raises(ValueError, match="监督"):
        train(c, ShapedBatches([unlabelled]), TrainConfig(steps=1, device="cpu", eval_batches=1), checkpoint=checkpoint)
    assert not checkpoint.exists()
    with pytest.raises(ValueError, match="前缀"):
        estimate_step(c, TrainingBatch(x, x, torch.tensor([[False, True]])), 1)
    with pytest.raises(ValueError, match="监督位置"):
        estimate_step(c, TrainingBatch(x, x, torch.tensor([[True, False]])), 1)


def test_training_budget_rejects_unsafe_cross_language_integer():
    c = oracle_config(CASES["O-03"]["inputs"]["config"]).with_(f=10**12)
    large, small = oracle_batches()
    with pytest.raises(ValueError, match=r"单步.*安全整数"):
        estimate_step(c, large, 1)
    steps = [estimate_step(c, small, i) for i in range(1, 4)]
    with pytest.raises(ValueError, match=r"累计.*安全整数"):
        summarize_budget(steps, 1.0)


def test_o04_reestimate_against_all_archived_records():
    case = CASES["O-04"]
    inputs = case["inputs"]
    raw = [(ROOT / path).read_bytes() for path in inputs["sourcePaths"]]
    assert raw[0] == raw[1]
    assert hashlib.sha256(raw[0]).hexdigest() == inputs["sha256"]
    runs = json.loads(raw[0])["runs"]
    assert len(runs) == case["expected"]["historicalRuns"]
    expected = {v["variant"]: v for v in case["expected"]["variants"]}
    historical = []
    for run in runs:
        oracle = expected[run["variant"]]
        c = oracle_config(run["config"])
        n = inputs["actualN"]
        processed = inputs["steps"] * inputs["batchSize"] * n
        supervised = run["budget"]["trainTokens"]
        budget = estimate_budget(c, n)
        assert count_parameters(c) == run["params"]["total"] == oracle["totalParams"]
        assert c.effective_depth == oracle["effectiveDepth"]
        assert processed == case["expected"]["processedPositionsPerRun"]
        assert supervised == case["expected"]["supervisedPositionsPerRun"]
        assert processed == supervised * case["expected"]["processedOverSupervised"]
        assert train_flops_per_token(c) * supervised == run["budget"]["trainFlopsEstimate"] == oracle["legacyFlops"]
        assert budget.dense_train_flops_per_position * processed == oracle["denseReestimate"]
        assert budget.causal_train_flops_per_position * processed == oracle["idealReestimate"]
        historical.append(
            {
                "id": run["id"],
                "processedPositions": processed,
                "supervisedPositions": supervised,
                "legacyRecordedEstimate": run["budget"]["trainFlopsEstimate"],
                "derivedDenseEstimate": budget.dense_train_flops_per_position * processed,
                "derivedCausalEstimate": budget.causal_train_flops_per_position * processed,
            }
        )
    print(json.dumps({"case": "O-04 historical reestimate, no training or new measurement", "runs": historical}))


def test_matching_uses_dense_estimator_at_planned_width():
    config = TINY.with_(context=48)
    assert match_variants(config, "flops", actual_n=7) != match_variants(config, "flops")
    named = match_variants(config, "flops", actual_n=7)
    reference = estimate_budget(named["D_loop_moe"][0], 7).dense_train_flops_per_position
    for c, error in named.values():
        assert error == (estimate_budget(c, 7).dense_train_flops_per_position - reference) / reference


def test_ablate_cli_protects_historical_data_and_resolves_links(tmp_path):
    history = ROOT / CASES["O-04"]["inputs"]["sourcePaths"][0]
    link = tmp_path / "linked-history.json"
    link.symlink_to(history)
    sidecar_link = tmp_path / "new.budget-ledger.json"
    sidecar_link.symlink_to(history)
    for path in (history, link, tmp_path / "new.json"):
        with pytest.raises(ValueError, match="历史消融归档为只读"):
            main(["ablate", "--out", str(path)])
