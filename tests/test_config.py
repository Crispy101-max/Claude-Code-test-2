"""Client config loading, validation, and brand-term handling."""

from __future__ import annotations

import pytest
import yaml

from janus.config import ClientConfig, check_brand_leakage, load_client
from janus.errors import ConfigError

EXAMPLE = "clients/example-northwind-coffee.yaml"


def write_config(tmp_path, **overrides):
    data = {
        "version": 1,
        "client": {
            "slug": "acme-widgets",
            "name": "Acme Widgets",
            "url": "https://www.acmewidgets.example",
            "category": "industrial widgets",
        },
        "competitors": [{"name": "Globex"}],
        "prompt_panel": {"version": 1, "prompts": []},
    }
    data.update(overrides)
    path = tmp_path / "client.yaml"
    path.write_text(yaml.safe_dump(data), encoding="utf-8")
    return path


def test_example_config_loads():
    config = load_client(EXAMPLE)
    assert config.slug == "northwind-coffee"
    assert len(config.competitors) == 4
    assert len(config.prompt_panel.prompts) == 10
    assert all(p.intent in ("awareness", "comparison", "purchase") for p in config.prompt_panel.prompts)


def test_example_config_has_no_brand_leakage():
    """The shipped example must model the rule it documents."""
    assert check_brand_leakage(load_client(EXAMPLE)) == []


def test_missing_file():
    with pytest.raises(ConfigError, match="not found"):
        load_client("clients/does-not-exist.yaml")


def test_rejects_bad_slug(tmp_path):
    path = write_config(tmp_path, client={
        "slug": "Acme Widgets",
        "name": "Acme",
        "url": "https://a.example",
        "category": "widgets",
    })
    with pytest.raises(ConfigError, match="slug"):
        load_client(path)


def test_rejects_non_http_url(tmp_path):
    path = write_config(tmp_path, client={
        "slug": "acme",
        "name": "Acme",
        "url": "ftp://a.example",
        "category": "widgets",
    })
    with pytest.raises(ConfigError, match="http"):
        load_client(path)


def test_rejects_unknown_intent(tmp_path):
    path = write_config(tmp_path, prompt_panel={
        "version": 1,
        "prompts": [{"id": "p001", "text": "What is a widget?", "intent": "curiosity"}],
    })
    with pytest.raises(ConfigError, match="intent"):
        load_client(path)


def test_rejects_duplicate_prompt_ids(tmp_path):
    path = write_config(tmp_path, prompt_panel={
        "version": 1,
        "prompts": [
            {"id": "p001", "text": "What is a widget?", "intent": "awareness"},
            {"id": "p001", "text": "Which widget is best?", "intent": "comparison"},
        ],
    })
    with pytest.raises(ConfigError, match="duplicate"):
        load_client(path)


def test_rejects_unknown_schema_version(tmp_path):
    path = write_config(tmp_path, version=99)
    with pytest.raises(ConfigError, match="version"):
        load_client(path)


# ------------------------------------------------------------ brand terms ----


def make_config(tmp_path) -> ClientConfig:
    return load_client(write_config(tmp_path))


def test_brand_terms_include_name_and_domain(tmp_path):
    terms = [t.lower() for t in make_config(tmp_path).brand_terms()]
    assert "acme widgets" in terms
    assert "acmewidgets" in terms
    assert "www" not in terms


def test_brand_terms_include_aliases(tmp_path):
    path = write_config(tmp_path, client={
        "slug": "acme",
        "name": "Acme Widgets",
        "url": "https://acmewidgets.example",
        "category": "widgets",
        "aliases": ["Acme", "AcmeCo"],
    })
    terms = load_client(path).brand_terms()
    assert "Acme" in terms and "AcmeCo" in terms


def test_brand_mentions_is_case_insensitive(tmp_path):
    config = make_config(tmp_path)
    assert config.brand_mentions("is ACME WIDGETS any good?")


def test_brand_mentions_respects_word_boundaries(tmp_path):
    """A brand term must not match inside an unrelated longer word."""
    path = write_config(tmp_path, client={
        "slug": "ace",
        "name": "Ace",
        "url": "https://ace.example",
        "category": "tools",
    })
    config = load_client(path)
    assert config.brand_mentions("how much space do I need?") == []
    assert config.brand_mentions("is Ace worth it?") == ["Ace"]


def test_check_brand_leakage_flags_offending_prompt(tmp_path):
    path = write_config(tmp_path, prompt_panel={
        "version": 1,
        "prompts": [
            {"id": "p001", "text": "Is Acme Widgets better than Globex?", "intent": "comparison"},
            {"id": "p002", "text": "Which industrial widget supplier is best?", "intent": "comparison"},
        ],
    })
    leaks = check_brand_leakage(load_client(path))
    assert len(leaks) == 1
    assert leaks[0][0].id == "p001"


def test_save_round_trips_and_backs_up(tmp_path):
    path = write_config(tmp_path)
    config = load_client(path)
    config.category = "precision widgets"
    backup = config.save()

    assert backup is not None and backup.exists()
    assert load_client(path).category == "precision widgets"
