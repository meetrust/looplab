import json
from pathlib import Path

import jsonschema
import torch

from looplab.ablation import match_variants, run_ablation
from looplab.config import DENSE_MATMUL_ESTIMATOR, TINY, ModelConfig, count_parameters, estimate_budget
from looplab.data import CorpusData, TaskData
from looplab.model import LoopLM, variants
from looplab.tasks import TASKS, balanced
from looplab.train import TrainConfig, load_model, train

ROOT = Path(__file__).resolve().parents[2]
SMOKE = TINY.with_(context=48)


def test_four_architectures_instantiate_and_run():
    for name, c in variants(SMOKE).items():
        m = LoopLM(c)
        out = m(torch.randint(0, c.vocab, (2, 10)), torch.randint(0, c.vocab, (2, 10)))
        assert torch.isfinite(out.loss), name
        assert (out.balance_loss is None) == (c.ffn == "dense")


def test_training_reduces_loss_and_checkpoint_round_trip(tmp_path):
    data = TaskData("vartrack", SMOKE.context)
    t = TrainConfig(steps=40, batch_size=16, eval_every=20, eval_batches=2, seed=0)
    res = train(SMOKE, data, t, checkpoint=tmp_path / "m.pt")
    assert res.history.train_loss[-1] < res.history.train_loss[0]
    assert res.history.val_loss[19] is not None and res.history.val_loss[0] is None
    loaded = load_model(tmp_path / "m.pt")
    x, _ = data.sample((2,), 4, torch.Generator().manual_seed(1))
    res.model.eval()
    torch.testing.assert_close(loaded(x).logits, res.model(x).logits)


def test_resume_continues_deterministically(tmp_path):
    data = TaskData("parens", SMOKE.context)
    full = train(SMOKE, data, TrainConfig(steps=12, batch_size=8, eval_every=100, seed=3))
    train(
        SMOKE,
        data,
        TrainConfig(steps=12, batch_size=8, eval_every=100, seed=3),
        checkpoint=tmp_path / "a.pt",
        stop_after=6,
    )
    resumed = train(SMOKE, data, TrainConfig(steps=12, batch_size=8, eval_every=100, seed=3), resume=tmp_path / "a.pt")
    torch.testing.assert_close(
        torch.tensor(resumed.history.train_loss), torch.tensor(full.history.train_loss), rtol=1e-4, atol=1e-4
    )


def test_generate_and_corpus_smoke():
    data = CorpusData.default(context=32)
    c = TINY.with_(vocab=data.tok.vocab_size, context=32)
    res = train(c, data, TrainConfig(steps=5, batch_size=4, eval_every=5, eval_batches=1))
    idx = torch.tensor([data.tok.encode("注意")])
    out = res.model.generate(idx, 10, temperature=0.8, generator=torch.Generator().manual_seed(0))
    assert out.shape == (1, 12)
    assert isinstance(data.tok.decode(out[0].tolist()), str)


def test_tasks_are_correct():
    import random

    rng = random.Random(0)
    for _ in range(50):
        p, a = TASKS["parens"].make(rng, 8)
        assert a == ("Y" if balanced(p[:-1]) else "N")
        p, a = TASKS["add"].make(rng, 2)
        x, y = p[:-1].split("+")
        assert int(a) == int(x) + int(y)


def test_budget_matching_reports_errors():
    def dense_budget(c: ModelConfig) -> int:
        return estimate_budget(c, SMOKE.context).dense_train_flops_per_position

    for mode, metric in [("params", count_parameters), ("flops", dense_budget)]:
        m = match_variants(SMOKE, mode)
        ref = metric(m["D_loop_moe"][0])
        for name, (c, err) in m.items():
            assert abs((metric(c) - ref) / ref - err) < 1e-12
            assert abs(err) < 0.1, (mode, name, err)


def test_ablation_bundle_matches_shared_json_schema():
    ledgers = []
    bundle = run_ablation(
        "vartrack",
        SMOKE,
        TrainConfig(steps=4, batch_size=4, eval_every=2, eval_batches=1),
        seeds=[0],
        match="params",
        only=["A_dense", "D_loop_moe"],
        log=False,
        budget_ledgers=ledgers,
    )
    schema = json.loads((ROOT / "fixtures/schema/experiment-bundle.schema.json").read_text())
    jsonschema.validate(json.loads(json.dumps(bundle)), schema)
    d = next(r for r in bundle["runs"] if r["variant"] == "D_loop_moe")
    ledger = next(r["trainingBudget"] for r in ledgers if r["id"] == d["id"])
    totals = ledger["segment"]["totals"]
    assert totals["processedPositions"] == 4 * 4 * SMOKE.context
    assert totals["supervisedPositions"] == d["budget"]["trainTokens"] == 4 * 4 * 2
    assert d["budget"]["trainFlopsEstimate"] == totals["trainDenseMatmulEstimate"]
    assert d["budget"]["flopsFormula"].startswith(DENSE_MATMUL_ESTIMATOR)
    assert d["gates"] is not None and len(d["gates"]["meanBeta"]) == SMOKE.T
    assert d["routing"] is not None and len(d["routing"]["layers"]) == SMOKE.prelude + SMOKE.core * SMOKE.T + SMOKE.coda


def test_teaching_modules_mlp_and_bigram():
    from looplab.bigram import BigramLM
    from looplab.mlp import TinyMLP, fit_mlp, manual_grads

    x, y = torch.randn(8, 3), torch.randn(8, 2)
    model = TinyMLP(3, 16, 2)
    ((model(x) - y) ** 2).mean().backward()
    g = manual_grads(x, y, model)
    for name, p in model.named_parameters():
        torch.testing.assert_close(g[name], p.grad)
    _, losses = fit_mlp(torch.randn(32, 2), torch.randn(32, 1), steps=200)
    assert losses[-1] < losses[0]
    lm = BigramLM(10)
    idx = torch.randint(0, 10, (2, 6))
    logits, loss = lm(idx, idx)
    assert logits.shape == (2, 6, 10) and loss is not None
    assert lm.generate(idx[:, :1], 4).shape == (2, 5)
