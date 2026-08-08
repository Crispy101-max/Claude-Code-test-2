"""Janus command line.

    janus generate --client PATH    build the buying-intent panel for a client
    janus run      --client PATH    ask the panel of AI engines        (stub)
    janus extract  --client PATH    derive mentions and citations      (stub)
    janus analyse  --client PATH    score the evidence                 (stub)
    janus report   --client PATH    render the client report           (stub)

    janus db init | status          database lifecycle
    janus canary init | show | verify | load
                                    the global control panel
    janus validate --client PATH    check a client config without running

--client is required on every client-scoped command. The canary and database
commands are global by design: the canary is one shared control set, and the
database holds every client.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any, Callable

import click

from . import __version__
from .analysis import analyser
from .collection import runner
from .config import ClientConfig, check_brand_leakage, load_client
from .db import database
from .errors import JanusError
from .extraction import extractor
from .logging_setup import configure, get_logger
from .panels import canary as canary_panel
from .panels import generate as panel_generate
from .reporting import report as reporting

log = get_logger("cli")


def client_option(function: Callable[..., Any]) -> Callable[..., Any]:
    """--client, required, on every client-scoped command."""
    return click.option(
        "--client",
        "client_path",
        required=True,
        type=click.Path(exists=True, dir_okay=False, path_type=Path),
        help="Path to the client YAML config.",
    )(function)


def db_option(function: Callable[..., Any]) -> Callable[..., Any]:
    return click.option(
        "--db",
        "db_path",
        type=click.Path(dir_okay=False, path_type=Path),
        help="SQLite database path. Defaults to $JANUS_DB or ./janus.db",
    )(function)


def _load(client_path: Path) -> ClientConfig:
    config = load_client(client_path)
    log.info("loaded client %s from %s", config.slug, client_path)
    return config


@click.group(context_settings={"help_option_names": ["-h", "--help"]})
@click.version_option(__version__, prog_name="janus")
@click.option("-v", "--verbose", is_flag=True, help="Show debug output on the console.")
@click.option("-q", "--quiet", is_flag=True, help="Errors only on the console.")
def cli(verbose: bool, quiet: bool) -> None:
    """Janus — measure how AI assistants describe and recommend a brand."""
    path = configure(verbose=verbose, quiet=quiet)
    log.debug("logging to %s", path)


# ------------------------------------------------------------- pipeline ----


@cli.command()
@client_option
@db_option
@click.option("--max-pages", default=5, show_default=True,
              help="How many pages of the client site to read.")
@click.option("--dry-run", is_flag=True,
              help="Fetch and show what would be sent, without calling the API.")
@click.option("--force", is_flag=True,
              help="Replace an existing panel. A .bak of the config is written first.")
@click.option("--no-repair", is_flag=True,
              help="Do not make a second call to replace rejected questions.")
def generate(
    client_path: Path,
    db_path: Path | None,
    max_pages: int,
    dry_run: bool,
    force: bool,
    no_repair: bool,
) -> None:
    """Generate the client's buying-intent prompt panel."""
    config = _load(client_path)
    existing = config.prompt_panel.prompts

    if existing and not force and not dry_run:
        raise click.ClickException(
            f"{client_path} already has a panel of {len(existing)} prompts "
            f"(version {config.prompt_panel.version}). Those may be hand edits. "
            f"Pass --force to replace it — the current file is backed up to "
            f"{client_path.name}.bak first."
        )

    if dry_run:
        pages = panel_generate.fetch_site(config.url, max_pages=max_pages)
        context = panel_generate.build_site_context(pages)
        click.echo(f"Would read {len(pages)} page(s) from {config.url}:")
        for page in pages:
            click.echo(f"  {page.final_url}  ({len(page.text)} chars)")
        click.echo(f"\nSite context: {len(context)} chars")
        click.echo(f"Brand terms excluded from questions: {', '.join(config.brand_terms())}")
        click.echo(f"\nWould request {panel_generate.MIN_QUESTIONS}-"
                   f"{panel_generate.MAX_QUESTIONS} questions from {panel_generate.MODEL}.")
        click.echo("No API call made (--dry-run).")
        return

    result = panel_generate.generate_panel(
        config, max_pages=max_pages, repair=not no_repair
    )
    panel_generate.apply_to_config(config, result)
    backup = config.save()

    counts = result.counts_by_intent
    click.echo(f"Generated {len(result.prompts)} questions for {config.slug}:")
    for intent in panel_generate.INTENTS:
        click.echo(f"  {intent:<11} {counts[intent]}")
    click.echo(f"  rejected    {len(result.rejected)}"
               + ("  (see the log for reasons)" if result.rejected else ""))
    if result.repaired:
        click.echo("  a second call was needed to replace rejected questions")
    click.echo(
        f"\nTokens: {result.input_tokens} in / {result.output_tokens} out "
        f"({panel_generate.MODEL})"
    )
    click.echo(f"Panel version {config.prompt_panel.version} written to {client_path}")
    if backup:
        click.echo(f"Previous config backed up to {backup}")
    click.echo("\nReview and hand-edit the questions before running a collection.")

    if db_path or database.default_path().exists():
        with database.session(db_path) as conn:
            if database.is_initialised(conn):
                database.upsert_client(conn, config)
                log.info("client %s refreshed in the database", config.slug)


