import json
import math
import random
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import torch

from looplab.config import TINY
from looplab.data import TaskDataV2, TrainingBatch
from looplab.evaluation import Nll, evaluate_nll, evaluate_prompts, greedy_trace
from looplab.model import IGNORE_INDEX, LoopLM
from looplab.train import estimate_step

ORACLE = {
    row["id"]: row
    for row in json.loads((Path(__file__).resolve().parents[2] / "fixtures/science-contract-oracles.json").read_text())[
        "cases"
    ]
}
CPU = torch.device("cpu")


class NllModel(torch.nn.Module):
    def forward(self, x):
        random.random()
        np.random.random()
        torch.rand(1)
        shape = x.shape
        logits = torch.stack((torch.zeros(shape, dtype=torch.float64), torch.log(torch.expm1(x.double()))), dim=-1)
        return SimpleNamespace(logits=logits)


def test_o08_token_weighted_ce_and_rng_and_mode(capsys):
    case = ORACLE["O-08"]
    batches = [
        TrainingBatch(
            torch.full((1, row["supervisedPositions"]), row["meanNll"]),
            torch.zeros((1, row["supervisedPositions"]), dtype=torch.long),
        )
        for row in case["inputs"]["batches"]
    ]
    model = NllModel().eval()
    python, numpy, torch_cpu = random.getstate(), np.random.get_state(), torch.get_rng_state()
    actual = evaluate_nll(model, batches, CPU)
    expected = case["expected"]
    assert actual.total == expected["totalNll"]
    assert actual.positions == expected["totalSupervised"]
    assert actual.loss == expected["weightedValLoss"]
    assert actual.record()["perplexity"] == expected["perplexity"]
    assert not model.training
    assert random.getstate() == python
    np.testing.assert_equal(np.random.get_state(), numpy)
    assert torch.equal(torch.get_rng_state(), torch_cpu)
    print(json.dumps(actual.record()))
    assert "1.25" in capsys.readouterr().out


@pytest.mark.parametrize(
    ("batch", "message"),
    [
        (TrainingBatch(torch.tensor([[1]]), torch.tensor([[IGNORE_INDEX]])), "监督"),
        (TrainingBatch(torch.tensor([[10_000]]), torch.tensor([[0]])), "有限"),
    ],
)
def test_o13_invalid_evaluation(batch, message):
    model = NllModel().train()
    with pytest.raises(ValueError, match=message):
        evaluate_nll(model, [batch], CPU)
    assert model.training


def test_o13_ppl_overflow():
    with pytest.raises(ValueError, match="perplexity"):
        Nll(10_000, 1)


class ScriptedDecoder(torch.nn.Module):
    def __init__(self, tokens, context=10):
        super().__init__()
        self.config = SimpleNamespace(context=context)
        self.tokens = iter(tokens)
        self.calls = []

    def forward(self, prefix):
        self.calls.append(prefix.tolist()[0])
        token = next(self.tokens)
        logits = torch.zeros((*prefix.shape, 100))
        logits[0, -1, token] = 2
        return SimpleNamespace(logits=logits)


def test_o11_actual_greedy_control_flow():
    case = ORACLE["O-11"]
    inputs, expected = case["inputs"], case["expected"]
    for events, exact, reason in zip(
        inputs["candidateGeneratedIds"],
        expected["exactMatch"],
        ["correct_eos", "early_eos", "extra_output", "missing_eos", "illegal_token"],
        strict=True,
    ):
        decoder = ScriptedDecoder(events).train()
        trace = greedy_trace(
            decoder,
            inputs["promptIds"],
            inputs["answerIds"],
            eos_id=inputs["eosId"],
            valid_output_ids=frozenset(inputs["validOutputIds"]),
            max_new_tokens=len(events),
            device=CPU,
        )
        assert trace["stopReason"] == reason
        assert trace["exactMatch"] == exact
        assert decoder.calls[0] == inputs["promptIds"]
        assert decoder.calls == [inputs["promptIds"] + events[:i] for i in range(len(trace["generatedIds"]))]
        assert decoder.training
    for i, count in enumerate(expected["rowStopAfterNewTokenCount"], 1):
        example = inputs["batchExample"]
        answer = example[f"row{i}Answer"]
        decoder = ScriptedDecoder(example[f"row{i}Events"]).eval()
        trace = greedy_trace(
            decoder,
            list(range(2, 2 + i)),
            answer,
            eos_id=inputs["eosId"],
            valid_output_ids=frozenset(inputs["validOutputIds"]),
            max_new_tokens=8,
            device=CPU,
        )
        assert len(trace["generatedIds"]) == count
        assert trace["exactMatch"] and not decoder.training


