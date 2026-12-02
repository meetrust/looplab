"""Fixed independent inputs/expectations from LoopLab_Scientific_Oracles.json."""

import copy
import json
from pathlib import Path

import pytest
import torch
import torch.nn.functional as F
from torch import nn

from looplab.config import ModelConfig, block_params, count_parameters, executed_params_per_token, train_flops_per_token
from looplab.model import IGNORE_INDEX, LoopLM
from looplab.moe import SparseMoE
from looplab.router import TopKRouter

ORACLE = json.loads((Path(__file__).resolve().parents[2] / "fixtures/science-contract-oracles.json").read_text())
CASES = {case["id"]: case for case in ORACLE["cases"]}
ALIASES = {"tieEmbeddings": "tie_embeddings", "fixedBeta": "fixed_beta", "routeMode": "route_mode"}
TOLERANCE = {"rtol": 1e-9, "atol": 1e-9}


def _config(values: dict) -> ModelConfig:
    return ModelConfig(**{ALIASES.get(key, key): value for key, value in values.items()})


def _small() -> ModelConfig:
    return _config(CASES["O-02"]["inputs"]["config"])


def test_o01_reference_parameter_identity_and_legacy_triangle():
    case = CASES["O-01"]
    cfg = _config(case["inputs"]["config"])
    want = case["expected"]
    model = LoopLM(cfg)
    total = sum(p.numel() for p in model.parameters())
    print(json.dumps({"case": "O-01", "actualTotalParams": total, "actualLegacyTriangle": train_flops_per_token(cfg)}))
    assert model.embed.weight is model.head.weight
    assert total == model.num_parameters() == count_parameters(cfg) == want["totalParams"]
    assert cfg.prelude + cfg.core + cfg.coda == want["independentBlocks"]
    assert cfg.effective_depth == want["effectiveDepth"]
    assert block_params(cfg) == want["blockParams"]
    assert sum(p.numel() for p in model.loop.gates.parameters()) == want["gateParams"]
    assert train_flops_per_token(cfg) == want["trainIdealCausalMatmulFlopsPerPositionEstimate"]


@pytest.mark.parametrize("case_id", ["O-01", "O-02"])
def test_handwritten_matmul_budgets(case_id):
    from looplab.config import estimate_budget

    case = CASES[case_id]
    cfg = _config(case["inputs"]["config"])
    n = case["inputs"]["actualN"]
    want = case["expected"]
    budget = estimate_budget(cfg, n)
    print(json.dumps({"case": case_id, "budget": vars(budget)}))
    assert budget.actual_n == n
    assert budget.dense_forward_flops_per_position == want["forwardDenseMatmulFlopsPerPosition"]
    assert budget.causal_forward_flops_per_position == want["forwardIdealCausalMatmulFlopsPerPosition"]
    assert budget.dense_train_flops_per_position == want["trainDenseMatmulFlopsPerPositionEstimate"]
    assert budget.causal_train_flops_per_position == want["trainIdealCausalMatmulFlopsPerPositionEstimate"]
    assert budget.weight_bytes_fp32 == want["totalParams"] * 4
    assert budget.weight_bytes_bf16 == want["totalParams"] * 2
    assert budget.train_state_bytes_fp32 == want["totalParams"] * 16
    assert budget.kv_cache_bytes_per_position_bf16 == 4 * cfg.d * want["effectiveDepth"]

    if case_id == "O-02":
        b = case["inputs"]["batchSize"]
        assert budget.linear_flops_per_block_per_position == want["linearFlopsPerBlockPerPosition"]
        assert budget.dense_attention_flops_per_block_per_position == want["denseAttentionFlopsPerBlockPerPosition"]
        assert (
            budget.causal_attention_flops_per_block_per_position == want["idealCausalAttentionFlopsPerBlockPerPosition"]
        )
        assert budget.learned_gate_flops_per_position == want["learnedGateMatmulFlopsPerPosition"]
        assert budget.head_flops_per_position == want["headMatmulFlopsPerPosition"]
        assert b * n * budget.dense_train_flops_per_position == want["trainDenseStepEstimate"]
        assert b * n * budget.causal_train_flops_per_position == want["trainIdealCausalStepEstimate"]


