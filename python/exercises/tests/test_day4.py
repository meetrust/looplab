import pytest
import torch

from .conftest import load

m = load("day4_moe")


def dense_reference(moe, x):
    h = x.reshape(-1, x.shape[-1])
    _, idx, w, _, _ = moe.router(h)
    g = torch.zeros(h.shape[0], len(moe.experts), dtype=h.dtype).scatter(1, idx, w)
    return (g.unsqueeze(-1) * torch.stack([e(h) for e in moe.experts], 1)).sum(1).reshape(x.shape)


@pytest.mark.parametrize("k,mode", [(2, "renorm"), (1, "raw")])
def test_day4_sparse_equals_dense_reference(k, mode):
    moe = m.SparseMoE(8, 16, 4, k, mode).double()
    x = torch.randn(2, 5, 8, dtype=torch.float64)
    torch.testing.assert_close(moe(x), dense_reference(moe, x))


def test_day4_only_selected_tokens_reach_experts():
    moe = m.SparseMoE(8, 16, 4, 2)
    seen = [0] * 4
    for e, ex in enumerate(moe.experts):
        ex.register_forward_hook(lambda mod, i, o, e=e: seen.__setitem__(e, seen[e] + i[0].shape[0]))
    x = torch.randn(3, 4, 8)
    moe(x)
    _, _, _, counts, bal = moe.router(x.reshape(-1, 8))
    assert seen == counts.tolist()
    assert sum(seen) == 12 * 2
    assert bal.item() > 0


def test_day4_router_weights_and_balance_at_uniform():
    r = m.TopKRouter(4, 4, 4)
    torch.nn.init.zeros_(r.proj.weight)
    _probs, _idx, w, _counts, bal = r(torch.randn(6, 4))
    torch.testing.assert_close(w.sum(-1), torch.ones(6))
    assert abs(bal.item() - 1.0) < 1e-6


def test_day4_exact_cutoff_tie_uses_lower_expert_id():
    r = m.TopKRouter(1, 4, 2).double()
    with torch.no_grad():
        r.proj.weight[:, 0] = torch.tensor([0.0, 0.0, 2.0, 0.0], dtype=torch.float64)
    _, indices, _, _, _ = r(torch.ones((1, 1), dtype=torch.float64))
    assert indices.tolist() == [[2, 0]]
