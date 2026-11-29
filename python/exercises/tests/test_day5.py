import copy

import torch
from torch import nn

from .conftest import load

m = load("day5_loop")
D = 8


def block():
    return nn.Sequential(nn.Linear(D, D), nn.Tanh())


def test_day5_core_reused_and_params_independent_of_T():
    core = m.LoopCore(block, 2, 3, D)
    ids = []
    for b in core.core:
        b.register_forward_hook(lambda mod, i, o: ids.append(id(mod)))
    core(torch.randn(2, 4, D))
    assert len(ids) == 6 and len(set(ids)) == 2
    n = lambda T: sum(p.numel() for p in m.LoopCore(block, 2, T, D).parameters())  # noqa: E731
    assert n(5) - n(3) == 2 * (2 * D + 1)


def test_day5_shared_grad_equals_sum_of_unrolled_copies():
    torch.manual_seed(0)
    core = m.LoopCore(block, 1, 3, D).double()
    x = torch.randn(2, 4, D, dtype=torch.float64)
    core(x).pow(2).sum().backward()
    copies = [copy.deepcopy(core.core) for _ in range(3)]
    s = x
    for r, cp in enumerate(copies):
        cand = cp[0](s)
        s = s + core.gates[r](s) * (cand - s)
    s.pow(2).sum().backward()
    for name, p in core.core.named_parameters():
        torch.testing.assert_close(p.grad, sum(dict(cp.named_parameters())[name].grad for cp in copies))


def test_day5_fixed_gate_boundaries():
    x = torch.randn(2, 4, D)
    torch.testing.assert_close(m.LoopCore(block, 1, 3, D, "fixed", 0.0)(x), x)
    one = m.LoopCore(block, 1, 3, D, "fixed", 1.0)
    torch.testing.assert_close(one(x), one.core[0](one.core[0](one.core[0](x))))
