import pytest
import torch

from looplab.moe import SparseMoE
from looplab.router import TopKRouter


@pytest.mark.parametrize("k,mode", [(2, "renorm"), (1, "raw"), (3, "renorm")])
def test_sparse_dispatch_matches_dense_reference(k, mode):
    moe = SparseMoE(8, 16, 4, k, mode).double()
    x = torch.randn(3, 5, 8, dtype=torch.float64)
    y = moe(x)
    torch.testing.assert_close(y, moe.dense_reference(x))
    assert y.shape == x.shape


def test_only_selected_experts_receive_tokens():
    moe = SparseMoE(8, 16, 4, 2)
    calls = [0] * 4
    for e, expert in enumerate(moe.experts):
        expert.register_forward_hook(lambda mod, inp, out, e=e: calls.__setitem__(e, calls[e] + inp[0].shape[0]))
    x = torch.randn(2, 6, 8)
    moe(x)
    counts = moe.last.counts.tolist()
    assert calls == counts == moe.last_tokens_per_expert
    assert sum(calls) == 2 * 6 * 2  # M·k 次，而不是 M·E


def test_weights_and_load_statistics():
    r = TopKRouter(8, 4, 2)(torch.randn(10, 8))
    torch.testing.assert_close(r.weights.sum(-1), torch.ones(10))
    assert int(r.counts.sum()) == 20
    assert r.balance_loss.item() > 0
    with pytest.raises(ValueError):
        TopKRouter(8, 4, 5)


def test_top1_renorm_gives_router_no_lm_gradient_but_raw_does():
    torch.manual_seed(1)
    x = torch.randn(4, 6, 8, dtype=torch.float64)
    grads = {}
    for mode in ["renorm", "raw"]:
        torch.manual_seed(2)
        moe = SparseMoE(8, 16, 4, 1, mode).double()
        moe(x).pow(2).sum().backward()  # 只用“任务损失”，不加负载均衡项
        grads[mode] = moe.router.proj.weight.grad.abs().sum().item()
    # 解析上 d(p/p)/dz ≡ 0；浮点下只剩舍入噪声（float64 约 1e-16 量级）
    assert grads["renorm"] < 1e-12 * grads["raw"]
    assert grads["raw"] > 1e-3


def test_top2_renorm_router_gets_gradient():
    moe = SparseMoE(8, 16, 4, 2)
    moe(torch.randn(4, 6, 8)).pow(2).sum().backward()
    assert moe.router.proj.weight.grad.abs().sum() > 0
