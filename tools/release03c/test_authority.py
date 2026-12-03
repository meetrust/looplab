"""Verify release qualification without opening any sealed Test member."""

import copy

import pytest
import release_gate as gate


@pytest.fixture(scope="module")
def fixed():
    return gate.fixed_inputs()


def test_qualification_checks_all_current_checkpoint_files(fixed):
    manifest, pending, index = fixed
    runs = gate.roster(manifest, pending, index, verify_files=True)
    assert [r["runId"] for r in runs] == pending["checkpointEligibleRuns"]
    assert gate.MISSING not in {r["runId"] for r in runs}


def test_safe_read_all_ninety_current_checkpoints(fixed):
    from looplab.checkpoint import read_checkpoint

    manifest, pending, index = fixed
    for rid in manifest["runOrder"]:
        pointer = index["attemptBoundariesByRun"][rid][0]
        state = read_checkpoint(gate.STUDY / pointer["member"])
        assert state["config"] == manifest["runs"][rid]["config"]
        assert state["step"] == (150 if rid == gate.MISSING else 300)
        assert pending["adjudicatedRuns"][rid]["fixedEndpointValidated"] == (state["step"] == 300)


def test_refuse_tampered_approval_file(tmp_path, monkeypatch):
    (tmp_path / "approval.md").write_bytes((gate.EVIDENCE / "approval.md").read_bytes() + b" altered")
    monkeypatch.setattr(gate, "EVIDENCE", tmp_path)
    with pytest.raises(ValueError, match=r"SHA-256 mismatch: approval\.md"):
        gate.fixed_inputs()


def test_empty_or_wrong_gate_cannot_authorize_worker(tmp_path, monkeypatch):
    monkeypatch.setattr(gate, "EVIDENCE", tmp_path)
    with pytest.raises(ValueError, match="missing"):
        gate.verify_gate("0" * 64)
    (tmp_path / "gate.json").write_text('{"status":"approved-for-test"}')
    with pytest.raises(ValueError, match=r"SHA-256 mismatch: gate\.json"):
        gate.verify_gate("0" * 64)


def test_missing_endpoint_cannot_be_promoted(fixed):
    manifest, pending, index = fixed
    wrong = copy.deepcopy(pending)
    wrong["checkpointEligibleRuns"].append(gate.MISSING)
    with pytest.raises(ValueError, match="eligible endpoints differ"):
        gate.roster(manifest, wrong, index)
    wrong = copy.deepcopy(index)
    wrong["attemptBoundariesByRun"][gate.MISSING][0]["step"] = 300
    with pytest.raises(ValueError, match="checkpoint identity"):
        gate.roster(manifest, pending, wrong)


def test_missing_or_unexpected_model_identity_denied(fixed):
    manifest, pending, index = fixed
    wrong = copy.deepcopy(index)
    wrong["attemptBoundariesByRun"][manifest["runOrder"][0]][0]["sha256"] = "0" * 64
    with pytest.raises(ValueError, match="checkpoint identity"):
        gate.roster(manifest, pending, wrong)
