"""End-to-end generation flow with the SDK boundary faked.

No network and no API key. These exercise everything between fetch and the
written config: response parsing, stop-reason handling, the filter, the repair
pass, and the panel that lands in the YAML.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

import pytest

from janus.config import load_client
from janus.errors import GenerationError, ProviderError
from janus.panels import generate
from janus.panels.fetcher import Page

EXAMPLE = "clients/example-northwind-coffee.yaml"


# ------------------------------------------------------------- test doubles --


@dataclass
class FakeBlock:
    type: str
    text: str


@dataclass
class FakeUsage:
    input_tokens: int = 1000
    output_tokens: int = 2000


@dataclass
class FakeResponse:
    content: list[FakeBlock]
    stop_reason: str = "end_turn"
    usage: FakeUsage = None  # type: ignore[assignment]
    stop_details: Any = None

    def __post_init__(self):
        if self.usage is None:
            self.usage = FakeUsage()


class FakeMessages:
    def __init__(self, responses):
        self._responses = list(responses)
        self.calls: list[dict] = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if not self._responses:
            raise AssertionError("the model was called more times than expected")
        result = self._responses.pop(0)
        if isinstance(result, Exception):
            raise result
        return result


class FakeClient:
    def __init__(self, responses):
        self.messages = FakeMessages(responses)


def json_response(questions, stop_reason="end_turn"):
    payload = json.dumps({"questions": questions})
    return FakeResponse(content=[FakeBlock("text", payload)], stop_reason=stop_reason)


def good_questions(count, prefix="Which coffee subscription option"):
    intents = ["awareness", "comparison", "purchase"]
    return [
        {
            "text": f"{prefix} suits someone in situation number {i} best?",
            "intent": intents[i % 3],
        }
        for i in range(count)
    ]


@pytest.fixture()
def patched(monkeypatch):
    """Fake the site fetch; let the caller install the model responses."""
    pages = [
        Page(
            url="https://www.northwind-coffee.example",
            final_url="https://www.northwind-coffee.example",
            title="Coffee",
            text="We sell single origin coffee subscriptions. " * 40,
        )
    ]
    monkeypatch.setattr(generate, "fetch_site", lambda url, max_pages=5: pages)

    def install(responses):
        client = FakeClient(responses)
        monkeypatch.setattr(generate, "_client", lambda: client)
        return client

    return install


# --------------------------------------------------------------- happy path --


def test_generates_a_full_panel(patched):
    patched([json_response(good_questions(50))])
    result = generate.generate_panel(load_client(EXAMPLE))

    assert len(result.prompts) == 50
    assert all(p.source == "generated" for p in result.prompts)
    assert all(p.status == "active" for p in result.prompts)
    assert result.input_tokens == 1000 and result.output_tokens == 2000
    assert not result.repaired


def test_prompt_ids_are_sequential_and_unique(patched):
    patched([json_response(good_questions(45))])
    result = generate.generate_panel(load_client(EXAMPLE))

    ids = [p.id for p in result.prompts]
    assert ids[0] == "p001" and ids[-1] == "p045"
    assert len(set(ids)) == len(ids)


def test_caps_at_the_maximum(patched):
    patched([json_response(good_questions(80))])
    result = generate.generate_panel(load_client(EXAMPLE))
    assert len(result.prompts) == generate.MAX_QUESTIONS


def test_request_uses_the_expected_model_and_settings(patched):
    client = patched([json_response(good_questions(45))])
    generate.generate_panel(load_client(EXAMPLE))

    call = client.messages.calls[0]
    assert call["model"] == "claude-opus-5"
    assert call["thinking"] == {"type": "adaptive"}
    assert call["output_config"]["effort"] == generate.EFFORT
    assert call["output_config"]["format"]["type"] == "json_schema"


# ------------------------------------------------------- brand enforcement --


def test_brand_named_questions_are_dropped_even_though_the_model_was_told_not_to(patched):
    """The filter is the guarantee, not the instruction."""
    questions = good_questions(45) + [
        {"text": "Is Northwind Coffee Roasters worth the money?", "intent": "comparison"},
        {"text": "How does Northwind compare on price?", "intent": "comparison"},
    ]
    patched([json_response(questions)])
    result = generate.generate_panel(load_client(EXAMPLE))

    config = load_client(EXAMPLE)
    assert all(config.brand_mentions(p.text) == [] for p in result.prompts)
    assert len(result.rejected) == 2


# ------------------------------------------------------------- repair pass --


def test_repairs_when_too_many_are_rejected(patched):
    """A first pass short of the minimum triggers exactly one more call."""
    first = good_questions(30) + [
        {"text": f"Is Northwind good at thing {i}?", "intent": "comparison"} for i in range(15)
    ]
    second = good_questions(20, prefix="Which roaster option")
    client = patched([json_response(first), json_response(second)])

    result = generate.generate_panel(load_client(EXAMPLE))

    assert result.repaired
    assert len(client.messages.calls) == 2
    assert len(result.prompts) >= generate.MIN_QUESTIONS
    assert result.input_tokens == 2000  # both calls counted


def test_no_repair_flag_makes_exactly_one_call(patched):
    client = patched([json_response(good_questions(30))])

    with pytest.raises(GenerationError, match="usable questions"):
        generate.generate_panel(load_client(EXAMPLE), repair=False)

    assert len(client.messages.calls) == 1


def test_fails_cleanly_when_repair_is_not_enough(patched):
    short = good_questions(10)
    patched([json_response(short), json_response(good_questions(5, prefix="Other"))])

    with pytest.raises(GenerationError, match="usable questions"):
        generate.generate_panel(load_client(EXAMPLE))


# ---------------------------------------------------------- failure modes ---


def test_refusal_is_reported_clearly(patched):
    patched([json_response([], stop_reason="refusal")])
    with pytest.raises(GenerationError, match="declined"):
        generate.generate_panel(load_client(EXAMPLE))


def test_truncated_output_is_reported_clearly(patched):
    patched([json_response(good_questions(50), stop_reason="max_tokens")])
    with pytest.raises(GenerationError, match="token"):
        generate.generate_panel(load_client(EXAMPLE))


def test_invalid_json_is_reported_clearly(patched):
    patched([FakeResponse(content=[FakeBlock("text", "not json at all")])])
    with pytest.raises(GenerationError, match="valid JSON"):
        generate.generate_panel(load_client(EXAMPLE))


def test_missing_questions_array_is_reported_clearly(patched):
    patched([FakeResponse(content=[FakeBlock("text", json.dumps({"items": []}))])])
    with pytest.raises(GenerationError, match="questions"):
        generate.generate_panel(load_client(EXAMPLE))


def test_thinking_only_response_is_reported_clearly(patched):
    patched([FakeResponse(content=[FakeBlock("thinking", "hmm")])])
    with pytest.raises(GenerationError, match="no text content"):
        generate.generate_panel(load_client(EXAMPLE))


def test_text_is_read_past_a_thinking_block(patched):
    """Adaptive thinking puts a thinking block before the JSON."""
    payload = json.dumps({"questions": good_questions(45)})
    patched([FakeResponse(content=[FakeBlock("thinking", "planning"), FakeBlock("text", payload)])])
    assert len(generate.generate_panel(load_client(EXAMPLE)).prompts) == 45


def test_api_failure_is_wrapped(patched):
    patched([RuntimeError("connection reset")])
    with pytest.raises(ProviderError, match="connection reset"):
        generate.generate_panel(load_client(EXAMPLE))


def test_empty_site_is_reported_before_any_api_call(monkeypatch):
    """No point paying for a call when there is nothing to describe."""
    monkeypatch.setattr(
        generate, "fetch_site",
        lambda url, max_pages=5: [Page(url="u", final_url="u", title="", text="hi")],
    )

    def explode():
        raise AssertionError("the API must not be called when the site is empty")

    monkeypatch.setattr(generate, "_client", explode)

    with pytest.raises(GenerationError, match="readable text"):
        generate.generate_panel(load_client(EXAMPLE))


# ------------------------------------------------------- applying the panel --


def test_apply_to_config_bumps_the_version_and_stamps_provenance(patched, tmp_path):
    import shutil

    target = tmp_path / "client.yaml"
    shutil.copy(EXAMPLE, target)
    config = load_client(target)
    before = config.prompt_panel.version

    patched([json_response(good_questions(45))])
    result = generate.generate_panel(config)
    generate.apply_to_config(config, result)
    config.save()

    reloaded = load_client(target)
    assert reloaded.prompt_panel.version == before + 1
    assert reloaded.prompt_panel.generator == generate.GENERATOR_ID
    assert reloaded.prompt_panel.generated_at is not None
    assert len(reloaded.prompt_panel.prompts) == 45


def test_written_panel_passes_validation(patched, tmp_path):
    """A generated panel must survive a reload and the brand-leak check."""
    import shutil

    from janus.config import check_brand_leakage

    target = tmp_path / "client.yaml"
    shutil.copy(EXAMPLE, target)
    config = load_client(target)

    patched([json_response(good_questions(45))])
    generate.apply_to_config(config, generate.generate_panel(config))
    config.save()

    assert check_brand_leakage(load_client(target)) == []
