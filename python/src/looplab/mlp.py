"""Day 1 教学模块：两层 MLP、手写反向传播与 Autograd 对照。"""

from __future__ import annotations

import torch
from torch import Tensor, nn


# region mlp
class TinyMLP(nn.Module):
    """x (B, d_in) → Linear → ReLU → Linear → (B, d_out)。"""

    def __init__(self, d_in: int, d_hidden: int, d_out: int) -> None:
        super().__init__()
        self.fc1 = nn.Linear(d_in, d_hidden)  # W1: (d_hidden, d_in)，b1: (d_hidden,)
        self.fc2 = nn.Linear(d_hidden, d_out)  # W2: (d_out, d_hidden)，b2: (d_out,)

    def forward(self, x: Tensor) -> Tensor:
        return self.fc2(torch.relu(self.fc1(x)))


def fit_mlp(x: Tensor, y: Tensor, steps: int = 500, lr: float = 0.05, seed: int = 0) -> tuple[TinyMLP, list[float]]:
    """最小训练循环：前向 → MSE → 清零梯度 → 反向 → 更新。"""
    torch.manual_seed(seed)
    model = TinyMLP(x.shape[1], 32, y.shape[1])
    opt = torch.optim.SGD(model.parameters(), lr=lr)
    losses = []
    for _ in range(steps):
        loss = ((model(x) - y) ** 2).mean()
        opt.zero_grad()  # backward() 会累加到 .grad，每步先清零
        loss.backward()
        opt.step()
        losses.append(float(loss.detach()))
    return model, losses


# endregion mlp


# region manual_backward
def manual_grads(x: Tensor, y: Tensor, model: TinyMLP) -> dict[str, Tensor]:
    """不用 Autograd，按链式法则手算 MSE 损失对四个参数的梯度。"""
    W1, b1, W2, b2 = model.fc1.weight, model.fc1.bias, model.fc2.weight, model.fc2.bias
    with torch.no_grad():
        z1 = x @ W1.T + b1  # (B, H)
        h = torch.relu(z1)  # (B, H)
        out = h @ W2.T + b2  # (B, O)
        n = out.numel()
        d_out = 2 * (out - y) / n  # ∂L/∂out，L = mean((out − y)²)
        g_W2 = d_out.T @ h  # (O, H)
        g_b2 = d_out.sum(0)  # (O,)
        d_h = d_out @ W2  # (B, H)
        d_z1 = d_h * (z1 > 0)  # ReLU 的导数：z > 0 处为 1
        g_W1 = d_z1.T @ x  # (H, D)
        g_b1 = d_z1.sum(0)  # (H,)
    return {"fc1.weight": g_W1, "fc1.bias": g_b1, "fc2.weight": g_W2, "fc2.bias": g_b2}


# endregion manual_backward
