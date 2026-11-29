import json

import pytest

from looplab.fixtures import BUILDERS, FIXTURE_DIR


@pytest.mark.parametrize("name", list(BUILDERS))
def test_committed_fixtures_are_up_to_date(name):
    committed = json.loads((FIXTURE_DIR / f"{name}.json").read_text(encoding="utf-8"))
    fresh = json.loads(json.dumps(BUILDERS[name]()))
    assert committed == pytest.approx(fresh) if not isinstance(fresh, dict) else _close(committed, fresh)


def _close(a, b, tol=1e-9):
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_close(a[k], b[k], tol) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(_close(x, y, tol) for x, y in zip(a, b, strict=False))
    if isinstance(a, float) or isinstance(b, float):
        return abs(a - b) <= tol * max(1.0, abs(b))
    return a == b
