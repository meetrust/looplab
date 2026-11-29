from looplab.ablation import match_variants
from looplab.config import TINY, count_parameters, train_flops_per_token
from looplab.model import variants

from .conftest import load

m = load("day7_ablation")


def test_day7_matches_reference_implementation():
    base = TINY.with_(context=48)
    ref = variants(base)["D_loop_moe"]
    for mode, metric in [("params", count_parameters), ("flops", train_flops_per_token)]:
        expected = match_variants(base, mode)
        for name in ["A_dense", "B_moe", "C_loop_dense"]:
            c, err = m.match_variant(variants(base)[name], metric(ref), metric, range(8, 16 * base.f + 1, 8))
            assert c.f == expected[name][0].f
            assert abs(err - expected[name][1]) < 1e-12
