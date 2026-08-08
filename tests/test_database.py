"""Schema, and the write-once guarantee on raw evidence."""

from __future__ import annotations

import sqlite3

import pytest

from janus.config import load_client
from janus.db import database
from janus.errors import DatabaseError, ImmutabilityError

EXAMPLE = "clients/example-northwind-coffee.yaml"


@pytest.fixture()
def db(tmp_path):
    path = tmp_path / "janus.db"
    database.initialise(path)
    return path


def seed_response(conn) -> int:
    """Insert the minimum chain needed to hold one raw response."""
    config = load_client(EXAMPLE)
    client_id = database.upsert_client(conn, config)
    panel_id = database.insert_panel(
        conn,
        kind="client",
        version=1,
        checksum="deadbeef",
        prompts=config.prompt_panel.prompts,
        client_id=client_id,
    )
    prompt_id = conn.execute(
        "SELECT id FROM prompts WHERE panel_id = ? ORDER BY position LIMIT 1", (panel_id,)
    ).fetchone()["id"]
    run_id = conn.execute(
        "INSERT INTO runs (client_id, panel_id, status) VALUES (?, ?, 'completed')",
        (client_id, panel_id),
    ).lastrowid
    return conn.execute(
        """
        INSERT INTO raw_responses (run_id, prompt_id, sample_index, provider, response_text)
        VALUES (?, ?, 0, 'anthropic', 'original answer')
        """,
        (run_id, prompt_id),
    ).lastrowid


def test_initialise_is_idempotent(tmp_path):
    path = tmp_path / "janus.db"
    database.initialise(path)
    database.initialise(path)
    with database.session(path) as conn:
        assert database.is_initialised(conn)


def test_expected_tables_exist(db):
    with database.session(db) as conn:
        names = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
    assert {
        "clients", "competitors", "prompt_panels", "prompts",
        "runs", "raw_responses", "citations",
    } <= names


def test_upsert_client_is_idempotent(db):
    config = load_client(EXAMPLE)
    with database.session(db) as conn:
        first = database.upsert_client(conn, config)
        second = database.upsert_client(conn, config)
    assert first == second
    with database.session(db) as conn:
        assert database.counts(conn)["clients"] == 1
        assert database.counts(conn)["competitors"] == 4


# -------------------------------------------------------------- write-once --


def test_raw_response_update_is_refused(db):
    with database.session(db) as conn:
        response_id = seed_response(conn)

    with pytest.raises(ImmutabilityError, match="write-once"):
        with database.session(db) as conn:
            conn.execute(
                "UPDATE raw_responses SET response_text = 'tampered' WHERE id = ?",
                (response_id,),
            )

    with database.session(db) as conn:
        row = conn.execute(
            "SELECT response_text FROM raw_responses WHERE id = ?", (response_id,)
        ).fetchone()
    assert row["response_text"] == "original answer"


def test_raw_response_delete_is_refused(db):
    with database.session(db) as conn:
        response_id = seed_response(conn)

    with pytest.raises(ImmutabilityError, match="write-once"):
        with database.session(db) as conn:
            conn.execute("DELETE FROM raw_responses WHERE id = ?", (response_id,))

    with database.session(db) as conn:
        assert database.counts(conn)["raw_responses"] == 1


def test_duplicate_sample_is_refused(db):
    """A retry must not be able to create a second sample for the same work."""
    with database.session(db) as conn:
        seed_response(conn)
        row = conn.execute("SELECT run_id, prompt_id FROM raw_responses").fetchone()

    with pytest.raises(DatabaseError):
        with database.session(db) as conn:
            conn.execute(
                """
                INSERT INTO raw_responses (run_id, prompt_id, sample_index, provider)
                VALUES (?, ?, 0, 'anthropic')
                """,
                (row["run_id"], row["prompt_id"]),
            )


def test_cascade_delete_cannot_orphan_evidence(db):
    """Deleting a client must not silently take raw responses with it."""
    with database.session(db) as conn:
        seed_response(conn)

    with pytest.raises(DatabaseError):
        with database.session(db) as conn:
            conn.execute("DELETE FROM clients")

    with database.session(db) as conn:
        assert database.counts(conn)["raw_responses"] == 1


def test_panel_version_cannot_be_rewritten(db):
    config = load_client(EXAMPLE)
    with database.session(db) as conn:
        client_id = database.upsert_client(conn, config)
        database.insert_panel(
            conn, kind="client", version=1, checksum="a",
            prompts=config.prompt_panel.prompts, client_id=client_id,
        )

    with pytest.raises(DatabaseError, match="already exists"):
        with database.session(db) as conn:
            client_id = database.upsert_client(conn, config)
            database.insert_panel(
                conn, kind="client", version=1, checksum="b",
                prompts=config.prompt_panel.prompts, client_id=client_id,
            )


def test_canary_panel_requires_null_client(db):
    with pytest.raises(DatabaseError):
        with database.session(db) as conn:
            config = load_client(EXAMPLE)
            client_id = database.upsert_client(conn, config)
            database.insert_panel(
                conn, kind="canary", version=1, checksum="c",
                prompts=[], client_id=client_id,
            )
