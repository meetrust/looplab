import torch

from looplab.mlp import TinyMLP

from .conftest import load

m = load("day1_mlp")


def test_day1_manual_grads_match_autograd():
    x, y = torch.randn(8, 3), torch.randn(8, 2)
    model = TinyMLP(3, 16, 2)
    ((model(x) - y) ** 2).mean().backward()
    mine = m.manual_grads(x, y, model)
    for name, p in model.named_parameters():
        assert mine[name].shape == p.shape
        assert (mine[name] - p.grad).abs().max() < 1e-6, name


def test_day1_training_reduces_loss():
    torch.manual_seed(1)
    x = torch.randn(64, 2)
    y = torch.stack([x[:, 0] * x[:, 1], x[:, 0] - x[:, 1]], dim=1)
    model = TinyMLP(2, 32, 2)
    opt = torch.optim.SGD(model.parameters(), lr=0.1)
    losses = [m.train_step(model, opt, x, y) for _ in range(400)]
    assert losses[-1] < 0.3 * losses[0]
