"""O-08/O-14 shared exchange cases with independent hand-calculated positive values."""

import copy
import json
from pathlib import Path

import pytest

from looplab.config import REFERENCE
from looplab.exchange import MAX_BUNDLE_BYTES, export_bundle, load_bundle, scale_for, validate_bundle

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "fixtures" / "exchange"
VALID_TEXT = (FIXTURES / "o14-valid.json").read_text(encoding="utf-8")
CASES = json.loads((FIXTURES / "o14-cases.json").read_text(encoding="utf-8"))


def _at(obj, keys: list):
    for key in keys:
        obj = obj[key]
    return obj


@pytest.mark.parametrize("case", CASES, ids=[case["label"] for case in CASES])
def test_shared_o14_semantics(case: dict) -> None:
    bundle = json.loads(VALID_TEXT)
    for edit in case["edits"]:
        path = edit["path"]
        obj, key = _at(bundle, path[:-1]), path[-1]
        if edit.get("delete"):
            del obj[key]
        else:
            obj[key] = copy.deepcopy(_at(bundle, edit["copy"]) if "copy" in edit else edit["value"])
    if case["valid"]:
        assert validate_bundle(bundle) == bundle
    else:
        with pytest.raises(ValueError):
            validate_bundle(bundle)


def test_o08_and_round_trip(tmp_path: Path) -> None:
    original = load_bundle(FIXTURES / "o14-valid.json")
    assert original["runs"][0]["final"]["validation"]["loss"] == 10 / 8
    output = tmp_path / "output.json"
    export_bundle(output, original)
    assert load_bundle(output) == original


@pytest.mark.parametrize("token", ["NaN", "Infinity", "-Infinity", "1e309"])
def test_nonfinite_raw(token: str, tmp_path: Path) -> None:
    target = tmp_path / "raw.json"
    target.write_text(VALID_TEXT.replace('"lmLoss": 1.5', '"lmLoss": ' + token, 1))
    with pytest.raises(ValueError, match="non-finite"):
        load_bundle(target)


def test_strict_raw_json_limits(tmp_path: Path) -> None:
    target = tmp_path / "input.json"
    target.write_text(VALID_TEXT.replace('"schemaVersion": 2', r'"schemaVersion": 2, "\u0073chemaVersion": 2', 1))
    with pytest.raises(ValueError, match="duplicate JSON key"):
        load_bundle(target)
    target.write_text("[" * 40 + "0" + "]" * 40)
    with pytest.raises(ValueError, match="nesting"):
        load_bundle(target)
    target.write_bytes(b" " * (MAX_BUNDLE_BYTES + 1))
    with pytest.raises(ValueError, match="byte limit"):
        load_bundle(target)


def test_legacy_read_preserves_historical_semantics() -> None:
    path = ROOT / "python" / "runs" / "ablation-vartrack-params.json"
    history = load_bundle(path)
    assert history == json.loads(path.read_text(encoding="utf-8"))
    assert history["schemaVersion"] == 1
    assert len(history["runs"]) == 8
    assert "trainTokens" in history["runs"][0]["budget"]
    with pytest.raises(ValueError):
        validate_bundle(history)


def test_reference_scale_requires_full_preset_and_actual_width() -> None:
    assert scale_for(REFERENCE, 512) == "reference"
    for overrides in ({"vocab": 58}, {"context": 768}, {"f": 256}, {"tie_embeddings": False}):
        assert scale_for(REFERENCE.with_(**overrides), 512) == "custom"
    assert scale_for(REFERENCE, 64) == "custom"
