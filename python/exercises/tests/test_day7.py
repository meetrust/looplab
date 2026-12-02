from looplab.ablation import match_variants
from looplab.config import TINY, ModelConfig, count_parameters, estimate_budget
from looplab.model import variants

from .conftest import load

m = load("day7_ablation")


def test_day7_matches_reference_implementation():
    base = TINY.with_(context=48)
    ref = variants(base)["D_loop_moe"]

    def dense_budget(c: ModelConfig) -> int:
        return estimate_budget(c, base.context).dense_train_flops_per_position

    for mode, metric in [("params", count_parameters), ("flops", dense_budget)]:
        expected = match_variants(base, mode)
        for name in ["A_dense", "B_moe", "C_loop_dense"]:
            c, err = m.match_variant(variants(base)[name], metric(ref), metric, range(8, 16 * base.f + 1, 8))
            assert c.f == expected[name][0].f
            assert abs(err - expected[name][1]) < 1e-12
