"""预备模块练习：形状、数值梯度、稳定的 log-sum-exp。"""

from collections.abc import Callable


def matmul_shape(a: tuple[int, int], b: tuple[int, int]) -> tuple[int, int]:
    """返回 (m, n) @ (n, p) 的结果形状；内维不同时抛出 ValueError。"""
    raise NotImplementedError("TODO：比较 a[1] 与 b[0]")


def numeric_grad(f: Callable[[float], float], x: float, h: float = 1e-5) -> float:
    """中心差分：(f(x + h) − f(x − h)) / 2h。"""
    raise NotImplementedError("TODO")


def log_sum_exp(z: list[float]) -> float:
    """log Σ exp(z_j)，要求 [1000, 1000] 时返回有限值。提示：先减去最大值。"""
    raise NotImplementedError("TODO")
