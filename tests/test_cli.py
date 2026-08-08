"""CLI surface: the --client contract, the stubs, and module independence."""

from __future__ import annotations

import subprocess
import sys

import pytest
from click.testing import CliRunner

from janus.cli import cli

EXAMPLE = "clients/example-northwind-coffee.yaml"
STUBS = ("run", "extract", "analyse", "report")


@pytest.fixture()
def runner():
    return CliRunner()


@pytest.mark.parametrize("command", STUBS)
def test_stub_reports_not_implemented(runner, command, tmp_path):
    result = runner.invoke(cli, [command, "--client", EXAMPLE, "--db", str(tmp_path / "j.db")])
    assert result.exit_code == 0, result.output
    assert "not implemented" in result.output


@pytest.mark.parametrize("command", STUBS + ("generate", "validate"))
def test_client_flag_is_required(runner, command):
    result = runner.invoke(cli, [command])
    assert result.exit_code != 0
    assert "--client" in result.output


@pytest.mark.parametrize("command", STUBS + ("generate", "validate"))
def test_missing_client_file_is_a_clean_error(runner, command):
    result = runner.invoke(cli, [command, "--client", "clients/nope.yaml"])
    assert result.exit_code != 0
    assert "does not exist" in result.output


def test_validate_passes_on_the_example(runner):
    result = runner.invoke(cli, ["validate", "--client", EXAMPLE])
    assert result.exit_code == 0, result.output
    assert "OK" in result.output


def test_validate_fails_when_a_prompt_names_the_brand(runner, tmp_path):
    import yaml

    source = yaml.safe_load(open(EXAMPLE, encoding="utf-8"))
    source["prompt_panel"]["prompts"].append(
        {"id": "p999", "text": "Is Northwind Coffee Roasters good value?", "intent": "comparison"}
    )
    path = tmp_path / "leaky.yaml"
    path.write_text(yaml.safe_dump(source), encoding="utf-8")

    result = runner.invoke(cli, ["validate", "--client", str(path)])
    assert result.exit_code == 1
    assert "FAIL" in result.output


def test_db_init_and_status(runner, tmp_path):
    db = str(tmp_path / "janus.db")
    assert runner.invoke(cli, ["db", "init", "--db", db]).exit_code == 0

    status = runner.invoke(cli, ["db", "status", "--db", db])
    assert status.exit_code == 0
    assert "raw_responses" in status.output


def test_db_status_without_a_database_is_a_clean_error(runner, tmp_path):
    result = runner.invoke(cli, ["db", "status", "--db", str(tmp_path / "absent.db")])
    assert result.exit_code != 0
    assert "db init" in result.output


def test_db_register(runner, tmp_path):
    db = str(tmp_path / "janus.db")
    runner.invoke(cli, ["db", "init", "--db", db])
    result = runner.invoke(cli, ["db", "register", "--client", EXAMPLE, "--db", db])
    assert result.exit_code == 0
    assert "northwind-coffee" in result.output


# ----------------------------------------------------------------- canary ---


def test_canary_verify_passes_on_the_committed_panel(runner):
    result = runner.invoke(cli, ["canary", "verify"])
    assert result.exit_code == 0, result.output
    assert "OK" in result.output


def test_canary_show_lists_fifteen(runner):
    result = runner.invoke(cli, ["canary", "show"])
    assert result.exit_code == 0
    assert result.output.count("  c") == 15


def test_canary_init_refuses_to_overwrite(runner, tmp_path):
    path = str(tmp_path / "canary.yaml")
    assert runner.invoke(cli, ["canary", "init", "--path", path]).exit_code == 0

    second = runner.invoke(cli, ["canary", "init", "--path", path])
    assert second.exit_code != 0
    assert "will not be overwritten" in str(second.output) + str(second.exception)


def test_canary_init_has_no_force_flag(runner):
    help_text = runner.invoke(cli, ["canary", "init", "--help"]).output
    assert "--force" not in help_text


def test_canary_load_is_idempotent(runner, tmp_path):
    db = str(tmp_path / "janus.db")
    runner.invoke(cli, ["db", "init", "--db", db])

    first = runner.invoke(cli, ["canary", "load", "--db", db])
    assert first.exit_code == 0, first.output
    second = runner.invoke(cli, ["canary", "load", "--db", db])
    assert second.exit_code == 0
    assert "already loaded" in second.output


# ------------------------------------------------------------- generate ----


def test_generate_refuses_to_clobber_an_existing_panel(runner):
    """The example ships with a panel; replacing it must need --force."""
    result = runner.invoke(cli, ["generate", "--client", EXAMPLE])
    assert result.exit_code != 0
    assert "--force" in result.output


# ------------------------------------------------- module independence -----


@pytest.mark.parametrize("module", ["collection", "extraction", "analysis", "reporting"])
def test_module_runs_standalone(module):
    """Each module must be executable as its own process."""
    result = subprocess.run(
        [sys.executable, "-m", f"janus.{module}", "--client", EXAMPLE],
        capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "not implemented" in result.stdout


@pytest.mark.parametrize("module", ["collection", "extraction", "analysis", "reporting"])
def test_module_requires_client_flag(module):
    result = subprocess.run(
        [sys.executable, "-m", f"janus.{module}"], capture_output=True, text=True
    )
    assert result.returncode != 0
    assert "--client" in result.stderr


def test_modules_do_not_import_each_other():
    """The four modules communicate through the database, not through imports."""
    import pathlib

    peers = {"collection", "extraction", "analysis", "reporting"}
    root = pathlib.Path("src/janus")
    for module in peers:
        for source in (root / module).glob("*.py"):
            text = source.read_text(encoding="utf-8")
            for other in peers - {module}:
                assert f"janus.{other}" not in text, f"{source} imports {other}"
                assert f"from ..{other}" not in text, f"{source} imports {other}"
