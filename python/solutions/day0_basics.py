"""预备模块参考答案。"""

import math
from collections.abc import Callable


def matmul_shape(a: tuple[int, int], b: tuple[int, int]) -> tuple[int, int]:
    if a[1] != b[0]:
        raise ValueError(f"内维不匹配：{a} @ {b}")
    return (a[0], b[1])


def numeric_grad(f: Callable[[float], float], x: float, h: float = 1e-5) -> float:
    return (f(x + h) - f(x - h)) / (2 * h)


def log_sum_exp(z: list[float]) -> float:
    m = max(z)
    return m + math.log(sum(math.exp(v - m) for v in z))