@pytest.mark.parametrize("case_index", range(4))
def test_o05_real_parameter_and_module_identity(case_index):
    case = CASES["O-05"]
    overrides = dict(case["inputs"]["configOverrides"][case_index])
    n = overrides.pop("actualN")
    cfg = _config({**case["inputs"]["baseConfig"], **overrides})
    want = case["expected"]["cases"][case_index]
    model = LoopLM(cfg).double()
    core_calls = []
    head_shapes = []
    core = model.loop.core[0]
    core.attn.q.register_forward_hook(
        lambda m, i, o: core_calls.append((m is core.attn.q, m.weight is core.attn.q.weight))
    )
    model.head.register_forward_hook(lambda m, i, o: head_shapes.append((list(i[0].shape), list(o.shape))))
    with torch.no_grad():
        model(torch.zeros((2, n), dtype=torch.long))
    print(
        json.dumps(
            {
                "case": "O-05",
                "index": case_index,
                "referenceN": n,
                "actualParameterCount": model.num_parameters(),
                "coreProjectionCalls": core_calls,
                "headShapes": head_shapes,
            }
        )
    )
    assert model.num_parameters() == count_parameters(cfg) == want["totalParams"]
    assert cfg.effective_depth == want["effectiveDepth"]
    assert (model.embed.weight is model.head.weight) is cfg.tie_embeddings
    assert core_calls == [(True, True)] * cfg.T
    assert head_shapes == [([2, n, cfg.d], [2, n, cfg.vocab])]
    if cfg.gate == "fixed":
        assert model.loop.gates is None
        assert len(core_calls) == want["coreBlockExecutionCount"]
    else:
        assert len({id(gate.proj.weight) for gate in model.loop.gates}) == cfg.T

    stack = cfg.with_(prelude=0, core=cfg.effective_depth, coda=0, T=1, gate="fixed")
    unshared = LoopLM(stack)
    assert len({id(block.attn.q.weight) for block in unshared.loop.core}) == cfg.effective_depth
    assert unshared.num_parameters() == count_parameters(stack)


@pytest.mark.parametrize("case_index", range(4))
def test_o05_matmul_budget_boundaries(case_index):
    from looplab.config import estimate_budget

    case = CASES["O-05"]
    overrides = dict(case["inputs"]["configOverrides"][case_index])
    n = overrides.pop("actualN")
    cfg = _config({**case["inputs"]["baseConfig"], **overrides})
    want = case["expected"]["cases"][case_index]
    budget = estimate_budget(cfg, n)
    assert budget.dense_train_flops_per_position == want["trainDensePerPositionEstimate"]
    assert budget.causal_train_flops_per_position == want["trainIdealPerPositionEstimate"]


@pytest.mark.parametrize("row_index", range(4))
def test_o06_top_k_exact_ties_and_near_ties(row_index):
    case = CASES["O-06"]
    row = case["inputs"]["rows"][row_index]
    want = case["expected"]
    router = TopKRouter(1, len(row["logits"]), row["k"], row["mode"]).double()
    with torch.no_grad():
        router.proj.weight[:, 0] = torch.tensor(row["logits"], dtype=torch.float64)
    route = router(torch.ones((1, 1), dtype=torch.float64))
    selected = route.indices[0].tolist()
    print(json.dumps({"case": "O-06", "index": row_index, "actualExpertIds": selected}))
    assert selected == want["selectedExpertIds"][row_index]
    if row_index == 0:
        uniform = want["uniformTop2"]
        assert route.probs[0].tolist() == uniform["probs"]
        assert route.weights[0].tolist() == uniform["weights"]
        assert route.counts.tolist() == uniform["counts"]
        assert (route.counts / row["k"]).tolist() == uniform["slotFractions"]
        assert route.balance_loss.item() == uniform["balanceLoss"]
    if row_index == 2:
        assert route.weights[0, 0].item() == want["uniformTop1RawWeight"]


def test_o06_top_k_exact_cutoff_tie():
    router = TopKRouter(1, 4, 2).double()
    with torch.no_grad():
        router.proj.weight[:, 0] = torch.tensor([0.0, 0.0, 2.0, 0.0], dtype=torch.float64)
    selected = router(torch.ones((1, 1), dtype=torch.float64)).indices[0].tolist()
    print(json.dumps({"case": "O-06 supplementary cutoff tie", "actualExpertIds": selected}))
    # Expert 2 has exp(2) times the probability of each of the tied experts 0/1/3.
    assert selected == [2, 0]


class _OracleExpert(nn.Module):
    def __init__(self, number: int) -> None:
        super().__init__()
        self.number = number
        self.call_rows = []

    def forward(self, h):
        self.call_rows.append(h.shape[0])
        token_number = 1 + h[:, 1]
        return torch.stack([torch.full_like(token_number, self.number + 1), token_number], dim=1)


def _o07_sparse() -> tuple[SparseMoE, torch.Tensor, dict]:
    case = CASES["O-07"]
    inputs, want = case["inputs"], case["expected"]
    probabilities = torch.tensor(inputs["probabilityRows"], dtype=torch.float64)
    sparse = SparseMoE(2, 4, probabilities.size(-1), inputs["k"], inputs["mode"]).double()
    with torch.no_grad():
        sparse.router.proj.weight.copy_(probabilities.log().T)
    return sparse, torch.eye(2, dtype=torch.float64), want