def test_decode_overflow_never_truncates_prefix():
    for prompt, expected_calls in [([2, 3], [[2, 3]]), ([2, 3, 4], [])]:
        decoder = ScriptedDecoder([7, 1], context=2)
        trace = greedy_trace(
            decoder,
            prompt,
            [7],
            eos_id=1,
            valid_output_ids=frozenset({1, 7}),
            max_new_tokens=2,
            device=CPU,
        )
        assert trace["stopReason"] == "context_overflow" and not trace["exactMatch"]
        assert decoder.calls == expected_calls


def test_actual_model_pad_equivalence_and_processed_expert_rows():
    c = TINY.with_(d=8, heads=2, f=16, context=8)
    torch.manual_seed(9)
    model = LoopLM(c).double()
    x = torch.tensor([[2, 3, 5]])
    y = torch.tensor([[IGNORE_INDEX, 5, 1]])
    x_padded = torch.cat((x, torch.zeros((1, 5), dtype=torch.long)), dim=1)
    y_padded = torch.cat((y, torch.full((1, 5), IGNORE_INDEX)), dim=1)
    keep = torch.arange(8).unsqueeze(0) < 3
    plain = model(x, y, valid_input_mask=torch.ones_like(x, dtype=torch.bool))
    padded = model(x_padded, y_padded, valid_input_mask=keep)
    torch.testing.assert_close(plain.logits, padded.logits[:, :3], rtol=0, atol=1e-12)
    torch.testing.assert_close(plain.balance_loss, padded.balance_loss, rtol=0, atol=1e-12)
    for (_, a), (_, b) in zip(plain.routes, padded.routes, strict=True):
        assert a.counts.sum() == 3 * c.k
        assert b.counts.sum() == 8 * c.k
        assert torch.equal(a.counts, b.valid_statistics(keep)[0])
    small = estimate_step(c, TrainingBatch(x, y), 1)
    large = estimate_step(c, TrainingBatch(x_padded, y_padded, keep), 1)
    assert small["nonPadPositions"] == large["nonPadPositions"] == 3
    assert large["processedPositions"] == 8
    assert large["trainDenseMatmulEstimate"] > small["trainDenseMatmulEstimate"]
    with pytest.raises(ValueError, match="非空"):
        model(x, y, valid_input_mask=torch.zeros_like(x, dtype=torch.bool))


def test_real_generation_uses_versioned_split_and_keeps_diagnostic():
    data = TaskDataV2("add", 18)
    torch.manual_seed(5)
    model = LoopLM(TINY.with_(context=18, d=8, f=16, heads=2)).train()
    report = evaluate_prompts(model, data, "test")
    assert model.training
    assert report["dataFingerprint"] == data.fingerprints["dataFingerprint"]
    assert report["splitFingerprint"] == data.fingerprints["testFingerprint"]
    assert report["sampleCount"] == len(data.samples("test"))
    assert any(len(row["answerIds"]) > 1 for row in report["traces"])
    assert sum(row["successCount"] for row in report["groups"]) == report["successCount"]
    assert sum(row["teacherForcedSuccessCount"] for row in report["groups"]) == report["teacherForcedSuccessCount"]
    assert all(
        row["exactMatch"] == (row["generatedIds"] == [*row["answerIds"], data.tok.eos_id]) for row in report["traces"]
    )
    assert math.isfinite(report["sampleCount"])
