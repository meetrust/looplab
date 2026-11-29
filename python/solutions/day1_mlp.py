"""Day 1 参考答案。"""

import torch
from torch import Tensor

from looplab.mlp import TinyMLP


def manual_grads(x: Tensor, y: Tensor, model: TinyMLP) -> dict[str, Tensor]:
    W1, b1, W2, b2 = model.fc1.weight, model.fc1.bias, model.fc2.weight, model.fc2.bias
    with torch.no_grad():
        z1 = x @ W1.T + b1
        h = torch.relu(z1)
        out = h @ W2.T + b2
        d_out = 2 * (out - y) / out.numel()
        d_z1 = (d_out @ W2) * (z1 > 0)
        return {"fc1.weight": d_z1.T @ x, "fc1.bias": d_z1.sum(0), "fc2.weight": d_out.T @ h, "fc2.bias": d_out.sum(0)}


def train_step(model: TinyMLP, opt: torch.optim.Optimizer, x: Tensor, y: Tensor) -> float:
    loss = ((model(x) - y) ** 2).mean()
    opt.zero_grad()
    loss.backward()
    opt.step()
    return float(loss.detach())