def test_o07_sparse_dispatch_and_weighted_output():
    sparse, rows, want = _o07_sparse()
    sparse.experts = nn.ModuleList(_OracleExpert(e) for e in range(len(sparse.experts)))
    output = sparse(rows)
    route = sparse.last
    call_rows = [e.call_rows for e in sparse.experts]
    print(
        json.dumps(
            {
                "case": "O-07",
                "actualExpertCallRows": call_rows,
                "actualExpertIds": route.indices.tolist(),
                "actualOutputs": output.tolist(),
            }
        )
    )
    assert route.indices.tolist() == want["indices"]
    assert route.counts.tolist() == want["counts"]
    assert sparse.last_tokens_per_expert == want["counts"]
    assert sum(map(sum, call_rows)) == want["selectedTokenExpertAssignments"]
    assert len(sparse.experts) * len(rows) == want["denseAssignments"]
    assert route.balance_loss.item() == pytest.approx(want["balanceLoss"], abs=1e-9)
    for actual, expected in (
        (route.weights, want["weights"]),
        (route.counts.to(rows.dtype) / route.indices.numel(), want["slotFractions"]),
        (route.probs.mean(0), want["pBar"]),
        (output, want["weightedOutputs"]),
    ):
        torch.testing.assert_close(actual, torch.tensor(expected, dtype=torch.float64), **TOLERANCE)


def test_o07_sparse_gradients_match_independent_dense_expression():
    sparse, rows, want = _o07_sparse()
    full = copy.deepcopy(sparse)
    actual_rows = rows.clone().requires_grad_()
    dense_rows = rows.clone().requires_grad_()
    actual = sparse(actual_rows)
    torch.testing.assert_close(actual, sparse.dense_reference(actual_rows), **TOLERANCE)

    # Fixed independent oracle IDs give the dense derivative inside each Top-K region.
    p = (dense_rows @ full.router.proj.weight.T).softmax(-1)
    oracle_ids = torch.tensor(want["indices"])
    selected = p.gather(-1, oracle_ids)
    weights = torch.zeros_like(p).scatter(-1, oracle_ids, selected / selected.sum(-1, keepdim=True))
    expert_outputs = torch.stack(
        [(F.silu(dense_rows @ e.gate.weight.T) * (dense_rows @ e.up.weight.T)) @ e.down.weight.T for e in full.experts],
        dim=1,
    )
    dense = (weights.unsqueeze(-1) * expert_outputs).sum(1)
    torch.testing.assert_close(actual, dense, **TOLERANCE)
    actual_gradients = torch.autograd.grad(actual.square().sum(), (actual_rows, *sparse.parameters()))
    dense_gradients = torch.autograd.grad(dense.square().sum(), (dense_rows, *full.parameters()))
    for actual_grad, dense_grad in zip(actual_gradients, dense_gradients, strict=True):
        torch.testing.assert_close(actual_grad, dense_grad, rtol=1e-10, atol=1e-12)


O13_INVALID = [
    *CASES["O-13"]["inputs"]["invalidOverrides"],
    {"ffn": "other"},
    {"tieEmbeddings": 1},
    {"fixedBeta": float("nan")},
    {"balance_coef": float("inf")},
    {"balance_coef": -1},
    {"rope_base": float("-inf")},
    {"rope_base": 0},
    {"rope_base": True},
    {"d": 2**53},
    {"d": 8.0},
]


@pytest.mark.parametrize("override", O13_INVALID, ids=[str(entry) for entry in O13_INVALID])
def test_o13_invalid_model_config_has_diagnostic(override):
    field = next(iter(override))
    with pytest.raises(ValueError, match=ALIASES.get(field, field)):
        _config({**CASES["O-13"]["inputs"]["baseConfig"], **override})


@pytest.mark.parametrize("bad_n", [False, 0, 6, 2.5, float("nan"), float("inf")])
def test_o13_budget_rejects_bad_actual_length(bad_n):
    from looplab.config import estimate_budget

    with pytest.raises(ValueError, match="actual_n"):
        estimate_budget(_small(), bad_n)


def test_o13_budget_and_params_reject_unsafe_result():
    from looplab.config import estimate_budget

    with pytest.raises(ValueError, match="安全整数"):
        count_parameters(_small().with_(f=2**52))
    with pytest.raises(ValueError, match="安全整数"):
        executed_params_per_token(_small().with_(T=2**52))
    with pytest.raises(ValueError, match="安全整数"):
        estimate_budget(_small().with_(T=2**52), 1)


@pytest.mark.parametrize(
    "tokens,targets,diagnostic",
    [
        ([[0, 1]], [[IGNORE_INDEX, IGNORE_INDEX]], "监督"),
        ([[0, 1]], [1, 2], "形状"),
        ([[0, 1]], [[16, 2]], "目标 token ID"),
        ([[0, 1]], [[-1, 2]], "目标 token ID"),
        ([[0, 16]], None, "输入 token ID"),
        ([[0, 1, 2, 3, 4, 5]], None, "N ≤"),
    ],
)
def test_o13_model_rejects_invalid_input(tokens, targets, diagnostic):
    model = LoopLM(_small())
    with pytest.raises(ValueError, match=diagnostic):
        model(torch.tensor(tokens), torch.tensor(targets) if targets is not None else None)


@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf")])
def test_o13_router_rejects_nonfinite_logits(value):
    router = TopKRouter(1, 2, 1).double()
    with torch.no_grad():
        router.proj.weight.fill_(1)
    with pytest.raises(ValueError, match="有限数"):
        router(torch.tensor([[value]], dtype=torch.float64))