@cli.command()
@client_option
@db_option
def run(client_path: Path, db_path: Path | None) -> None:
    """Ask the panel of AI engines and store the raw answers."""
    config = _load(client_path)
    click.echo(f"run: {runner.run(config, db_path=str(db_path) if db_path else None)}")


@cli.command()
@client_option
@db_option
def extract(client_path: Path, db_path: Path | None) -> None:
    """Derive mentions and citations from stored raw responses."""
    config = _load(client_path)
    click.echo(f"extract: {extractor.run(config, db_path=str(db_path) if db_path else None)}")


@cli.command()
@client_option
@db_option
def analyse(client_path: Path, db_path: Path | None) -> None:
    """Score the extracted evidence."""
    config = _load(client_path)
    click.echo(f"analyse: {analyser.run(config, db_path=str(db_path) if db_path else None)}")


@cli.command()
@client_option
@db_option
def report(client_path: Path, db_path: Path | None) -> None:
    """Render the client report."""
    config = _load(client_path)
    click.echo(f"report: {reporting.run(config, db_path=str(db_path) if db_path else None)}")


# ------------------------------------------------------------- validate ----


@cli.command()
@client_option
def validate(client_path: Path) -> None:
    """Check a client config: schema, and no brand names in the panel."""
    config = _load(client_path)
    panel = config.prompt_panel

    click.echo(f"{config.name} ({config.slug})")
    click.echo(f"  url         {config.url}")
    click.echo(f"  category    {config.category}")
    click.echo(f"  competitors {len(config.competitors)}")
    click.echo(f"  panel       version {panel.version}, "
               f"{len(panel.active)} active of {len(panel.prompts)} prompts")

    if panel.prompts:
        counts = {intent: 0 for intent in panel_generate.INTENTS}
        for prompt in panel.prompts:
            counts[prompt.intent] = counts.get(prompt.intent, 0) + 1
        click.echo("  intents     " + ", ".join(f"{k}={v}" for k, v in counts.items()))

    leaks = check_brand_leakage(config)
    if leaks:
        click.echo(
            f"\nFAIL: {len(leaks)} prompt(s) name the client's own brand. The panel "
            f"cannot measure unprompted recommendation for these:"
        )
        for prompt, terms in leaks:
            click.echo(f"  {prompt.id}: names {', '.join(terms)}")
            click.echo(f"      {prompt.text}")
        raise SystemExit(1)

    click.echo("\nOK: config is valid and no prompt names the client brand.")


# ------------------------------------------------------------- database ----


@cli.group()
def db() -> None:
    """Database lifecycle. Global — the store holds every client."""


@db.command("init")
@db_option
def db_init(db_path: Path | None) -> None:
    """Create or update the schema. Safe to run repeatedly."""
    path = database.initialise(db_path)
    click.echo(f"Schema version {database.SCHEMA_VERSION} applied at {path}")
    click.echo("raw_responses is write-once: update and delete are refused by trigger.")


@db.command("status")
@db_option
def db_status(db_path: Path | None) -> None:
    """Show row counts."""
    path = Path(db_path) if db_path else database.default_path()
    if not path.exists():
        raise click.ClickException(f"no database at {path} — run `janus db init`")
    with database.session(path) as conn:
        for table, count in database.counts(conn).items():
            click.echo(f"  {table:<15} {count}")


