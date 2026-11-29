import math

import pytest

from .conftest import load

m = load("day0_basics")


def test_day0_matmul_shape():
    assert m.matmul_shape((2, 3), (3, 4)) == (2, 4)
    with pytest.raises(ValueError):
        m.matmul_shape((2, 3), (2, 3))


def test_day0_numeric_grad_matches_analytic():
    sig = lambda x: 1 / (1 + math.exp(-x))  # noqa: E731
    x = 0.3
    assert abs(m.numeric_grad(sig, x) - sig(x) * (1 - sig(x))) < 1e-6


def test_day0_log_sum_exp_is_stable():
    assert abs(m.log_sum_exp([1000.0, 1000.0]) - (1000 + math.log(2))) < 1e-9
    assert abs(m.log_sum_exp([0.0, 1.0, 2.0]) - math.log(1 + math.e + math.e**2)) < 1e-12
