"""Day 7 练习：预算匹配。

给定参照值 ref_value（例如 D 组的总参数或每处理位置的完整矩阵训练 FLOPs 估算）与度量函数 metric，
在 f_grid 中搜索中间维度 f，使 |metric(c.with_(f=f)) − ref_value| 最小。
返回 (匹配后的配置, 相对误差 (x − ref) / ref)。
"""

from collections.abc import Callable

from looplab.config import ModelConfig


def match_variant(
    c: ModelConfig, ref_value: float, metric: Callable[[ModelConfig], float], f_grid: range
) -> tuple[ModelConfig, float]:
    raise NotImplementedError("TODO")
