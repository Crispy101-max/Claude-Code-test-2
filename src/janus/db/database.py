"""SQLite access for Janus.

Deliberately thin: a connection helper, schema application, and the few upserts
the CLI needs today. Later stages add their own queries rather than growing a
general-purpose ORM here.
"""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from ..errors import DatabaseError, ImmutabilityError
from ..logging_setup import get_logger

log = get_logger(__name__)

SCHEMA_VERSION = "1"
DEFAULT_DB_PATH = Path("janus.db")
_SCHEMA_FILE = Path(__file__).with_name("schema.sql")


def default_path() -> Path:
    return Path(os.environ.get("JANUS_DB") or DEFAULT_DB_PATH)


def connect(path: str | Path | None = None) -> sqlite3.Connection:
    """Open a connection with the pragmas Janus relies on."""
    resolved = Path(path) if path else default_path()
    resolved.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(resolved)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def session(path: str | Path | None = None) -> Iterator[sqlite3.Connection]:
    """Connection as a context manager; commits on success, rolls back on error.

    Translates the write-once trigger abort into a typed error so callers can
    tell 'you tried to mutate evidence' apart from other database failures.
    """
    conn = connect(path)
    try:
        yield conn
        conn.commit()
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        if "write-once" in str(exc):
            raise ImmutabilityError(str(exc)) from exc
        raise DatabaseError(str(exc)) from exc
    except sqlite3.Error as exc:
        conn.rollback()
        if "write-once" in str(exc):
            raise ImmutabilityError(str(exc)) from exc
        raise DatabaseError(str(exc)) from exc
    finally:
        conn.close()


def initialise(path: str | Path | None = None) -> Path:
    """Create or update the schema. Safe to run repeatedly."""
    resolved = Path(path) if path else default_path()
    sql = _SCHEMA_FILE.read_text(encoding="utf-8")
    with session(resolved) as conn:
        conn.executescript(sql)
        conn.execute(
            "INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (SCHEMA_VERSION,),
        )
        conn.execute(
            "INSERT INTO schema_meta (key, value) VALUES ('initialised_at', ?) "
            "ON CONFLICT(key) DO NOTHING",
            (_now(),),
        )
    log.info("schema applied at %s (version %s)", resolved, SCHEMA_VERSION)
    return resolved


def is_initialised(conn: sqlite3.Connection) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='raw_responses'"
    ).fetchone()
    return row is not None


def require_initialised(conn: sqlite3.Connection) -> None:
    if not is_initialised(conn):
        raise DatabaseError(
            "database has no schema — run `janus db init` first"
        )


# --------------------------------------------------------------- writes ----


def upsert_client(conn: sqlite3.Connection, config: Any) -> int:
    """Register (or refresh) a client from its config. Returns the client id."""
    require_initialised(conn)
    conn.execute(
        """
        INSERT INTO clients (slug, name, url, category, config_path, config_checksum, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(slug) DO UPDATE SET
            name            = excluded.name,
            url             = excluded.url,
            category        = excluded.category,
            config_path     = excluded.config_path,
            config_checksum = excluded.config_checksum,
            updated_at      = excluded.updated_at
        """,
        (
            config.slug,
            config.name,
            config.url,
            config.category,
            str(config.path),
            config.checksum(),
            _now(),
        ),
    )
    row = conn.execute("SELECT id FROM clients WHERE slug = ?", (config.slug,)).fetchone()
    client_id = int(row["id"])

    for competitor in config.competitors:
        conn.execute(
            """
            INSERT INTO competitors (client_id, name, url) VALUES (?, ?, ?)
            ON CONFLICT(client_id, name) DO UPDATE SET url = excluded.url
            """,
            (client_id, competitor.name, competitor.url),
        )
    return client_id


def insert_panel(
    conn: sqlite3.Connection,
    *,
    kind: str,
    version: int,
    checksum: str,
    prompts: list[Any],
    client_id: int | None = None,
    source_path: str | None = None,
) -> int:
    """Insert a panel and its prompts. Returns the panel id.

    Panels are immutable once written: re-inserting the same (client, kind,
    version) is refused. Write a new version instead.
    """
    require_initialised(conn)
    try:
        cursor = conn.execute(
            """
            INSERT INTO prompt_panels (client_id, kind, version, checksum, source_path)
            VALUES (?, ?, ?, ?, ?)
            """,
            (client_id, kind, version, checksum, source_path),
        )
    except sqlite3.IntegrityError as exc:
        raise DatabaseError(
            f"a {kind} panel version {version} already exists for this scope; "
            f"bump the panel version rather than rewriting it ({exc})"
        ) from exc

    panel_id = int(cursor.lastrowid)
    for position, prompt in enumerate(prompts, start=1):
        conn.execute(
            """
            INSERT INTO prompts (panel_id, ref, text, intent, source, status, position)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                panel_id,
                prompt.id,
                prompt.text,
                prompt.intent,
                prompt.source,
                prompt.status,
                position,
            ),
        )
    return panel_id


def find_panel(
    conn: sqlite3.Connection, *, kind: str, client_id: int | None, version: int
) -> sqlite3.Row | None:
    if client_id is None:
        return conn.execute(
            "SELECT * FROM prompt_panels WHERE kind = ? AND client_id IS NULL AND version = ?",
            (kind, version),
        ).fetchone()
    return conn.execute(
        "SELECT * FROM prompt_panels WHERE kind = ? AND client_id = ? AND version = ?",
        (kind, client_id, version),
    ).fetchone()


def latest_canary_panel(conn: sqlite3.Connection) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM prompt_panels WHERE kind = 'canary' AND client_id IS NULL "
        "ORDER BY version DESC LIMIT 1"
    ).fetchone()


def counts(conn: sqlite3.Connection) -> dict[str, int]:
    """Row counts per table, for `janus db status`."""
    require_initialised(conn)
    tables = (
        "clients",
        "competitors",
        "prompt_panels",
        "prompts",
        "runs",
        "raw_responses",
        "citations",
    )
    return {
        table: int(conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"])
        for table in tables
    }


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
