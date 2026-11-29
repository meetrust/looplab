"""Day 7 参考答案。"""

from collections.abc import Callable

from looplab.config import ModelConfig


def match_variant(
    c: ModelConfig, ref_value: float, metric: Callable[[ModelConfig], float], f_grid: range
) -> tuple[ModelConfig, float]:
    best = min((c.with_(f=f) for f in f_grid), key=lambda cc: abs(metric(cc) - ref_value))
    return best, (metric(best) - ref_value) / ref_value
