import copy

import torch

from looplab.config import TINY, ModelConfig, count_parameters
from looplab.model import LoopLM
from looplab.recurrent import LoopCore

DENSE = TINY.with_(ffn="dense")


def test_core_blocks_are_the_same_objects_every_round():
    core = LoopCore(DENSE)
    seen = []
    for b in core.core:
        b.register_forward_hook(lambda m, i, o: seen.append(id(m)))
    core(torch.randn(2, 5, DENSE.d))
    assert len(seen) == DENSE.core * DENSE.T
    assert len(set(seen)) == DENSE.core  # 同一对象被复用


def test_shared_gradient_equals_sum_over_unrolled_copies():
    torch.manual_seed(0)
    c = DENSE.with_(T=3)
    loop = LoopCore(c).double()
    x = torch.randn(2, 5, c.d, dtype=torch.float64)
    loop(x).pow(2).mean().backward()
    # 展开：每轮一份独立拷贝，前向数值相同；共享参数的梯度 = 各拷贝梯度之和
    copies = [copy.deepcopy(loop.core) for _ in range(c.T)]
    for cp in copies:
        cp.zero_grad()
    s = x
    for r in range(c.T):
        cand = s
        for blk in copies[r]:
            cand = blk(cand)
        beta = loop.gates[r](s)
        s = s + beta * (cand - s)
    s.pow(2).mean().backward()
    shared = dict(loop.core.named_parameters())
    for name, p in shared.items():
        total = sum(dict(cp.named_parameters())[name].grad for cp in copies)
        torch.testing.assert_close(p.grad, total)


def test_fixed_gate_boundaries():
    x = torch.randn(2, 5, DENSE.d)
    zero = LoopCore(DENSE.with_(gate="fixed", fixed_beta=0.0))
    torch.testing.assert_close(zero(x), x)  # β ≡ 0：S_T = S_0
    one = LoopCore(DENSE.with_(gate="fixed", fixed_beta=1.0))
    expect = x
    for _ in range(DENSE.T):
        expect = one.step(expect)
    torch.testing.assert_close(one(x), expect)  # β ≡ 1：直接迭代核心


def test_gate_is_per_token_scalar_broadcast_over_hidden_dim():
    core = LoopCore(DENSE)
    core.record = True
    core(torch.randn(2, 5, DENSE.d))
    assert len(core.betas) == DENSE.T
    assert core.betas[0].shape == (2, 5, 1)
    assert ((core.betas[0] > 0) & (core.betas[0] < 1)).all()


def test_gradient_flows_through_all_rounds_to_embedding():
    m = LoopLM(TINY)
    idx = torch.randint(0, TINY.vocab, (2, 8))
    m(idx, idx).loss.backward()
    assert m.embed.weight.grad.abs().sum() > 0
    for g in m.loop.gates:
        assert g.proj.weight.grad.abs().sum() > 0


def test_parameter_count_is_deduplicated_and_independent_of_T():
    for T in (1, 2, 4):
        c = TINY.with_(T=T)
        m = LoopLM(c)
        assert m.num_parameters() == count_parameters(c)
    a, b = LoopLM(TINY.with_(T=2)), LoopLM(TINY.with_(T=4))
    assert b.num_parameters() - a.num_parameters() == 2 * (2 * TINY.d + 1)  # 只多两组门控


def test_reference_config_count():
    m = LoopLM(ModelConfig())
    assert m.num_parameters() == count_parameters(ModelConfig()) == 8_396_034
    assert ModelConfig().effective_depth == 6
