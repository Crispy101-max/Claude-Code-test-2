"""The canary control panel and its overwrite guard."""

from __future__ import annotations

import pytest
import yaml

from janus.errors import CanaryError
from janus.panels import canary


def test_canonical_set_has_expected_size():
    assert len(canary.CANARY_QUESTIONS) == canary.EXPECTED_COUNT


def test_canonical_set_has_no_duplicates():
    assert len(set(canary.CANARY_QUESTIONS)) == len(canary.CANARY_QUESTIONS)


def test_repo_canary_file_is_intact():
    """The committed panels/canary.yaml must match the canonical set."""
    report = canary.verify("panels/canary.yaml")
    assert report.ok, report.problems


def test_init_writes_a_verifiable_panel(tmp_path):
    path = tmp_path / "canary.yaml"
    panel = canary.write_initial(path)

    assert path.exists()
    assert len(panel.questions) == canary.EXPECTED_COUNT
    assert canary.verify(path).ok


def test_init_refuses_to_overwrite(tmp_path):
    """The hard guard: a second init must fail, with no override available."""
    path = tmp_path / "canary.yaml"
    canary.write_initial(path)
    original = path.read_text(encoding="utf-8")

    with pytest.raises(CanaryError, match="will not be overwritten"):
        canary.write_initial(path)

    assert path.read_text(encoding="utf-8") == original


def test_no_force_parameter_exists():
    """Guard against a future 'convenience' flag reintroducing the risk."""
    import inspect

    parameters = inspect.signature(canary.write_initial).parameters
    assert set(parameters) == {"path"}


def test_verify_detects_an_edited_question(tmp_path):
    path = tmp_path / "canary.yaml"
    canary.write_initial(path)

    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    data["questions"][0] = "What is the best coffee subscription?"
    path.write_text(yaml.safe_dump(data), encoding="utf-8")

    report = canary.verify(path)
    assert not report.ok
    assert any("checksum" in problem for problem in report.problems)


def test_verify_detects_a_removed_question(tmp_path):
    path = tmp_path / "canary.yaml"
    canary.write_initial(path)

    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    data["questions"].pop()
    path.write_text(yaml.safe_dump(data), encoding="utf-8")

    report = canary.verify(path)
    assert not report.ok


def test_verify_reports_a_missing_file(tmp_path):
    report = canary.verify(tmp_path / "absent.yaml")
    assert not report.ok
    assert any("canary init" in problem for problem in report.problems)


def test_checksum_is_stable_across_calls():
    assert canary.compute_checksum(canary.CANARY_QUESTIONS) == canary.compute_checksum(
        canary.CANARY_QUESTIONS
    )


def test_checksum_changes_when_questions_change():
    altered = list(canary.CANARY_QUESTIONS)
    altered[0] = altered[0] + "?"
    assert canary.compute_checksum(altered) != canary.compute_checksum(canary.CANARY_QUESTIONS)


def test_prompts_are_uniquely_referenced():
    refs = [p.id for p in canary.canonical_panel().prompts()]
    assert len(set(refs)) == len(refs) == canary.EXPECTED_COUNT