@db.command("register")
@client_option
@db_option
def db_register(client_path: Path, db_path: Path | None) -> None:
    """Register a client and its competitors in the database."""
    config = _load(client_path)
    with database.session(db_path) as conn:
        client_id = database.upsert_client(conn, config)
    click.echo(f"Registered {config.slug} as client id {client_id}")


# --------------------------------------------------------------- canary ----


@cli.group()
def canary() -> None:
    """The global canary control panel. Not client-scoped, and never client-facing."""


@canary.command("init")
@click.option("--path", "panel_path", type=click.Path(dir_okay=False, path_type=Path),
              help="Where to write the panel. Defaults to panels/canary.yaml")
def canary_init(panel_path: Path | None) -> None:
    """Create the canary panel. Refuses to overwrite an existing one."""
    panel = canary_panel.write_initial(panel_path)
    target = panel_path or canary_panel.DEFAULT_CANARY_PATH
    click.echo(f"Canary panel version {panel.version} written to {target}")
    click.echo(f"  {len(panel.questions)} questions")
    click.echo(f"  checksum {panel.checksum}")
    click.echo("\nThis file must not change. `janus canary verify` checks it.")


@canary.command("show")
@click.option("--path", "panel_path", type=click.Path(dir_okay=False, path_type=Path))
def canary_show(panel_path: Path | None) -> None:
    """Print the canary questions."""
    panel = canary_panel.load(panel_path)
    click.echo(f"Canary panel version {panel.version}, checksum {panel.checksum[:12]}")
    for index, question in enumerate(panel.questions, start=1):
        click.echo(f"  c{index:03d}  {question}")


@canary.command("verify")
@click.option("--path", "panel_path", type=click.Path(dir_okay=False, path_type=Path))
def canary_verify(panel_path: Path | None) -> None:
    """Check the canary against its checksum and the canonical set."""
    report_ = canary_panel.verify(panel_path)
    if report_.ok:
        assert report_.panel is not None
        click.echo(
            f"OK: {report_.path} intact — {len(report_.panel.questions)} questions, "
            f"checksum {report_.panel.checksum[:12]}"
        )
        return

    click.echo(f"FAIL: {report_.path} is not intact.")
    for problem in report_.problems:
        click.echo(f"  - {problem}")
    click.echo(
        "\nA changed canary cannot separate model-side drift from client-side change. "
        "Restore the original file before running any comparison."
    )
    raise SystemExit(1)


@canary.command("load")
@db_option
def canary_load(db_path: Path | None) -> None:
    """Load the canary panel into the database. Idempotent; refuses on drift."""
    report_ = canary_panel.verify()
    if not report_.ok:
        raise click.ClickException(
            "canary panel failed verification; refusing to load. Run `janus canary verify`."
        )
    panel = report_.panel
    assert panel is not None

    with database.session(db_path) as conn:
        database.require_initialised(conn)
        existing = database.find_panel(conn, kind="canary", client_id=None, version=panel.version)
        if existing is not None:
            if existing["checksum"] == panel.checksum:
                click.echo(
                    f"Canary version {panel.version} already loaded (panel id {existing['id']}); "
                    f"nothing to do."
                )
                return
            raise click.ClickException(
                f"a canary panel version {panel.version} is already stored with a "
                f"different checksum (stored {existing['checksum'][:12]}, file "
                f"{panel.checksum[:12]}). The control set has diverged — resolve this "
                f"before running anything that compares across it."
            )

        panel_id = database.insert_panel(
            conn,
            kind="canary",
            version=panel.version,
            checksum=panel.checksum,
            prompts=panel.prompts(),
            client_id=None,
            source_path=str(canary_panel.DEFAULT_CANARY_PATH),
        )
    click.echo(f"Loaded canary version {panel.version} as panel id {panel_id}")


def main() -> int:
    """Console entry point. Turns expected errors into clean messages."""
    try:
        cli.main(standalone_mode=False)
    except click.ClickException as exc:
        click.echo(f"error: {exc.format_message()}", err=True)
        return 1
    except click.Abort:
        click.echo("aborted", err=True)
        return 130
    except JanusError as exc:
        # Logged for the audit trail, printed once for the user.
        log.error("%s", exc, extra={"cli_reported": True})
        click.echo(f"error: {exc}", err=True)
        return 1
    except SystemExit as exc:
        return int(exc.code or 0)
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
